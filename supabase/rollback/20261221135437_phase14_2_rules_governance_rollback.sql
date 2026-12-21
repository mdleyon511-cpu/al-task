-- Phase 14.2 rollback — restore Phase 09 RPC signatures and audit triggers.
begin;
drop function if exists public.admin_rule_audit_history(uuid,integer,integer);
drop function if exists public.admin_rule_save(uuid,text,text,text,text,boolean,timestamptz,integer,text);
drop function if exists public.admin_rule_publish(uuid,timestamptz,integer,text);
drop function if exists public.admin_rule_discard_draft(uuid,text);

create or replace function public.admin_rule_save(
  p_rule_id uuid, p_slug text, p_title text, p_content text, p_change_summary text, p_important boolean, p_effective_at timestamptz, p_expected_revision integer default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission(case when p_rule_id is null then 'rules.create' else 'rules.edit' end);
  r public.platform_rules; v public.platform_rule_versions;
  v_title text := private.content_clean(p_title); v_content text := private.content_clean(p_content); v_sum text := private.content_clean(p_change_summary);
  v_slug text := lower(btrim(coalesce(p_slug, '')));
begin
  if char_length(v_title) not between 3 and 120 then raise exception 'invalid_title' using errcode = 'check_violation'; end if;
  if char_length(v_content) not between 20 and 60000 then raise exception 'invalid_content' using errcode = 'check_violation'; end if;
  if char_length(v_sum) > 500 then raise exception 'invalid_change_summary' using errcode = 'check_violation'; end if;
  if not (private.content_is_safe(v_title) and private.content_is_safe(v_content) and private.content_is_safe(v_sum)) then raise exception 'unsafe_content' using errcode = 'check_violation'; end if;
  if p_effective_at is not null and p_effective_at > now() + interval '366 days' then raise exception 'effective_too_far' using errcode = 'check_violation'; end if;

  if p_rule_id is null then
    if v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(v_slug) > 80 then raise exception 'invalid_slug' using errcode = 'check_violation'; end if;
    begin
      insert into public.platform_rules (slug, title) values (v_slug, v_title) returning * into r;
    exception when unique_violation then
      raise exception 'slug_taken' using errcode = 'unique_violation';
    end;
    insert into public.platform_rule_versions (rule_id, version_number, title, content, status, change_summary, is_important, effective_at, created_by, updated_by)
    values (r.id, 1, v_title, v_content, 'draft', v_sum, coalesce(p_important, false), p_effective_at, v_admin, v_admin) returning * into v;
    perform private.log_admin_activity('rule_create', 'platform_rules', r.id::text, null, jsonb_build_object('slug', r.slug, 'title', r.title, 'version', 1));
    return jsonb_build_object('ruleId', r.id, 'versionId', v.id, 'version', 1, 'revision', v.revision);
  end if;

  select * into r from public.platform_rules x where x.id = p_rule_id for update;      -- serialises every change to this rule set
  if not found then raise exception 'rule_not_found' using errcode = 'no_data_found'; end if;
  select * into v from public.platform_rule_versions x where x.rule_id = r.id and x.status = 'draft' for update;
  if found then
    if p_expected_revision is not null and p_expected_revision <> v.revision then raise exception 'rule_changed' using errcode = '40001'; end if;
    update public.platform_rule_versions x set title = v_title, content = v_content, change_summary = v_sum, is_important = coalesce(p_important, false),
           effective_at = p_effective_at, revision = x.revision + 1, updated_by = v_admin where x.id = v.id returning * into v;
  else
    if char_length(v_sum) < 3 then raise exception 'invalid_change_summary' using errcode = 'check_violation'; end if;   -- a new revision must say what changed
    insert into public.platform_rule_versions (rule_id, version_number, title, content, status, change_summary, is_important, effective_at, created_by, updated_by)
    values (r.id, (select coalesce(max(x.version_number), 0) + 1 from public.platform_rule_versions x where x.rule_id = r.id), v_title, v_content, 'draft', v_sum,
            coalesce(p_important, false), p_effective_at, v_admin, v_admin) returning * into v;
  end if;
  perform private.log_admin_activity('rule_draft_save', 'platform_rules', r.id::text, null, jsonb_build_object('version', v.version_number, 'versionId', v.id, 'important', v.is_important));
  return jsonb_build_object('ruleId', r.id, 'versionId', v.id, 'version', v.version_number, 'revision', v.revision);
end;
$$;

create or replace function public.admin_rule_publish(p_version_id uuid, p_effective_at timestamptz default null, p_expected_revision integer default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('rules.publish');
  r public.platform_rules; v public.platform_rule_versions; p public.platform_rule_versions; v_eff timestamptz; v_ann uuid;
begin
  select x.rule_id into v.rule_id from public.platform_rule_versions x where x.id = p_version_id;
  if v.rule_id is null then raise exception 'rule_version_not_found' using errcode = 'no_data_found'; end if;
  select * into r from public.platform_rules x where x.id = v.rule_id for update;      -- one publication at a time per rule set
  select * into v from public.platform_rule_versions x where x.id = p_version_id for update;
  if v.status = 'published' then
    return jsonb_build_object('id', v.id, 'version', v.version_number, 'effectiveAt', v.effective_at, 'publishedAt', v.published_at, 'already', true,
      'announcementId', (select a.id from public.announcements a where a.source_rule_version_id = v.id));
  end if;
  if v.status <> 'draft' then raise exception 'rule_version_not_publishable' using errcode = 'restrict_violation'; end if;
  if p_expected_revision is not null and p_expected_revision <> v.revision then raise exception 'rule_changed' using errcode = '40001'; end if;
  if not r.is_active then raise exception 'rule_inactive' using errcode = 'restrict_violation'; end if;
  v_eff := coalesce(p_effective_at, v.effective_at, now());
  if v_eff < now() - interval '1 minute' then raise exception 'effective_in_past' using errcode = 'check_violation'; end if;
  if v_eff > now() + interval '366 days' then raise exception 'effective_too_far' using errcode = 'check_violation'; end if;
  v_eff := greatest(v_eff, now());
  select * into p from public.platform_rule_versions x where x.rule_id = r.id and x.status = 'published' order by x.version_number desc limit 1;
  if found then
    if v_eff < p.effective_at then raise exception 'effective_before_previous' using errcode = 'check_violation'; end if;
    if p.title = v.title and p.content = v.content then raise exception 'no_changes' using errcode = 'restrict_violation'; end if;
  end if;
  update public.platform_rule_versions x set status = 'published', is_published = true, published_at = now(), effective_at = v_eff, published_by = v_admin, updated_by = v_admin
   where x.id = v.id returning * into v;
  update public.platform_rules x set title = v.title where x.id = r.id;
  if v.is_important then v_ann := private.rule_notify(v.id, v_admin); end if;
  perform private.log_admin_activity('rule_publish', 'platform_rule_versions', v.id::text, null,
    jsonb_build_object('ruleId', r.id, 'slug', r.slug, 'version', v.version_number, 'effectiveAt', v.effective_at, 'important', v.is_important, 'announcementId', v_ann));
  return jsonb_build_object('id', v.id, 'version', v.version_number, 'effectiveAt', v.effective_at, 'publishedAt', v.published_at, 'already', false, 'announcementId', v_ann);
end;
$$;

create or replace function public.admin_rule_discard_draft(p_version_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('rules.edit');
  r public.platform_rules; v public.platform_rule_versions;
begin
  select x.rule_id into v.rule_id from public.platform_rule_versions x where x.id = p_version_id;
  if v.rule_id is null then raise exception 'rule_version_not_found' using errcode = 'no_data_found'; end if;
  select * into r from public.platform_rules x where x.id = v.rule_id for update;
  select * into v from public.platform_rule_versions x where x.id = p_version_id for update;
  if v.status <> 'draft' then raise exception 'rule_version_not_publishable' using errcode = 'restrict_violation'; end if;
  update public.platform_rule_versions x set status = 'discarded', updated_by = v_admin where x.id = v.id;
  perform private.log_admin_activity('rule_draft_discard', 'platform_rules', r.id::text, null, jsonb_build_object('version', v.version_number, 'versionId', v.id));
  return jsonb_build_object('ruleId', r.id, 'discarded', true);
end;
$$;

revoke all on function public.admin_rule_save(uuid,text,text,text,text,boolean,timestamptz,integer) from public, anon, authenticated, service_role;
revoke all on function public.admin_rule_publish(uuid,timestamptz,integer) from public, anon, authenticated, service_role;
revoke all on function public.admin_rule_discard_draft(uuid) from public, anon, authenticated, service_role;
grant execute on function public.admin_rule_save(uuid,text,text,text,text,boolean,timestamptz,integer) to authenticated;
grant execute on function public.admin_rule_publish(uuid,timestamptz,integer) to authenticated;
grant execute on function public.admin_rule_discard_draft(uuid) to authenticated;

drop trigger if exists platform_rules_audit on public.platform_rules;
create trigger platform_rules_audit after insert or update or delete on public.platform_rules for each row execute function private.audit_admin_change();
drop trigger if exists platform_rule_versions_audit on public.platform_rule_versions;
create trigger platform_rule_versions_audit after insert or update or delete on public.platform_rule_versions for each row execute function private.audit_admin_change();
drop function if exists private.audit_rule_change();
drop index if exists public.aal_rule_target_created_idx;
delete from public.admin_role_permissions arp using public.admin_permissions p
 where arp.permission_id = p.id and p.code = 'rules.audit';
delete from public.admin_permissions where code = 'rules.audit';
-- Historical append-only activity rows are intentionally retained.
commit;
