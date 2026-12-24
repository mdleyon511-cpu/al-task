-- Phase 19.2 — read-only live precheck. This file must not mutate production data or schema.
-- Run before and after the Phase 19.2 migration and compare the result sets.

-- 1) Historical migration-ledger drift. Do not replay these whole migrations automatically.
select m.version, m.name,
       exists (select 1 from supabase_migrations.schema_migrations sm where sm.version = m.version) as in_remote_ledger
from (values
  ('20261117120000','phase05_network_account_management'),
  ('20261124120000','phase06_tasks_campaigns_admin'),
  ('20261124120100','phase06_canonical_identifier'),
  ('20261124120200','phase06_storage')
) as m(version, name)
order by m.version;

-- 2) Live RPC and table contract inventory.
select x.object_name, x.object_kind,
       case x.object_kind
         when 'function' then to_regprocedure(x.object_name) is not null
         when 'table' then to_regclass(x.object_name) is not null
       end as exists_now
from (values
  ('public.search_available_tasks(text,text,text,integer,integer)','function'),
  ('private.available_tasks_for(uuid)','function'),
  ('public.get_task_details(uuid)','function'),
  ('public.cancel_task_reservation(uuid)','function'),
  ('public.get_my_campaign_stats(uuid)','function'),
  ('public.admin_dashboard_stats()','function'),
  ('public.admin_list_campaigns(text,text,text,integer,integer)','function'),
  ('public.admin_list_submissions(text,integer,integer)','function'),
  ('public.admin_list_task_reports(text,integer,integer)','function'),
  ('public.admin_list_verification_queue(text,text,integer,integer)','function'),
  ('public.admin_decide_verification(uuid,text,text,boolean,boolean,integer,text)','function'),
  ('public.admin_review_queue_submission(uuid,boolean,text)','function'),
  ('public.admin_resolve_task_report(uuid,public.report_review_status,text)','function'),
  ('public.create_pro_campaign_request(public.pro_campaign_category,text,text,text,text,integer,uuid)','function'),
  ('public.admin_review_pro_campaign_request(uuid,boolean,text)','function'),
  ('public.pro_campaign_requests','table')
) as x(object_name, object_kind)
order by x.object_kind, x.object_name;

-- 3) Current application upload bucket inventory. All three Phase 06 buckets must be private.
select id, public, file_size_limit, allowed_mime_types
from storage.buckets
where id in ('network-evidence','task-proofs','deposit-proofs')
order by id;

-- 4) Deferred content constraints and their current validation state.
select c.conname, c.convalidated, pg_get_constraintdef(c.oid) as definition
from pg_constraint c
where c.conrelid in (
  'public.guide_categories'::regclass,
  'public.guides'::regclass,
  'public.platform_rule_versions'::regclass,
  'public.platform_rules'::regclass
)
and c.conname in ('gc_text_length','g_text_length','prv_text_length','prv_text_safe','pr_title_length')
order by c.conname;

-- 5) Current content-constraint violations. Expected count is zero for each before validation.
select 'guide_categories' as check_name, count(*)::bigint as violations
from public.guide_categories
where not (char_length(name) between 2 and 80 and (description is null or char_length(description) <= 300) and char_length(slug) <= 80)
union all
select 'guides', count(*)::bigint
from public.guides
where not (char_length(title) <= 150 and char_length(content) <= 50000 and char_length(slug) <= 80)
union all
select 'platform_rule_versions_length', count(*)::bigint
from public.platform_rule_versions
where not (char_length(title) <= 120 and char_length(content) <= 60000)
union all
select 'platform_rule_versions_safe', count(*)::bigint
from public.platform_rule_versions
where not (private.content_is_safe(title) and private.content_is_safe(content) and private.content_is_safe(change_summary))
union all
select 'platform_rules', count(*)::bigint
from public.platform_rules
where not (char_length(title) <= 120 and char_length(slug) <= 80)
order by check_name;

-- 6) Existing task and account relationship checks. Expected issue_count is zero for each.
select 'task_submissions_without_reservation' as check_name, count(*)::bigint as issue_count
from public.task_submissions s
left join public.task_reservations r on r.id = s.reservation_id
where r.id is null
union all
select 'reservation_campaign_worker_mismatch', count(*)::bigint
from public.task_submissions s
join public.task_reservations r on r.id = s.reservation_id
where s.campaign_id <> r.campaign_id or s.worker_id <> r.worker_id
union all
select 'active_reservations_expired', count(*)::bigint
from public.task_reservations r
where r.status = 'active' and r.expires_at <= now()
union all
select 'campaign_submitted_count_mismatch', count(*)::bigint
from public.campaigns c
where c.submitted_count <> (select count(*) from public.task_submissions s where s.campaign_id = c.id)
union all
select 'profiles_without_user_role', count(*)::bigint
from public.profiles p
where not exists (select 1 from public.user_roles ur where ur.user_id = p.id)
order by check_name;
