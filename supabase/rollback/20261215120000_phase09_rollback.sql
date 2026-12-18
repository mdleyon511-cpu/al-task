-- =============================================================================
-- Phase 09 ROLLBACK - Guides, Knowledge Base & Rules Center.
--
-- Removes ONLY Phase 09 objects and restores the Phase 02 / Phase 08 definitions it replaced (policies, grants, the Phase 08
-- announcement batch function). It never touches Phase 02-08 tables other than the columns / policies / constraints Phase 09 added.
-- DESTRUCTIVE for Phase 09 data: guide version history, rule acknowledgements, the Phase 09 status / summary / effective-date columns.
-- Kept: every guide, category, rule set and rule version row (published or not), every announcement and notification, the audit logs.
--   * A rule-change announcement stays as an ordinary announcement without its link; delivered notifications keep their text.
--   * Discarded drafts become ordinary unpublished drafts again; archived guides stay unpublished.
-- Take a backup first. Run only by hand, against the intended database. Nothing runs this automatically.
-- There is NO force option: if a statement fails the whole transaction rolls back.
-- =============================================================================
begin;

-- 0. restore Phase 02's immutability trigger function exactly as it was (Phase 09 only added a one-time backfill exception to it)
create or replace function private.platform_rule_version_before()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.version_number is null or new.version_number = 0 then
      select coalesce(max(v.version_number), 0) + 1 into new.version_number
        from public.platform_rule_versions v where v.rule_id = new.rule_id;
    end if;
    if new.is_published and new.published_at is null then
      new.published_at := now();
    end if;
  elsif tg_op = 'UPDATE' then
    if old.is_published then
      raise exception 'A published rule version is immutable; create a new version instead' using errcode = 'restrict_violation';
    end if;
    if new.is_published and new.published_at is null then
      new.published_at := now();
    end if;
  end if;
  return new;
end;
$$;

-- 1. RPCs
drop function if exists public.my_rule_acknowledgements(integer, integer);
drop function if exists public.my_acknowledge_rule(uuid);
drop function if exists public.my_rule_history(uuid, integer, integer);
drop function if exists public.my_rule_version_get(uuid);
drop function if exists public.my_rules_overview();
drop function if exists public.admin_rule_version_get(uuid);
drop function if exists public.admin_rule_get(uuid);
drop function if exists public.admin_rule_list();
drop function if exists public.admin_rule_discard_draft(uuid);
drop function if exists public.admin_rule_publish(uuid, timestamptz, integer);
drop function if exists public.admin_rule_save(uuid, text, text, text, text, boolean, timestamptz, integer);
drop function if exists public.help_faq();
drop function if exists public.help_guide_get(text);
drop function if exists public.help_guides_list(text, text, text, integer, integer);
drop function if exists public.help_categories();
drop function if exists public.admin_guide_version_get(uuid);
drop function if exists public.admin_guide_get(uuid);
drop function if exists public.admin_guide_list(text, uuid, text, text, integer, integer);
drop function if exists public.admin_guide_restore_version(uuid, uuid);
drop function if exists public.admin_guide_restore(uuid);
drop function if exists public.admin_guide_archive(uuid);
drop function if exists public.admin_guide_discard_draft(uuid);
drop function if exists public.admin_guide_publish(uuid, integer);
drop function if exists public.admin_guide_save(uuid, uuid, text, text, text, text, text, text, text, integer);
drop function if exists public.admin_guide_category_list();
drop function if exists public.admin_guide_category_save(uuid, text, text, text, integer, boolean);

-- 2. new tables (data loss: version history and acknowledgements) - dropped before the helpers their constraints use
alter table public.guides drop constraint if exists g_published_version_fkey;
drop table if exists public.rule_acknowledgements;
drop table if exists public.guide_versions;

