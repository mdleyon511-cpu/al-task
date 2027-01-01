-- A5.1 Phase07 final invariants after rollback-only synthetic support tests.
do $a5_final$
declare v_count integer;
begin
  if current_database() <> 'al_task_a4_scratch'
     or current_setting('server_version_num')::integer <> 170012 then
    raise exception 'A5: expected the isolated PostgreSQL 17.12 A4 scratch database';
  end if;

  if (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relkind in ('r','p')) <> 30 then
    raise exception 'A5: expected 30 public base tables after Phase07 support integration';
  end if;
  if (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relkind in ('r','p') and c.relrowsecurity) <> 30 then
    raise exception 'A5: every public table must have RLS enabled';
  end if;
  if (select count(*) from pg_policies where schemaname='public') <> 19 then
    raise exception 'A5: expected the A4 policies plus four Phase07 support policies';
  end if;
  if (select count(*) from pg_policies
      where schemaname='storage' and tablename='objects'
        and policyname in ('a34_network_evidence_read','a34_task_proofs_read','a34_support_attachments_read',
                           'al_support_read_own','al_support_read_admin')
        and cmd='SELECT' and roles=array['authenticated']::name[]) <> 5 then
    raise exception 'A5: expected five private Storage SELECT policies after Phase07';
  end if;

  if exists (
    select 1 from unnest(array[
      'wallets','wallet_transactions','payment_methods','exchange_rate_quotes',
      'deposit_requests','withdrawal_requests'
    ]) as t(name)
    where to_regclass('public.' || t.name) is not null
  ) then
    raise exception 'A5: finance tables must remain absent';
  end if;
  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','private')
      and p.proname=any(array[
        'apply_wallet_transaction','launch_campaign','create_deposit_request',
        'admin_review_deposit','request_withdrawal','admin_complete_withdrawal',
        'admin_reject_withdrawal','admin_adjust_wallet','admin_review_pro_campaign_request'
      ])
  ) then
    raise exception 'A5: a finance/campaign-charge RPC was unexpectedly imported';
  end if;

  select count(*) into v_count
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname in ('public','private') and p.prokind='f'
    and p.proname like 'admin\_%' escape '\'
    and (has_function_privilege('anon',p.oid,'EXECUTE')
      or has_function_privilege('authenticated',p.oid,'EXECUTE')
      or has_function_privilege('service_role',p.oid,'EXECUTE'));
  if v_count <> 0 then
    raise exception 'A5: % Admin RPCs are API-executable',v_count;
  end if;

  select count(*) into v_count
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='private' and has_function_privilege('authenticated',p.oid,'EXECUTE');
  if v_count <> 3 then
    raise exception 'A5: authenticated can execute % private functions; expected exactly 3',v_count;
  end if;

  if has_function_privilege('authenticated','public.admin_support_assign(uuid,uuid)','EXECUTE')
     or has_function_privilege('authenticated','public.admin_support_list(text,text,text,text,text,text,integer,integer)','EXECUTE')
     or not has_function_privilege('authenticated','public.support_create_ticket(uuid,text,public.app_role,text,text,text,jsonb)','EXECUTE')
     or not has_function_privilege('authenticated','public.support_reply(uuid,text,text,jsonb)','EXECUTE') then
    raise exception 'A5: owner/Admin Support function EXECUTE matrix is incorrect';
  end if;

  if (select count(*) from public.admin_roles) <> 4
     or (select count(*) from public.admin_permissions) <> 49
     or (select count(*) from public.admin_role_permissions) <> 89 then
    raise exception 'A5: expected 4 roles, 49 permissions and 89 role-permission links';
  end if;

  if (select count(*) from public.support_tickets) <> 0
     or (select count(*) from public.support_messages) <> 0
     or (select count(*) from public.support_internal_notes) <> 0
     or (select count(*) from public.support_attachments) <> 0
     or (select count(*) from public.support_ticket_events) <> 0
     or (select count(*) from public.notifications) <> 0
     or (select count(*) from public.admin_activity_logs) <> 0
     or (select count(*) from auth.users) <> 0
     or (select count(*) from public.profiles) <> 0
     or (select count(*) from public.admin_user_roles) <> 0
     or (select count(*) from storage.objects) <> 0 then
    raise exception 'A5: a synthetic Auth/profile/Admin/Support/notification/audit/Storage fixture persisted';
  end if;

  if (select count(*) from public.achievement_definitions) <> 0 then
    raise exception 'A5: achievement reference/seed rows should be omitted from this scratch run';
  end if;
  if (select count(*) from storage.buckets
      where id='support-attachments' and public=false and file_size_limit=5242880) <> 1 then
    raise exception 'A5: support-attachments bucket is missing or not private';
  end if;
end;
$a5_final$;
