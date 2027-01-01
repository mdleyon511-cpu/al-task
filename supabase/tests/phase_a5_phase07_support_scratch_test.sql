-- A5.1 Phase07 Support scratch integration.
-- Synthetic Auth/profile/Admin records only; transaction always rolls back.
begin;

do $preflight$
begin
  if exists (
    select 1 from auth.users
    where id in (
      'a5010000-0000-4000-8000-000000000001',
      'a5010000-0000-4000-8000-000000000002',
      'a5010000-0000-4000-8000-000000000003',
      'a5010000-0000-4000-8000-000000000004'
    )
  ) then
    raise exception 'A5 fixture UUID collision in auth.users';
  end if;
  if not exists (select 1 from public.admin_roles where code='support_admin')
     or not exists (select 1 from public.admin_permissions where code='support.assign')
     or not exists (select 1 from public.admin_role_permissions arp
       join public.admin_roles r on r.id=arp.role_id
       join public.admin_permissions p on p.id=arp.permission_id
       where r.code='support_admin' and p.code='support.assign') then
    raise exception 'A5 requires the Phase07 Support Admin permission catalogue';
  end if;
  if not has_function_privilege('authenticated',
       'public.support_create_ticket(uuid,text,public.app_role,text,text,text,jsonb)','EXECUTE') then
    raise exception 'A5 owner Support RPC grant is missing';
  end if;
  if has_function_privilege('authenticated','public.admin_support_assign(uuid,uuid)','EXECUTE') then
    raise exception 'A5 Admin Support RPC must remain closed to API execution';
  end if;
end;
$preflight$;

set local session_replication_role = replica;

insert into auth.users (id,aud,role,email,created_at,updated_at,is_sso_user,is_anonymous) values
  ('a5010000-0000-4000-8000-000000000001','authenticated','authenticated','a5-owner@example.invalid',now(),now(),false,false),
  ('a5010000-0000-4000-8000-000000000002','authenticated','authenticated','a5-stranger@example.invalid',now(),now(),false,false),
  ('a5010000-0000-4000-8000-000000000003','authenticated','authenticated','a5-active-support@example.invalid',now(),now(),false,false),
  ('a5010000-0000-4000-8000-000000000004','authenticated','authenticated','a5-suspended-support@example.invalid',now(),now(),false,false);

insert into public.profiles(id,username,account_status) values
  ('a5010000-0000-4000-8000-000000000001','a5_owner','active'),
  ('a5010000-0000-4000-8000-000000000002','a5_stranger','active'),
  ('a5010000-0000-4000-8000-000000000003','a5_active_support','active'),
  ('a5010000-0000-4000-8000-000000000004','a5_suspended_support','suspended');

insert into public.user_roles(user_id,role) values
  ('a5010000-0000-4000-8000-000000000001','worker');

insert into public.admin_user_roles(user_id,role_id,assigned_by)
select 'a5010000-0000-4000-8000-000000000003',id,null
from public.admin_roles where code='support_admin';

insert into public.admin_user_roles(user_id,role_id,assigned_by)
select 'a5010000-0000-4000-8000-000000000004',id,null
from public.admin_roles where code='support_admin';

set local session_replication_role = origin;

-- The owner creates a ticket and replies through the authenticated owner RPC surface.
set local role authenticated;
select set_config('request.jwt.claim.sub','a5010000-0000-4000-8000-000000000001',true);

select public.support_create_ticket(
  'a5020000-0000-4000-8000-000000000001',
  'a5-owner-create-key-001',
  'worker'::public.app_role,
  'technical',
  'A5 synthetic support ticket',
  'This is a disposable synthetic support description for the Phase07 scratch test.',
  null
);

do $owner_flow$
declare
  v_ticket jsonb;
  v_list jsonb;
begin
  v_ticket := public.support_my_ticket('a5020000-0000-4000-8000-000000000001');
  if v_ticket #>> '{ticket,id}' <> 'a5020000-0000-4000-8000-000000000001'
     or v_ticket #>> '{ticket,subject}' <> 'A5 synthetic support ticket' then
    raise exception 'A5 owner cannot read the owner support ticket';
  end if;

  v_list := public.support_my_tickets('all',null,null,null,10,0);
  if (v_list->>'total')::integer <> 1 then
    raise exception 'A5 owner support list did not return exactly one own ticket';
  end if;
end;
$owner_flow$;

select public.support_reply(
  'a5020000-0000-4000-8000-000000000001',
  'a5-owner-reply-key-001',
  'A5 synthetic owner reply'
);

