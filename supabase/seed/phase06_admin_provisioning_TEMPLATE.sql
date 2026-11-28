-- =============================================================================
-- AL Task - Phase 06 - OWNER-CONTROLLED Admin provisioning TEMPLATE. NOT run by any migration. NOT automatic.
-- There is no default Super Admin and nobody becomes Admin by signing up first. YOU decide who is the first Admin:
--   1. The person signs up on AL Task normally and verifies their e-mail (so a profile exists).
--   2. Copy their user id (Supabase Dashboard -> Authentication -> Users).
--   3. Replace the placeholder below with it and run this in the Supabase SQL editor (runs as the database owner).
--   4. Every later Admin is assigned from /admin -> Admin Security by an Admin who holds admin_security.manage.
-- The script FAILS (nothing is written) while the placeholder is still there, or when the user has no profile, or the role does not exist.
-- Allowed role codes: super_admin, finance_admin, moderator, support_admin.
-- =============================================================================
do $$
declare
  v_user  uuid := '00000000-0000-0000-0000-000000000000'::uuid;   -- <<< REPLACE with the real user id
  v_role  text := 'super_admin';                                  -- <<< choose the role
  v_role_id uuid;
begin
  if v_user = '00000000-0000-0000-0000-000000000000'::uuid then
    raise exception 'Replace the placeholder user id before running this script.';
  end if;
  if not exists (select 1 from public.profiles where id = v_user) then
    raise exception 'No profile for this user id. The person must sign up and complete onboarding first.';
  end if;
  select id into v_role_id from public.admin_roles where code = v_role;
  if v_role_id is null then
    raise exception 'Unknown admin role code: %', v_role;
  end if;
  insert into public.admin_user_roles (user_id, role_id, assigned_by) values (v_user, v_role_id, null) on conflict do nothing;
  raise notice 'Admin role % granted to %.', v_role, v_user;
end;
$$;
