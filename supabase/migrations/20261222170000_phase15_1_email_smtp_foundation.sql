-- Phase 15.1: server-only SMTP foundation and Super Admin-only test-send control.
begin;

insert into public.admin_permissions (code, section, description)
values (
  'email.smtp_manage',
  'email_infrastructure',
  'View SMTP configuration status and send a rate-limited test email to the signed-in verified Admin (Super Admin only).'
)
on conflict (code) do update
set section = excluded.section,
    description = excluded.description;

-- The email infrastructure section is intentionally reserved to the existing Super Admin role.
insert into public.admin_role_permissions (role_id, permission_id)
select r.id, p.id
from public.admin_roles r
cross join public.admin_permissions p
where r.code = 'super_admin'
  and p.code = 'email.smtp_manage'
on conflict (role_id, permission_id) do nothing;

delete from public.admin_role_permissions rp
using public.admin_roles r, public.admin_permissions p
where rp.role_id = r.id
  and rp.permission_id = p.id
  and p.code = 'email.smtp_manage'
  and r.code <> 'super_admin';

create table private.admin_email_smtp_test_limits (
  admin_user_id uuid primary key references auth.users(id) on delete cascade,
  last_attempt_at timestamptz not null
);

alter table private.admin_email_smtp_test_limits enable row level security;
revoke all on table private.admin_email_smtp_test_limits from public, anon, authenticated, service_role;

create or replace function private.claim_admin_smtp_test()
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := private.require_admin_permission('email.smtp_manage');
  v_claimed boolean := false;
begin
  insert into private.admin_email_smtp_test_limits (admin_user_id, last_attempt_at)
  values (v_actor, statement_timestamp())
  on conflict (admin_user_id) do update
    set last_attempt_at = excluded.last_attempt_at
    where private.admin_email_smtp_test_limits.last_attempt_at
      <= excluded.last_attempt_at - interval '5 minutes'
  returning true into v_claimed;

  return coalesce(v_claimed, false);
end;
$function$;

comment on function private.claim_admin_smtp_test() is
  'Atomically claims one SMTP test-send slot per Admin every five minutes. The actor is derived from the verified database session and the dedicated Super Admin permission is checked in the database.';

grant usage on schema private to authenticated;
revoke all on function private.claim_admin_smtp_test() from public, anon, authenticated, service_role;
grant execute on function private.claim_admin_smtp_test() to authenticated;

create or replace function public.admin_claim_smtp_test()
returns boolean
language plpgsql
security invoker
set search_path = ''
as $function$
begin
  return private.claim_admin_smtp_test();
end;
$function$;

revoke all on function public.admin_claim_smtp_test() from public, anon, authenticated, service_role;
grant execute on function public.admin_claim_smtp_test() to authenticated;

comment on function public.admin_claim_smtp_test() is
  'SECURITY INVOKER endpoint for the Super Admin-only, database-enforced five-minute SMTP test-send cooldown.';

commit;
