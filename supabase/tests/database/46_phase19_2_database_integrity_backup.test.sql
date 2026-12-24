begin;
select plan(50);

select ok(to_regprocedure('public.search_available_tasks(text,text,text,integer,integer)') is not null,'worker search RPC exists');
select ok(to_regprocedure('private.available_tasks_for(uuid)') is not null,'private eligibility helper exists');
select ok(to_regprocedure('public.get_task_details(uuid)') is not null,'worker detail RPC exists');
select ok(to_regprocedure('public.cancel_task_reservation(uuid)') is not null,'worker reservation cancel RPC exists');
select ok(to_regprocedure('public.get_my_campaign_stats(uuid)') is not null,'advertiser campaign statistics RPC exists');
select ok(to_regprocedure('public.admin_dashboard_stats()') is not null,'Admin dashboard stats RPC exists');
select ok(to_regprocedure('public.admin_list_campaigns(text,text,text,integer,integer)') is not null,'Admin campaign reader exists');
select ok(to_regprocedure('public.admin_list_submissions(text,integer,integer)') is not null,'Admin submission reader exists');
select ok(to_regprocedure('public.admin_list_task_reports(text,integer,integer)') is not null,'Admin report reader exists');
select ok(to_regprocedure('public.admin_list_verification_queue(text,text,integer,integer)') is not null,'Admin verification queue exists');
select ok(to_regprocedure('public.admin_decide_verification(uuid,text,text,boolean,boolean,integer,text)') is not null,'Phase 06 Admin verification adapter exists');
select ok(to_regprocedure('public.admin_review_queue_submission(uuid,boolean,text)') is not null,'Admin queue review RPC exists');
select ok(to_regprocedure('public.admin_resolve_task_report(uuid,public.report_review_status,text)') is not null,'Admin report resolution RPC exists');
select ok(to_regprocedure('public.create_pro_campaign_request(public.pro_campaign_category,text,text,text,text,integer,uuid)') is not null,'Pro request creation RPC exists');
select ok(to_regprocedure('public.admin_review_pro_campaign_request(uuid,boolean,text)') is not null,'Pro request Admin review RPC exists');

select ok((select p.prosecdef and coalesce(p.proconfig,'{}') @> array['search_path=""'] from pg_proc p where p.oid='private.available_tasks_for(uuid)'::regprocedure),'private eligibility helper is SECURITY DEFINER with pinned empty search_path');
select ok((select p.prosecdef and coalesce(p.proconfig,'{}') @> array['search_path=""'] from pg_proc p where p.oid='public.search_available_tasks(text,text,text,integer,integer)'::regprocedure),'worker search RPC is SECURITY DEFINER with pinned empty search_path');
select ok(has_function_privilege('authenticated','public.search_available_tasks(text,text,text,integer,integer)','EXECUTE'),'authenticated workers can execute task search');
select ok(not has_function_privilege('anon','public.search_available_tasks(text,text,text,integer,integer)','EXECUTE'),'anonymous users cannot execute task search');
select ok((select p.prosecdef and coalesce(p.proconfig,'{}') @> array['search_path=""'] from pg_proc p where p.oid='public.get_task_details(uuid)'::regprocedure),'task details RPC is SECURITY DEFINER with pinned empty search_path');
select ok(has_function_privilege('authenticated','public.get_task_details(uuid)','EXECUTE'),'authenticated users can request their task details');
select ok(not has_function_privilege('anon','public.get_task_details(uuid)','EXECUTE'),'anonymous users cannot request task details');
select ok((select p.prosecdef and coalesce(p.proconfig,'{}') @> array['search_path=""'] from pg_proc p where p.oid='public.admin_dashboard_stats()'::regprocedure),'Admin dashboard RPC is SECURITY DEFINER with pinned empty search_path');
select ok(has_function_privilege('authenticated','public.admin_dashboard_stats()','EXECUTE'),'authenticated callers reach the permission-checked Admin dashboard RPC');
select ok(not has_function_privilege('anon','public.admin_dashboard_stats()','EXECUTE'),'anonymous users cannot execute Admin dashboard RPC');
select ok((select p.prosecdef and coalesce(p.proconfig,'{}') @> array['search_path=""'] from pg_proc p where p.oid='public.admin_decide_verification(uuid,text,text,boolean,boolean,integer,text)'::regprocedure),'Admin verification adapter is SECURITY DEFINER with pinned empty search_path');
select ok(has_function_privilege('authenticated','public.admin_decide_verification(uuid,text,text,boolean,boolean,integer,text)','EXECUTE'),'authenticated caller can invoke permission-checked Admin verification adapter');
select ok(not has_function_privilege('anon','public.admin_decide_verification(uuid,text,text,boolean,boolean,integer,text)','EXECUTE'),'anonymous users cannot execute Admin verification adapter');