-- 3. announcements: restore the Phase 08 batch function, then drop the Phase 09 columns
create or replace function private.announcement_process_batch(p_id uuid, p_batch integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a public.announcements; v_batch integer := least(greatest(coalesce(p_batch, 200), 1), 1000);
  v_n integer; v_last uuid; r record; v_nid uuid; v_pending integer; v_done integer := 0; v_fail integer := 0; v_skip integer := 0;
begin
  select * into a from public.announcements x where x.id = p_id and x.status = 'publishing' for update skip locked;
  if not found then return jsonb_build_object('state', 'idle'); end if;
  if a.expires_at is not null and a.expires_at <= now() then
    update public.announcement_deliveries d set state = 'skipped_expired', updated_at = now() where d.announcement_id = a.id and d.state = 'pending';
    update public.announcements x set status = 'expired', expired_at = now() where x.id = a.id;
    perform private.announcement_log(a.id, null, 'expired_automatically', 'publishing', 'expired', private.announcement_counts(a.id));
    return jsonb_build_object('state', 'expired');
  end if;
  if not a.snapshot_done then
    with ids as (select i from private.announcement_audience_ids(a, a.snapshot_cursor, v_batch) i),
         ins as (insert into public.announcement_deliveries (announcement_id, user_id) select a.id, i from ids on conflict do nothing returning user_id)
    select (select count(*) from ids), (select i from ids order by i desc limit 1) into v_n, v_last;
    update public.announcements x set snapshot_cursor = coalesce(v_last, x.snapshot_cursor), snapshot_done = (v_n < v_batch) where x.id = a.id;
    return jsonb_build_object('state', 'snapshot', 'added', v_n, 'snapshotDone', v_n < v_batch);
  end if;
  for r in select d.user_id from public.announcement_deliveries d where d.announcement_id = a.id and d.state = 'pending'
            order by d.user_id limit v_batch for update skip locked loop
    begin
      if not private.notification_enabled(r.user_id, 'announcements') then
        update public.announcement_deliveries d set state = 'skipped_preference', updated_at = now() where d.announcement_id = a.id and d.user_id = r.user_id;
        v_skip := v_skip + 1;
      else
        v_nid := private.deliver_notification(r.user_id, 'announcement', a.title, a.body, 'announcement', a.id, 'announcement:' || a.id::text,
                   jsonb_build_object('important', a.is_important), '/account/notifications', 'announcements', true);
        if v_nid is null then
          select n.id into v_nid from public.notifications n where n.user_id = r.user_id and n.idempotency_key = 'announcement:' || a.id::text;
        end if;
        update public.announcement_deliveries d set state = 'delivered', notification_id = v_nid, delivered_at = now(), updated_at = now(), last_error_code = null,
               attempts = d.attempts + 1 where d.announcement_id = a.id and d.user_id = r.user_id;
        v_done := v_done + 1;
      end if;
    exception when others then
      update public.announcement_deliveries d set state = 'failed', attempts = d.attempts + 1, last_error_code = sqlstate, updated_at = now()
       where d.announcement_id = a.id and d.user_id = r.user_id;
      v_fail := v_fail + 1;
    end;
  end loop;
  select count(*) into v_pending from public.announcement_deliveries d where d.announcement_id = a.id and d.state = 'pending';
  if v_pending = 0 then
    update public.announcements x set status = 'published' where x.id = a.id;
    perform private.announcement_log(a.id, null, 'delivery_finished', 'publishing', 'published', private.announcement_counts(a.id));
  end if;
  return jsonb_build_object('state', case when v_pending = 0 then 'finished' else 'delivering' end, 'delivered', v_done, 'skipped', v_skip, 'failed', v_fail, 'pending', v_pending);
end;
$$;
revoke all on function private.announcement_process_batch(uuid, integer) from public, anon, authenticated, service_role;
drop function if exists private.rule_notify(uuid, uuid);
drop index if exists public.a_source_rule_version_key;
alter table public.announcements drop constraint if exists a_link_destination_safe;
alter table public.announcements drop column if exists link_destination, drop column if exists source_rule_version_id;

-- 4. rules
drop policy if exists prv_select on public.platform_rule_versions;   -- the Phase 09 policy reads the status column; recreated as Phase 02 left it in step 6
drop trigger if exists prv_guard9 on public.platform_rule_versions;
drop function if exists private.rule_version_guard();
drop function if exists private.rule_version_json(uuid, uuid, boolean);
drop function if exists private.rule_upcoming_version(uuid);
drop function if exists private.rule_effective_version(uuid);
drop index if exists public.prv_one_open_draft;
drop index if exists public.prv_effective_idx;
alter table public.platform_rule_versions
  drop constraint if exists prv_status_valid, drop constraint if exists prv_status_matches_flag, drop constraint if exists prv_published_has_effective,
  drop constraint if exists prv_summary_length, drop constraint if exists prv_revision_positive, drop constraint if exists prv_text_length, drop constraint if exists prv_text_safe;
alter table public.platform_rule_versions
  drop column if exists status, drop column if exists change_summary, drop column if exists is_important, drop column if exists effective_at,
  drop column if exists revision, drop column if exists published_by, drop column if exists updated_by, drop column if exists updated_at;
alter table public.platform_rules drop constraint if exists pr_title_length;

-- 5. guides
drop function if exists private.help_visible_guide(public.guides);
drop index if exists public.g_listing_idx;
drop index if exists public.g_status_idx;
drop index if exists public.g_published_version_idx;
alter table public.guides drop constraint if exists g_published_version_fkey;
alter table public.guides
  drop constraint if exists g_kind_valid, drop constraint if exists g_status_valid, drop constraint if exists g_status_matches_flag, drop constraint if exists g_archived_consistent,
  drop constraint if exists g_summary_length, drop constraint if exists g_revision_positive, drop constraint if exists g_text_length;
alter table public.guides
  drop column if exists summary, drop column if exists kind, drop column if exists status, drop column if exists revision, drop column if exists published_version_id,
  drop column if exists current_version, drop column if exists last_published_at, drop column if exists archived_at, drop column if exists archived_by, drop column if exists updated_by;
alter table public.guide_categories drop constraint if exists gc_text_length;
drop function if exists private.guide_version_guard();
drop function if exists private.content_is_safe(text);
drop function if exists private.content_clean(text);

-- 6. policies and grants exactly as Phase 02 left them
drop policy if exists prv_select on public.platform_rule_versions;
create policy prv_select on public.platform_rule_versions for select to authenticated
  using (((exists (select 1 from public.platform_rules r where r.published_version_id = platform_rule_versions.id and r.is_active)) or (select private.has_any_admin_permission(array['rules.view'::text, 'rules.manage'::text]))));
create policy gc_insert on public.guide_categories for insert to authenticated with check ((select private.has_admin_permission('guides.manage'::text)));
create policy gc_update on public.guide_categories for update to authenticated using ((select private.has_admin_permission('guides.manage'::text))) with check ((select private.has_admin_permission('guides.manage'::text)));
create policy gc_delete on public.guide_categories for delete to authenticated using ((select private.has_admin_permission('guides.manage'::text)));
create policy g_insert on public.guides for insert to authenticated with check ((select private.has_admin_permission('guides.manage'::text)));
create policy g_update on public.guides for update to authenticated using ((select private.has_admin_permission('guides.manage'::text))) with check ((select private.has_admin_permission('guides.manage'::text)));
create policy g_delete on public.guides for delete to authenticated using ((select private.has_admin_permission('guides.manage'::text)));
create policy pr_insert on public.platform_rules for insert to authenticated with check ((select private.has_admin_permission('rules.manage'::text)));
create policy pr_update on public.platform_rules for update to authenticated using ((select private.has_admin_permission('rules.manage'::text))) with check ((select private.has_admin_permission('rules.manage'::text)));
create policy prv_insert on public.platform_rule_versions for insert to authenticated with check ((select private.has_admin_permission('rules.manage'::text)));
create policy prv_update on public.platform_rule_versions for update to authenticated using ((select private.has_admin_permission('rules.manage'::text))) with check ((select private.has_admin_permission('rules.manage'::text)));
grant insert, update, delete on public.guide_categories, public.guides to authenticated;
grant insert, update on public.platform_rules, public.platform_rule_versions to authenticated;

-- 7. the nine permissions (role assignments first)
delete from public.admin_role_permissions where permission_id in (select id from public.admin_permissions where code in
  ('guides.create','guides.edit','guides.publish','guides.archive','guides.categories','rules.create','rules.edit','rules.publish','rules.acknowledgements'));
delete from public.admin_permissions where code in
  ('guides.create','guides.edit','guides.publish','guides.archive','guides.categories','rules.create','rules.edit','rules.publish','rules.acknowledgements');

commit;
