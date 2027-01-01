-- A.4 final invariants for the non-financial PostgreSQL 17.12 replay.
do $a4_final$
declare
  v_count integer;
begin
  if current_database() <> 'al_task_a4_scratch' then
    raise exception 'A4: unexpected database target';
  end if;
  if current_setting('server_version_num')::integer <> 170012 then
    raise exception 'A4: expected PostgreSQL 17.12, found %',current_setting('server_version');
  end if;

  if (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relkind in ('r','p')) <> 14 then
    raise exception 'A4: expected 14 finance-excluded public tables';
  end if;
  if (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relkind in ('r','p') and c.relrowsecurity) <> 14 then
    raise exception 'A4: every public scratch table must have RLS enabled';
  end if;
  if (select count(*) from pg_policies where schemaname='public') <> 15 then
    raise exception 'A4: expected 15 public non-financial policies after Phase05/A3.7.3';
  end if;
  if (select count(*) from pg_policies
      where schemaname='storage' and tablename='objects'
        and policyname in ('a34_network_evidence_read','a34_task_proofs_read','a34_support_attachments_read')
        and cmd='SELECT' and roles=array['authenticated']::name[]) <> 3 then
    raise exception 'A4: expected exactly 3 private Storage SELECT policies';
  end if;

  if exists (
    select 1 from unnest(array[
      'wallets','wallet_transactions','payment_methods','exchange_rate_quotes',
      'deposit_requests','withdrawal_requests'
    ]) as t(name)
    where to_regclass('public.' || t.name) is not null
  ) then
    raise exception 'A4: finance tables must not be present in the finance-excluded replay';
  end if;
  if exists (
    select 1 from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','private')
      and p.proname = any(array[
        'apply_wallet_transaction','launch_campaign','create_deposit_request',
        'admin_review_deposit','request_withdrawal','admin_complete_withdrawal',
        'admin_reject_withdrawal','admin_adjust_wallet','admin_review_pro_campaign_request'
      ])
  ) then
    raise exception 'A4: a finance/campaign-charge RPC was unexpectedly imported';
  end if;

  select count(*) into v_count
  from pg_proc p
  join pg_namespace n on n.oid=p.pronamespace
  where n.nspname in ('public','private')
    and p.prokind='f'
    and p.proname like 'admin\_%' escape '\'
    and (
      has_function_privilege('anon',p.oid,'EXECUTE')
      or has_function_privilege('authenticated',p.oid,'EXECUTE')
      or has_function_privilege('service_role',p.oid,'EXECUTE')
    );
  if v_count <> 0 then
    raise exception 'A4: % Admin RPCs remain API-executable',v_count;
  end if;

  select count(*) into v_count
  from pg_proc p
  join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='private'
    and has_function_privilege('authenticated',p.oid,'EXECUTE');
  if v_count <> 3 then
    raise exception 'A4: authenticated can execute % private functions, expected exactly 3',v_count;
  end if;

  if not has_function_privilege('service_role','public.service_is_account_active(uuid)','EXECUTE')
     or not has_function_privilege('service_role','public.service_get_verification_request(uuid)','EXECUTE')
     or not has_function_privilege('service_role','public.service_record_verification_attempt(uuid,text,public.verification_attempt_result,text)','EXECUTE')
     or has_function_privilege('authenticated','public.service_is_account_active(uuid)','EXECUTE')
     or has_function_privilege('anon','public.service_get_verification_request(uuid)','EXECUTE')
     or has_function_privilege('authenticated','public.service_record_verification_attempt(uuid,text,public.verification_attempt_result,text)','EXECUTE') then
    raise exception 'A4: service-only verification/profile RPC EXECUTE matrix is incorrect';
  end if;

  if has_table_privilege('service_role','public.profiles','SELECT')
     or has_table_privilege('service_role','public.network_account_verification_requests','SELECT,INSERT,UPDATE,DELETE')
     or has_table_privilege('service_role','public.network_account_verification_attempts','SELECT,INSERT,UPDATE,DELETE')
     or has_table_privilege('service_role','public.network_account_events','SELECT') then
    raise exception 'A4: service_role direct table access was restored';
  end if;

  if (select count(*) from public.admin_roles) <> 4
     or (select count(*) from public.admin_permissions) <> 43
     or (select count(*) from public.admin_role_permissions) <> 77 then
    raise exception 'A4: Admin reference catalogue changed unexpectedly';
  end if;
  if (select count(*) from auth.users) <> 0
     or (select count(*) from public.profiles) <> 0
     or (select count(*) from public.admin_user_roles) <> 0
     or (select count(*) from public.user_network_accounts) <> 0
     or (select count(*) from public.network_account_events) <> 0
     or (select count(*) from storage.objects) <> 0 then
    raise exception 'A4: synthetic fixtures or Storage object metadata persisted';
  end if;
  if (select count(*) from storage.buckets
      where id in ('network-evidence','task-proofs','support-attachments')
        and public=false and file_size_limit=5242880) <> 3 then
    raise exception 'A4: expected three private, metadata-only evidence buckets';
  end if;
  if to_regclass('public.admin_user_roles_assigned_by_idx') is null then
    raise exception 'A4: Admin assigner supporting index is missing';
  end if;
end;
$a4_final$;
