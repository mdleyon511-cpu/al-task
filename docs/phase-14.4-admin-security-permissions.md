# Phase 14.4 — Admin Security & Permission Governance

## Scope

This phase hardens the existing Phase 02 admin role model. It does not introduce a default Admin or Super Admin account and does not replace the current permission catalogue.

## Governance rules

- Admin role assignment requires an active target account and an internal reason (8–500 characters).
- An Admin cannot assign a role to their own account.
- Only an existing, authorized Super Admin can assign or revoke the `super_admin` role.
- The final Super Admin membership cannot be removed. A role-row lock serializes Super Admin assignment and revocation so concurrent requests cannot remove the last member.
- Only a current Super Admin can create/delete custom roles or change role permission maps. The dedicated `admin_security.roles_manage` capability is assigned only to the existing Super Admin role; `admin_security.manage` remains for normal Admin membership operations.
- Custom roles start with no permissions and no assigned users.
- The `super_admin` permission set is immutable. The dedicated `admin_security.roles_manage` capability is reserved to the existing Super Admin role and cannot be granted to custom roles.
- An administrator cannot change the permission map for a role already assigned to that administrator.
- Role membership, custom role and permission-map changes require an internal reason and are written to the append-only admin activity log.
- Authenticated direct INSERT/UPDATE/DELETE privileges are removed from `admin_user_roles`, `admin_roles` and `admin_role_permissions`; all four security catalogues retain read-only access subject to RLS.
- Privileged implementations live in the non-exposed `private` schema as SECURITY DEFINER functions with an empty search path. The public PostgREST endpoints are SECURITY INVOKER wrappers, explicitly granted only to authenticated users. The private functions independently re-check the signed-in identity and authorization.

## Admin UI

The Admin Security section now contains:
- Admin membership
- Roles and permission controls
- Current role-permission assignments
- The read-only permission catalogue
- Append-only admin activity

Role assignment/revocation and custom-role/permission actions call database RPCs. UI permissions are only a visibility layer; the database re-checks each sensitive operation.

## Database migration

- Migration: `supabase/migrations/20261221155500_phase14_4_admin_security_governance.sql`
- Follow-up: `supabase/migrations/20261221161500_phase14_4_reserved_roles_manage_permission.sql` (makes the Super Admin role-management capability non-grantable to custom roles)
- Rollback: `supabase/rollback/20261221155500_phase14_4_admin_security_governance_rollback.sql`
- Database contract: `supabase/tests/database/35_phase14_4_admin_security_governance.test.sql`
- Read-only precheck: `supabase/prechecks/phase14_4_admin_security_precheck.sql`

The rollback restores the pre-14.4 role write policies and original role RPC signatures. It intentionally retains audit records already written by this phase. It does not create or remove any role membership.

## Live verification checklist

1. Confirm the migration ledger has one Phase 14.4 entry.
2. Confirm authenticated direct writes to `admin_user_roles`, `admin_role_permissions`, and `admin_roles` are denied.
3. As a non-Super Admin with `admin_security.manage`, confirm self-assignment and Super Admin assignment are denied.
4. As a current Super Admin, confirm custom role creation and reason-bearing permission grants/removals.
5. Confirm a role already held by the actor cannot have its permission map changed.
6. Confirm Super Admin's own permission set cannot be changed.
7. Confirm the last Super Admin cannot be revoked, including under concurrent role management requests.
8. Confirm each membership/role/permission event records actor, before/after values and the change reason.
