-- Phase 14.2 — Rules Management & Governance
-- Extends Phase 09 rule versioning and the existing append-only audit + Phase 08 announcement engines.
-- No new role is created and no wallet/campaign/reward data is changed.
begin;

insert into public.admin_permissions (code, section, description)
values ('rules.audit', 'al_task_rules', 'View immutable rule change history and before/after snapshots')
on conflict (code) do nothing;

insert into public.admin_role_permissions (role_id, permission_id)
select distinct role_link.role_id, audit_permission.id
  from public.admin_role_permissions role_link
  join public.admin_permissions manage_permission on manage_permission.id = role_link.permission_id and manage_permission.code = 'rules.manage'
  cross join public.admin_permissions audit_permission
 where audit_permission.code = 'rules.audit'
on conflict do nothing;

drop function public.admin_rule_save(uuid,text,text,text,text,boolean,timestamptz,integer);
drop function public.admin_rule_publish(uuid,timestamptz,integer);
drop function public.admin_rule_discard_draft(uuid);

create index if not exists aal_rule_target_created_idx
  on public.admin_activity_logs (target_entity_type, target_entity_id, created_at desc, id desc)
  where target_entity_type in ('platform_rules', 'platform_rule_versions');


create or replace function private.audit_rule_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb := to_jsonb(coalesce(new, old));
  v_key text;
  v_reason text := nullif(current_setting('app.al_task_rule_change_reason', true), '');
begin
  if (select auth.uid()) is null or not private.is_admin() then
    return coalesce(new, old);
  end if;
  v_key := coalesce(v_row ->> 'id', v_row ->> 'key', v_row ->> 'campaign_id');
  perform private.log_admin_activity(
    lower(tg_op) || '_' || tg_table_name,
    tg_table_name,
    v_key,
    case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end,
    case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end,
    jsonb_build_object('source', 'rules_center') || case when v_reason is null then '{}'::jsonb else jsonb_build_object('changeReason', v_reason) end
  );
  return coalesce(new, old);
end;
$$;
revoke all on function private.audit_rule_change() from public, anon, authenticated, service_role;

drop trigger if exists platform_rules_audit on public.platform_rules;
create trigger platform_rules_audit after insert or update or delete on public.platform_rules for each row execute function private.audit_rule_change();
drop trigger if exists platform_rule_versions_audit on public.platform_rule_versions;
create trigger platform_rule_versions_audit after insert or update or delete on public.platform_rule_versions for each row execute function private.audit_rule_change();


create or replace function public.admin_rule_save(
  p_rule_id uuid, p_slug text, p_title text, p_content text, p_change_summary text, p_important boolean, p_effective_at timestamptz, p_expected_revision integer default null, p_change_reason text default null)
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
  v_reason text := private.content_clean(p_change_reason);
begin
  if char_length(v_reason) not between 8 and 500 or not private.content_is_safe(v_reason) then raise exception 'invalid_change_reason' using errcode = 'check_violation'; end if;
  if char_length(v_title) not between 3 and 120 then raise exception 'invalid_title' using errcode = 'check_violation'; end if;
  if char_length(v_content) not between 20 and 60000 then raise exception 'invalid_content' using errcode = 'check_violation'; end if;
  if char_length(v_sum) > 500 then raise exception 'invalid_change_summary' using errcode = 'check_violation'; end if;
  if not (private.content_is_safe(v_title) and private.content_is_safe(v_content) and private.content_is_safe(v_sum)) then raise exception 'unsafe_content' using errcode = 'check_violation'; end if;
  if p_effective_at is not null and p_effective_at > now() + interval '366 days' then raise exception 'effective_too_far' using errcode = 'check_violation'; end if;

  perform set_config('app.al_task_rule_change_reason', v_reason, true);
  if p_rule_id is null then
    if v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(v_slug) > 80 then raise exception 'invalid_slug' using errcode = 'check_violation'; end if;
    begin
      insert into public.platform_rules (slug, title) values (v_slug, v_title) returning * into r;
    exception when unique_violation then
      raise exception 'slug_taken' using errcode = 'unique_violation';
    end;
    insert into public.platform_rule_versions (rule_id, version_number, title, content, status, change_summary, is_important, effective_at, created_by, updated_by)
    values (r.id, 1, v_title, v_content, 'draft', v_sum, coalesce(p_important, false), p_effective_at, v_admin, v_admin) returning * into v;
    perform set_config('app.al_task_rule_change_reason', '', true);
    perform private.log_admin_activity('rule_create', 'platform_rules', r.id::text, null, jsonb_build_object('slug', r.slug, 'title', r.title, 'version', 1), jsonb_build_object('changeReason', v_reason));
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
  perform set_config('app.al_task_rule_change_reason', '', true);
  perform private.log_admin_activity('rule_draft_save', 'platform_rules', r.id::text, null, jsonb_build_object('version', v.version_number, 'versionId', v.id, 'important', v.is_important), jsonb_build_object('changeReason', v_reason));
  return jsonb_build_object('ruleId', r.id, 'versionId', v.id, 'version', v.version_number, 'revision', v.revision);
