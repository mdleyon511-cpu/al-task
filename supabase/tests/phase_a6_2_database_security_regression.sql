-- A.6.2 cross-phase database security regression.
-- Reached only after the disposable PostgreSQL 17.12 A.4–A.5.4 replay.
begin read only;

do $a62_database_security$
declare
  v_count integer;
  v_table text;
  v_proc record;
begin
  if current_database() <> 'al_task_a4_scratch'
     or current_setting('server_version_num')::integer <> 170012 then
    raise exception 'A6.2 requires the exact disposable PostgreSQL 17.12 scratch target';
  end if;

  select count(*) into v_count
  from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relkind in ('r','p');
  if v_count <> 39 then
    raise exception 'A6.2 expected 39 public application tables after A5.4, found %',v_count;
  end if;

  select count(*) into v_count
  from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relkind in ('r','p') and c.relrowsecurity;
  if v_count <> 39 then
    raise exception 'A6.2 every public application table must have RLS enabled; found % of 39',v_count;
  end if;

  if exists (
    select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind in ('r','p') and not c.relrowsecurity
  ) then
    raise exception 'A6.2 found a public application table with RLS disabled';
  end if;

  select count(*) into v_count from pg_policies where schemaname='public';
  if v_count <> 36 then
    raise exception 'A6.2 expected the known 36-policy finance-excluded baseline, found %',v_count;
  end if;

  if (select count(*) from public.admin_roles) <> 4
     or (select count(*) from public.admin_permissions) < 43
     or (select count(*) from public.admin_role_permissions) < 77 then
    raise exception 'A6.2 Admin role/permission reference catalog is missing expected baseline entries';
  end if;
  if exists (select 1 from public.admin_user_roles) then
    raise exception 'A6.2 default Admin assignment must remain empty; no Super Admin is auto-assigned';
  end if;

  foreach v_table in array array[
    'wallets','wallet_transactions','payment_methods','exchange_rate_quotes',
    'deposit_requests','withdrawal_requests','pro_campaign_requests'
  ] loop
    if to_regclass(format('public.%I',v_table)) is not null then
      raise exception 'A6.2 finance-excluded table public.% unexpectedly exists',v_table;
    end if;
  end loop;

  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','private')
      and p.proname=any(array[
        'apply_wallet_transaction','finalize_submission','create_deposit_request',
        'request_withdrawal','admin_review_deposit','admin_complete_withdrawal',
        'admin_reject_withdrawal','admin_adjust_wallet',
        'admin_review_pro_campaign_request','create_pro_campaign_request'
      ])
  ) then
    raise exception 'A6.2 finance/charge/settlement routine was unexpectedly imported';
  end if;

  if to_regprocedure('public.reserve_task(uuid)') is null
     or to_regprocedure('public.submit_task(uuid,text,text)') is null
     or to_regprocedure('public.report_task_issue(uuid,public.task_issue_category,text)') is null then
    raise exception 'A6.2 expected non-financial Worker task RPCs are missing';
  end if;

  if not has_function_privilege('authenticated','public.reserve_task(uuid)','EXECUTE')
     or not has_function_privilege('authenticated','public.submit_task(uuid,text,text)','EXECUTE')
     or not has_function_privilege('authenticated','public.report_task_issue(uuid,public.task_issue_category,text)','EXECUTE') then
    raise exception 'A6.2 authenticated Worker task RPC grants are missing';
  end if;

  if has_function_privilege('anon','public.reserve_task(uuid)','EXECUTE')
     or has_function_privilege('anon','public.submit_task(uuid,text,text)','EXECUTE')
     or has_function_privilege('anon','public.report_task_issue(uuid,public.task_issue_category,text)','EXECUTE')
     or has_function_privilege('service_role','public.reserve_task(uuid)','EXECUTE')
     or has_function_privilege('service_role','public.submit_task(uuid,text,text)','EXECUTE')
     or has_function_privilege('service_role','public.report_task_issue(uuid,public.task_issue_category,text)','EXECUTE') then
    raise exception 'A6.2 Worker task RPCs must not be executable by anon or service_role';
  end if;

  if to_regprocedure('private.require_active_user()') is null
     or has_function_privilege('anon','private.require_active_user()','EXECUTE')
     or has_function_privilege('authenticated','private.require_active_user()','EXECUTE')
     or has_function_privilege('service_role','private.require_active_user()','EXECUTE') then
    raise exception 'A6.2 active-account security helper must remain internal and API-inaccessible';
  end if;

  if to_regprocedure('private.close_campaign(uuid,public.campaign_status,text)') is null
     or has_function_privilege('anon','private.close_campaign(uuid,public.campaign_status,text)','EXECUTE')
     or has_function_privilege('authenticated','private.close_campaign(uuid,public.campaign_status,text)','EXECUTE')
     or has_function_privilege('service_role','private.close_campaign(uuid,public.campaign_status,text)','EXECUTE') then
    raise exception 'A6.2 internal campaign-close helper must remain API-inaccessible';
  end if;

  for v_proc in
    select p.oid,p.oid::regprocedure::text as signature
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','private')
      and p.prokind='f'
      and p.proname like 'admin\_%' escape '\'
  loop
    if has_function_privilege('anon',v_proc.oid,'EXECUTE')
       or has_function_privilege('authenticated',v_proc.oid,'EXECUTE')
       or has_function_privilege('service_role',v_proc.oid,'EXECUTE') then
      raise exception 'A6.2 privileged Admin routine remains API-executable: %',v_proc.signature;
    end if;
  end loop;

  if to_regclass('storage.buckets') is null
     or to_regclass('storage.objects') is null
     or not (select relrowsecurity from pg_class where oid='storage.objects'::regclass) then
    raise exception 'A6.2 private Storage catalog/RLS prerequisites are missing';
  end if;

  select count(*) into v_count
  from storage.buckets
  where id=any(array['network-evidence','task-proofs','support-attachments'])
    and public=false and file_size_limit=5242880;
  if v_count <> 3 then
    raise exception 'A6.2 expected three private, bounded Storage buckets, found %',v_count;
  end if;

  if not exists (
    select 1 from storage.buckets
    where id='task-proofs' and public=false and file_size_limit=5242880
      and allowed_mime_types=array['image/png','image/jpeg','image/webp']
  ) then
    raise exception 'A6.2 task-proofs bucket privacy, size or MIME allow-list changed';
  end if;

  select count(*) into v_count
  from pg_policies
  where schemaname='storage' and tablename='objects'
    and policyname=any(array[
      'a34_network_evidence_read','a34_task_proofs_read','a34_support_attachments_read',
      'al_support_read_own','al_support_read_admin'
    ])
    and cmd='SELECT' and roles=array['authenticated']::name[];
  if v_count <> 5 then
    raise exception 'A6.2 expected 3 private-read and 2 Support read policies, found %',v_count;
  end if;

  if exists (
    select 1 from pg_policies
    where schemaname='storage' and tablename='objects' and cmd <> 'SELECT'
      and (coalesce(qual,'') ilike '%task-proofs%' or coalesce(with_check,'') ilike '%task-proofs%')
  ) then
    raise exception 'A6.2 task-proof Storage must not have a browser write policy';
  end if;

  if exists (
    select 1 from pg_policies
    where schemaname='storage' and tablename='objects'
      and roles && array['anon']::name[]
      and (coalesce(qual,'') ilike '%task-proofs%' or coalesce(with_check,'') ilike '%task-proofs%')
  ) then
    raise exception 'A6.2 anonymous task-proof Storage policy must not exist';
  end if;

  if exists (select 1 from storage.buckets where id='deposit-proofs') then
    raise exception 'A6.2 finance-related deposit-proofs bucket must remain absent';
  end if;

  if (select count(*) from auth.users) <> 0
     or (select count(*) from public.profiles) <> 0
     or (select count(*) from public.admin_user_roles) <> 0
     or (select count(*) from public.campaigns) <> 0
     or (select count(*) from public.task_reservations) <> 0
     or (select count(*) from public.task_submissions) <> 0
     or (select count(*) from public.task_issue_reports) <> 0
     or (select count(*) from storage.objects) <> 0 then
    raise exception 'A6.2 prior synthetic regression fixtures were not fully rolled back';
  end if;
end;
$a62_database_security$;

rollback;
