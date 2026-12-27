-- A5.3 final invariants after rollback-only non-financial task RPC regression.
do $a53_final$
declare v_count integer;
begin
  if current_database() <> 'al_task_a4_scratch'
     or current_setting('server_version_num')::integer <> 170012 then
    raise exception 'A5.3 requires the isolated PostgreSQL 17.12 scratch database';
  end if;

  if (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relkind in ('r','p')) <> 39
     or (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relkind in ('r','p') and c.relrowsecurity) <> 39
     or (select count(*) from pg_policies where schemaname='public') <> 36 then
    raise exception 'A5.3 public table/RLS/policy baseline changed unexpectedly';
  end if;

  if (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname in ('public','private') and p.prokind='f'
        and p.proname like 'admin\_%' escape '\'
        and (has_function_privilege('anon',p.oid,'EXECUTE')
          or has_function_privilege('authenticated',p.oid,'EXECUTE')
          or has_function_privilege('service_role',p.oid,'EXECUTE'))) <> 0 then
    raise exception 'A5.3 Admin API EXECUTE boundary is no longer closed';
  end if;

  if not has_function_privilege('authenticated','public.reserve_task(uuid)','EXECUTE')
     or not has_function_privilege('authenticated','public.submit_task(uuid,text,text)','EXECUTE')
     or not has_function_privilege('authenticated','public.report_task_issue(uuid,public.task_issue_category,text)','EXECUTE')
     or has_function_privilege('anon','public.reserve_task(uuid)','EXECUTE')
     or has_function_privilege('service_role','public.submit_task(uuid,text,text)','EXECUTE') then
    raise exception 'A5.3 worker task RPC EXECUTE boundary is incorrect';
  end if;

  select count(*) into v_count
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='private' and has_function_privilege('authenticated',p.oid,'EXECUTE');
  if v_count <> 3 then
    raise exception 'A5.3 authenticated private helper allow-list changed: %',v_count;
  end if;

  if (select count(*) from public.admin_roles) <> 4
     or (select count(*) from public.admin_permissions) <> 49
     or (select count(*) from public.admin_role_permissions) <> 89
     or (select count(*) from public.admin_user_roles) <> 0 then
    raise exception 'A5.3 Admin role/permission catalogue changed unexpectedly';
  end if;

  if (select count(*) from auth.users) <> 0
     or (select count(*) from public.profiles) <> 0
     or (select count(*) from public.user_roles) <> 0
     or (select count(*) from public.campaigns) <> 0
     or (select count(*) from public.pro_campaign_details) <> 0
     or (select count(*) from public.task_reservations) <> 0
     or (select count(*) from public.task_submissions) <> 0
     or (select count(*) from public.task_issue_reports) <> 0
     or (select count(*) from public.campaign_events) <> 0
     or (select count(*) from storage.objects) <> 0 then
    raise exception 'A5.3 synthetic Auth/profile/task/report/event/Storage fixture persisted';
  end if;

  if to_regclass('public.wallets') is not null
     or to_regclass('public.wallet_transactions') is not null
     or to_regprocedure('private.apply_wallet_transaction(uuid,text,numeric,numeric,text,text,uuid,text,uuid)') is not null
     or to_regprocedure('private.finalize_submission(uuid,public.submission_status,boolean,public.review_type,uuid,text,jsonb)') is not null
     or to_regprocedure('public.admin_review_submission(uuid,boolean,text)') is not null then
    raise exception 'A5.3 wallet/reward/Admin review dependency exists';
  end if;
end;
$a53_final$;
