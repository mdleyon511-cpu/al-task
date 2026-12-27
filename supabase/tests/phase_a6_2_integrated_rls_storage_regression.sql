-- A6.2 integrated RLS, Admin authorization, RPC ACL and Storage catalog regression.
-- Runs only after the A4 -> A5.1 -> A5.2 -> A5.3 -> A5.4 scratch replay chain.
-- Read-only catalog checks; no user rows, policy changes, migration writes or network I/O.

begin;

do $a62_catalog$
declare
  v_tables integer;
  v_rls_tables integer;
  v_public_policies integer;
  v_anon_policies integer;
  v_admin_roles integer;
  v_admin_permissions integer;
  v_admin_role_links integer;
  v_admin_assignments integer;
  v_admin_api_functions integer;
  v_buckets integer;
  v_storage_read_policies integer;
  v_public_definers_without_search_path integer;
begin
  if current_database() <> 'al_task_a4_scratch'
     or current_setting('server_version_num')::integer <> 170012 then
    raise exception 'A6.2 requires the isolated PostgreSQL 17.12 al_task_a4_scratch database';
  end if;

  select count(*) into v_tables
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r','p');

  select count(*) into v_rls_tables
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r','p') and c.relrowsecurity;

  select count(*) into v_public_policies
  from pg_policies where schemaname = 'public';

  select count(*) into v_anon_policies
  from pg_policies
  where 'anon' = any(roles);

  if v_tables <> 39 or v_rls_tables <> 39 or v_public_policies <> 36 then
    raise exception 'A6.2 public RLS inventory mismatch: tables %, RLS tables %, policies % (expected 39/39/36)',
      v_tables, v_rls_tables, v_public_policies;
  end if;

  if v_anon_policies <> 0 then
    raise exception 'A6.2 found % public schema policies granted to anon', v_anon_policies;
  end if;

  if exists (
    select 1
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind in ('r','p')
      and not c.relrowsecurity
  ) then
    raise exception 'A6.2 found a public table/partition without RLS';
  end if;

  if to_regprocedure('public.rls_auto_enable()') is null
     or not exists (
       select 1
       from pg_event_trigger e
       join pg_proc p on p.oid = e.evtfoid
       join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public'
         and p.proname = 'rls_auto_enable'
         and e.evtenabled = 'O'
     ) then
    raise exception 'A6.2 public.rls_auto_enable() event trigger is missing or disabled';
  end if;

  if has_function_privilege('anon','public.rls_auto_enable()','EXECUTE')
     or has_function_privilege('authenticated','public.rls_auto_enable()','EXECUTE') then
    raise exception 'A6.2 RLS auto-enable event-trigger function is directly API executable';
  end if;

  select count(*) into v_admin_roles from public.admin_roles;
  select count(*) into v_admin_permissions from public.admin_permissions;
  select count(*) into v_admin_role_links from public.admin_role_permissions;
  select count(*) into v_admin_assignments from public.admin_user_roles;

  if v_admin_roles <> 4 or v_admin_permissions < 43 or v_admin_role_links < 77 then
    raise exception 'A6.2 Admin reference catalogue mismatch: roles %, permissions %, links % (expected at least 4/43/77)',
      v_admin_roles, v_admin_permissions, v_admin_role_links;
  end if;

  if v_admin_assignments <> 0 then
    raise exception 'A6.2 unexpected Admin role assignment exists in the clean scratch baseline';
  end if;

  select count(*) into v_admin_api_functions
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public','private')
    and p.prokind = 'f'
    and p.proname like 'admin\_%' escape '\'
    and (
      has_function_privilege('anon',p.oid,'EXECUTE')
      or has_function_privilege('service_role',p.oid,'EXECUTE')
    );

  if v_admin_api_functions <> 0 then
    raise exception 'A6.2 found % Admin functions executable by anon or service_role',
      v_admin_api_functions;
  end if;

  if not has_function_privilege('authenticated','public.reserve_task(uuid)','EXECUTE')
     or not has_function_privilege('authenticated','public.submit_task(uuid,text,text)','EXECUTE')
     or not has_function_privilege('authenticated','public.report_task_issue(uuid,public.task_issue_category,text)','EXECUTE') then
    raise exception 'A6.2 authenticated Worker RPC grants are missing';
  end if;

  if has_function_privilege('anon','public.reserve_task(uuid)','EXECUTE')
     or has_function_privilege('service_role','public.reserve_task(uuid)','EXECUTE')
     or has_function_privilege('anon','public.submit_task(uuid,text,text)','EXECUTE')
     or has_function_privilege('service_role','public.submit_task(uuid,text,text)','EXECUTE')
     or has_function_privilege('anon','public.report_task_issue(uuid,public.task_issue_category,text)','EXECUTE')
     or has_function_privilege('service_role','public.report_task_issue(uuid,public.task_issue_category,text)','EXECUTE')
     or exists (
       select 1
       from pg_proc p
       join pg_namespace n on n.oid=p.pronamespace
       where n.nspname='private'
         and p.proname='close_campaign'
         and (
           has_function_privilege('anon',p.oid,'EXECUTE')
           or has_function_privilege('authenticated',p.oid,'EXECUTE')
           or has_function_privilege('service_role',p.oid,'EXECUTE')
         )
     ) then
    raise exception 'A6.2 Worker or internal task RPC ACL boundary has widened';
  end if;

  if has_column_privilege('authenticated','public.profiles','id','UPDATE')
     or has_column_privilege('authenticated','public.profiles','account_status','UPDATE')
     or has_table_privilege('anon','public.profiles','SELECT') then
    raise exception 'A6.2 authenticated profile identity/status mutation or anonymous read privilege is present';
  end if;

  if to_regclass('public.wallets') is not null
     or to_regclass('public.wallet_transactions') is not null
     or to_regclass('public.payment_methods') is not null
     or to_regclass('public.exchange_rate_quotes') is not null
     or to_regclass('public.deposit_requests') is not null
     or to_regclass('public.withdrawal_requests') is not null
     or exists (
       select 1 from pg_proc p
       join pg_namespace n on n.oid=p.pronamespace
       where n.nspname='private' and p.proname='apply_wallet_transaction'
     )
     or to_regclass('storage.buckets') is null
     or to_regclass('storage.objects') is null then
    raise exception 'A6.2 finance-bearing schema/RPC exclusion or Storage catalog precondition failed';
  end if;

  if not (select relrowsecurity from pg_class where oid='storage.objects'::regclass) then
    raise exception 'A6.2 storage.objects RLS is disabled';
  end if;

  select count(*) into v_buckets
  from storage.buckets
  where id = any(array['network-evidence','task-proofs','support-attachments'])
    and public is false
    and file_size_limit = 5242880;

  if v_buckets <> 3
     or exists (select 1 from storage.buckets where id='deposit-proofs') then
    raise exception 'A6.2 expected only the three private non-financial evidence buckets';
  end if;

  select count(*) into v_storage_read_policies
  from pg_policies
  where schemaname='storage'
    and tablename='objects'
    and cmd='SELECT'
    and roles=array['authenticated']::name[]
    and policyname=any(array[
      'a34_network_evidence_read',
      'a34_task_proofs_read',
      'a34_support_attachments_read',
      'al_support_read_own',
      'al_support_read_admin'
    ]);

  if v_storage_read_policies <> 5 then
    raise exception 'A6.2 expected five authenticated Storage read policies, found %', v_storage_read_policies;
  end if;

  if exists (
    select 1 from pg_policies
    where schemaname='storage'
      and tablename='objects'
      and policyname=any(array[
        'a34_network_evidence_read',
        'a34_task_proofs_read',
        'a34_support_attachments_read',
        'al_support_read_own',
        'al_support_read_admin'
      ])
      and roles && array['anon']::name[]
  ) then
    raise exception 'A6.2 anonymous Storage read policy exists';
  end if;

  if exists (
    select 1 from pg_policies
    where schemaname='storage'
      and tablename='objects'
      and cmd <> 'SELECT'
      and (
        coalesce(qual,'') ilike any(array['%network-evidence%','%task-proofs%','%support-attachments%'])
        or coalesce(with_check,'') ilike any(array['%network-evidence%','%task-proofs%','%support-attachments%'])
      )
  ) then
    raise exception 'A6.2 private evidence Storage write policy exists';
  end if;

  select count(*) into v_public_definers_without_search_path
  from pg_proc p
  join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public'
    and p.prosecdef
    and (
      p.proconfig is null
      or not exists (
        select 1 from unnest(p.proconfig) setting
        where setting like 'search_path=%'
      )
    );

  if v_public_definers_without_search_path <> 0 then
    raise exception 'A6.2 found % public SECURITY DEFINER functions without pinned search_path',
      v_public_definers_without_search_path;
  end if;
end;
$a62_catalog$;

do $a62_rollback_residue$
begin
  if (select count(*) from auth.users) <> 0
     or (select count(*) from public.profiles) <> 0
     or (select count(*) from public.admin_user_roles) <> 0
     or (select count(*) from public.user_network_accounts) <> 0
     or (select count(*) from public.network_account_events) <> 0
     or (select count(*) from public.support_tickets) <> 0
     or (select count(*) from public.task_reservations) <> 0
     or (select count(*) from public.task_submissions) <> 0
     or (select count(*) from public.task_issue_reports) <> 0
     or (select count(*) from storage.objects) <> 0 then
    raise exception 'A6.2 found synthetic fixture rows remaining after A4/A5 rollback tests';
  end if;
end;
$a62_rollback_residue$;

rollback;