end;
$$;

create or replace function public.admin_rule_publish(p_version_id uuid, p_effective_at timestamptz default null, p_expected_revision integer default null, p_change_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('rules.publish');
  r public.platform_rules; v public.platform_rule_versions; p public.platform_rule_versions; v_eff timestamptz; v_ann uuid;
  v_reason text := private.content_clean(p_change_reason);
begin
  if char_length(v_reason) not between 8 and 500 or not private.content_is_safe(v_reason) then raise exception 'invalid_change_reason' using errcode = 'check_violation'; end if;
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
  perform set_config('app.al_task_rule_change_reason', v_reason, true);
  update public.platform_rule_versions x set status = 'published', is_published = true, published_at = now(), effective_at = v_eff, published_by = v_admin, updated_by = v_admin
   where x.id = v.id returning * into v;
  update public.platform_rules x set title = v.title where x.id = r.id;
  perform set_config('app.al_task_rule_change_reason', '', true);
  if v.is_important then v_ann := private.rule_notify(v.id, v_admin); end if;
  perform private.log_admin_activity('rule_publish', 'platform_rule_versions', v.id::text, null,
    jsonb_build_object('ruleId', r.id, 'slug', r.slug, 'version', v.version_number, 'effectiveAt', v.effective_at, 'important', v.is_important, 'announcementId', v_ann), jsonb_build_object('changeReason', v_reason));
  return jsonb_build_object('id', v.id, 'version', v.version_number, 'effectiveAt', v.effective_at, 'publishedAt', v.published_at, 'already', false, 'announcementId', v_ann);
end;
$$;

create or replace function public.admin_rule_discard_draft(p_version_id uuid, p_change_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('rules.edit');
  r public.platform_rules; v public.platform_rule_versions;
  v_reason text := private.content_clean(p_change_reason);
begin
  if char_length(v_reason) not between 8 and 500 or not private.content_is_safe(v_reason) then raise exception 'invalid_change_reason' using errcode = 'check_violation'; end if;
  select x.rule_id into v.rule_id from public.platform_rule_versions x where x.id = p_version_id;
  if v.rule_id is null then raise exception 'rule_version_not_found' using errcode = 'no_data_found'; end if;
  select * into r from public.platform_rules x where x.id = v.rule_id for update;
  select * into v from public.platform_rule_versions x where x.id = p_version_id for update;
  if v.status <> 'draft' then raise exception 'rule_version_not_publishable' using errcode = 'restrict_violation'; end if;
  perform set_config('app.al_task_rule_change_reason', v_reason, true);
  update public.platform_rule_versions x set status = 'discarded', updated_by = v_admin where x.id = v.id;
  perform set_config('app.al_task_rule_change_reason', '', true);
  perform private.log_admin_activity('rule_draft_discard', 'platform_rules', r.id::text, null, jsonb_build_object('version', v.version_number, 'versionId', v.id), jsonb_build_object('changeReason', v_reason));
  return jsonb_build_object('ruleId', r.id, 'discarded', true);
end;
$$;


create or replace function public.admin_rule_audit_history(
  p_rule_id uuid,
  p_limit integer default 30,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('rules.audit');
  v_limit integer := least(greatest(coalesce(p_limit, 30), 1), 50);
  v_offset integer := least(greatest(coalesce(p_offset, 0), 0), 10000);
  v_total bigint;
  v_items jsonb;
begin
  if not exists (select 1 from public.platform_rules r where r.id = p_rule_id) then
    raise exception 'rule_not_found' using errcode = 'no_data_found';
  end if;

  select count(*) into v_total
    from public.admin_activity_logs l
   where (l.target_entity_type = 'platform_rules' and l.target_entity_id = p_rule_id::text)
      or (l.target_entity_type = 'platform_rule_versions' and exists (
        select 1 from public.platform_rule_versions v where v.id::text = l.target_entity_id and v.rule_id = p_rule_id
      ));

  select coalesce(jsonb_agg(x.item order by x.created_at desc, x.id desc), '[]'::jsonb)
    into v_items
    from (
      select l.id, l.created_at,
        jsonb_build_object(
          'id', l.id,
          'createdAt', l.created_at,
          'action', l.action,
          'entityType', l.target_entity_type,
          'entityId', l.target_entity_id,
          'actorUsername', p.username,
          'adminUserId', l.admin_user_id,
          'adminRoleCodes', to_jsonb(l.admin_role_codes),
          'beforeData', l.before_data,
          'afterData', l.after_data,
          'reason', nullif(l.request_metadata ->> 'changeReason', ''),
          'announcementId', coalesce(l.after_data ->> 'announcementId', a.id::text)
        ) as item
      from public.admin_activity_logs l
      left join public.profiles p on p.id = l.admin_user_id
      left join public.platform_rule_versions v
        on l.target_entity_type = 'platform_rule_versions' and v.id::text = l.target_entity_id
      left join public.announcements a on a.source_rule_version_id = v.id
      where (l.target_entity_type = 'platform_rules' and l.target_entity_id = p_rule_id::text)
         or (l.target_entity_type = 'platform_rule_versions' and v.rule_id = p_rule_id)
      order by l.created_at desc, l.id desc
      limit v_limit offset v_offset
    ) x;

  return jsonb_build_object('items', v_items, 'total', v_total, 'hasNext', v_offset + v_limit < v_total);
end;
$$;

revoke all on function public.admin_rule_audit_history(uuid,integer,integer) from public, anon, authenticated, service_role;
grant execute on function public.admin_rule_audit_history(uuid,integer,integer) to authenticated;
comment on function public.admin_rule_audit_history(uuid,integer,integer) is
  'RPC (admin: rules.audit): paginated rule-scoped append-only change history with before/after snapshots and sanitized reason; request IP and user-agent metadata are not exposed.';


revoke all on function public.admin_rule_save(uuid,text,text,text,text,boolean,timestamptz,integer,text) from public, anon, authenticated, service_role;
revoke all on function public.admin_rule_publish(uuid,timestamptz,integer,text) from public, anon, authenticated, service_role;
revoke all on function public.admin_rule_discard_draft(uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.admin_rule_save(uuid,text,text,text,text,boolean,timestamptz,integer,text) to authenticated;
grant execute on function public.admin_rule_publish(uuid,timestamptz,integer,text) to authenticated;
grant execute on function public.admin_rule_discard_draft(uuid,text) to authenticated;

comment on function public.admin_rule_save(uuid,text,text,text,text,boolean,timestamptz,integer,text) is
  'RPC (admin: rules.create / rules.edit): save a draft with a mandatory internal change reason. Published versions remain immutable.';
comment on function public.admin_rule_publish(uuid,timestamptz,integer,text) is
  'RPC (admin: rules.publish): publish a draft as an immutable version with a mandatory audit reason; important changes use the Phase 08 announcement engine.';
comment on function public.admin_rule_discard_draft(uuid,text) is
  'RPC (admin: rules.edit): discard an unpublished draft with a mandatory audit reason. The discarded record is retained.';

commit;