select ok((select c.relrowsecurity from pg_class c where c.oid='public.pro_campaign_requests'::regclass),'Pro campaign requests table has RLS enabled');
select ok(exists(select 1 from information_schema.columns where table_schema='public' and table_name='pro_campaign_requests' and column_name='total_price' and is_generated='ALWAYS'),'Pro request total_price is database-generated');
select ok(exists(select 1 from pg_policies where schemaname='public' and tablename='pro_campaign_requests' and policyname='pcr_select_own' and cmd='SELECT'),'Pro request owner-read policy exists');
select ok(exists(select 1 from pg_policies where schemaname='public' and tablename='pro_campaign_requests' and policyname='pcr_select_admin' and cmd='SELECT'),'Pro request Admin-read policy exists');
select ok(not has_table_privilege('anon','public.pro_campaign_requests','SELECT'),'anonymous users cannot select Pro campaign requests');
select ok(not has_table_privilege('authenticated','public.pro_campaign_requests','INSERT'),'browser clients cannot insert Pro requests directly');

select ok(exists(select 1 from storage.buckets where id='network-evidence' and public=false),'network evidence bucket exists and is private');
select ok(exists(select 1 from storage.buckets where id='task-proofs' and public=false),'task proof bucket exists and is private');
select ok(exists(select 1 from storage.buckets where id='deposit-proofs' and public=false),'deposit proof bucket exists and is private');
select ok((select count(*)=6 from pg_policies where schemaname='storage' and tablename='objects' and policyname in ('al_evidence_read_own','al_evidence_read_admin','al_proofs_read_own','al_proofs_read_admin','al_deposit_read_own','al_deposit_read_admin')),'only six explicit read policies back the three Phase 06 upload buckets');

select ok((select count(*)=6 from pg_enum e join pg_type t on t.oid=e.enumtypid join pg_namespace n on n.oid=t.typnamespace
  where n.nspname='public' and t.typname='pro_campaign_category'
    and e.enumlabel in ('instagram','tiktok','facebook','telegram','threads','android_app_download')),'all six historical Phase 06 Pro categories exist');
select ok(exists(select 1 from public.admin_permissions where code='pro_campaigns.review'),'Pro review permission exists');
select ok(exists(select 1 from public.admin_role_permissions rp join public.admin_roles r on r.id=rp.role_id join public.admin_permissions p on p.id=rp.permission_id where r.code='super_admin' and p.code='pro_campaigns.review'),'Super Admin has the Pro review permission');
select ok(exists(select 1 from public.admin_role_permissions rp join public.admin_roles r on r.id=rp.role_id join public.admin_permissions p on p.id=rp.permission_id where r.code='moderator' and p.code='pro_campaigns.review'),'Moderator retains the historical Pro review permission');
select ok(not exists(select 1 from public.admin_role_permissions rp join public.admin_roles r on r.id=rp.role_id join public.admin_permissions p on p.id=rp.permission_id where r.code not in ('super_admin','moderator') and p.code='pro_campaigns.review'),'no additional Admin role receives the Pro review permission');

select ok((select count(*)=5 from pg_constraint where convalidated and conname in ('gc_text_length','g_text_length','prv_text_length','prv_text_safe','pr_title_length')),'all five prechecked Phase 09 content constraints are validated');
select ok((select count(*)=0 from public.task_submissions s left join public.task_reservations r on r.id=s.reservation_id where r.id is null),'all submissions retain a valid reservation');
select ok((select count(*)=0 from public.task_submissions s join public.task_reservations r on r.id=s.reservation_id where s.campaign_id<>r.campaign_id or s.worker_id<>r.worker_id),'submission and reservation owners/campaigns match');
select ok((select count(*)=0 from public.task_reservations where status='active' and expires_at<=now()),'no expired active reservations remain');
select ok((select count(*)=0 from public.campaigns c where c.submitted_count<>(select count(*) from public.task_submissions s where s.campaign_id=c.id)),'campaign submitted counters match submission rows');
select ok((select count(*)=0 from public.profiles p where not exists(select 1 from public.user_roles ur where ur.user_id=p.id)),'every profile has an application role');
select ok(not exists(select 1 from pg_proc p where p.oid='public.search_available_tasks(text,text,text,integer,integer)'::regprocedure and pg_get_functiondef(p.oid) ilike '%target_url%'),'worker search result does not expose target URLs before reservation');

select * from finish();
rollback;