-- A different account cannot read the owner's ticket through the RPC.
select set_config('request.jwt.claim.sub','a5010000-0000-4000-8000-000000000002',true);
do $stranger_isolation$
declare v_denied boolean := false;
begin
  begin
    perform public.support_my_ticket('a5020000-0000-4000-8000-000000000001');
  exception when no_data_found then
    v_denied := true;
  end;
  if not v_denied then raise exception 'A5 stranger read another users support ticket'; end if;
end;
$stranger_isolation$;
reset role;

-- Admin server-side execution context: active Support Admin can inspect and assign.
select set_config('request.jwt.claim.sub','a5010000-0000-4000-8000-000000000003',true);
do $active_admin$
declare
  v_ticket jsonb;
  v_assignees jsonb;
  v_denied boolean := false;
begin
  if not private.support_user_can('a5010000-0000-4000-8000-000000000003','support.view')
     or private.support_user_can('a5010000-0000-4000-8000-000000000004','support.view') then
    raise exception 'A5 support_user_can did not enforce active-account membership';
  end if;

  v_ticket := public.admin_support_ticket('a5020000-0000-4000-8000-000000000001');
  if v_ticket #>> '{ticket,id}' <> 'a5020000-0000-4000-8000-000000000001' then
    raise exception 'A5 active Support Admin cannot inspect ticket detail';
  end if;

  perform public.admin_support_assign(
    'a5020000-0000-4000-8000-000000000001',
    'a5010000-0000-4000-8000-000000000003'
  );

  begin
    perform public.admin_support_assign(
      'a5020000-0000-4000-8000-000000000001',
      'a5010000-0000-4000-8000-000000000004'
    );
  exception when check_violation then
    v_denied := true;
  end;
  if not v_denied then raise exception 'A5 suspended Support Admin was accepted as assignee'; end if;

  v_assignees := public.admin_support_assignees();
  if not (v_assignees @> '[{"id":"a5010000-0000-4000-8000-000000000003"}]'::jsonb)
     or v_assignees @> '[{"id":"a5010000-0000-4000-8000-000000000004"}]'::jsonb then
    raise exception 'A5 assignable Admin list contains the wrong accounts';
  end if;
end;
$active_admin$;

-- A suspended Support Admin cannot invoke the permission-gated Admin RPC internally.
select set_config('request.jwt.claim.sub','a5010000-0000-4000-8000-000000000004',true);
do $suspended_admin$
declare v_denied boolean := false;
begin
  begin
    perform public.admin_support_list('all',null,null,null,null,null,10,0);
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then raise exception 'A5 suspended Support Admin passed the support.view gate'; end if;
end;
$suspended_admin$;

-- API ACL matrix: user Support RPCs only; Admin Support RPCs and private helpers are closed.
do $acl_matrix$
begin
  if not has_function_privilege('authenticated',
       'public.support_create_ticket(uuid,text,public.app_role,text,text,text,jsonb)','EXECUTE')
     or not has_function_privilege('authenticated',
       'public.support_reply(uuid,text,text,jsonb)','EXECUTE')
     or has_function_privilege('authenticated','public.admin_support_list(text,text,text,text,text,text,integer,integer)','EXECUTE')
     or has_function_privilege('authenticated','public.admin_support_assign(uuid,uuid)','EXECUTE')
     or has_function_privilege('authenticated','private.support_user_can(uuid,text)','EXECUTE') then
    raise exception 'A5 Support RPC EXECUTE boundary is incorrect';
  end if;
  if has_table_privilege('anon','public.support_tickets','SELECT')
     or has_table_privilege('authenticated','public.support_tickets','SELECT')
     or has_table_privilege('service_role','public.support_tickets','SELECT')
     or has_table_privilege('authenticated','public.support_messages','INSERT') then
    raise exception 'A5 direct support table grants were restored';
  end if;
end;
$acl_matrix$;

-- Admin reply should append the internal notification for the ticket owner.
select set_config('request.jwt.claim.sub','a5010000-0000-4000-8000-000000000003',true);
select public.admin_support_reply(
  'a5020000-0000-4000-8000-000000000001',
  'a5-admin-reply-key-001',
  'A5 synthetic support response',
  null
);

do $notification_check$
begin
  if (select count(*) from public.notifications
      where user_id='a5010000-0000-4000-8000-000000000001'
        and notification_type='support_reply') <> 1 then
    raise exception 'A5 Admin reply did not create exactly one owner notification';
  end if;
  if (select count(*) from public.admin_activity_logs
      where admin_user_id='a5010000-0000-4000-8000-000000000003') < 1 then
    raise exception 'A5 Admin support action was not written to the audit log';
  end if;
end;
$notification_check$;

rollback;
