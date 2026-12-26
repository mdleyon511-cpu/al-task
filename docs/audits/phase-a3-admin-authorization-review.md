# Phase A.3.3 — Admin SECURITY DEFINER & Authorization Review

**Date:** 26 December 2026  
**Repository:** mdleyon511-cpu/al-task  
**Staging project:** al-task-staging (hxidwconbmcspqvjxhti)  
**Scope:** Staging only. Production schema/configuration was not changed.  
**Status:** A.3.3 active-account authorization hardening is applied and verified on Staging. Full A.3 and release readiness remain open.

## 1. Finding: suspended Admin accounts retained permission checks

The A.3.3 review tested the existing caller-scoped Admin helpers instead of relying only on a static source inspection.

A rollback-only Staging test created a synthetic account with:
- a profile whose account_status was suspended;
- an existing Moderator Admin-role assignment;
- a valid Authenticated JWT subject matching that synthetic user.

Before the fix, the live helper results were:

| Check | Suspended Moderator before fix |
|---|---:|
| private.is_admin() | true |
| private.has_admin_permission('users.view') | true |
| private.has_any_admin_permission(['verification.view']) | true |

This was a confirmed authorization defect: role membership alone was sufficient, even when the current user's profile was suspended. The pre-fix test transaction was rolled back; no fixture remained.

## 2. Applied remediation

Applied Staging migration:

- Repository file: supabase/migrations/20261226152000_phase_a3_admin_account_status_enforcement.sql
- Staging migration version: 20261226152000
- Staging migration name: phase_a3_admin_account_status_enforcement

The migration changes the common authorization source of truth:

1. private.is_admin() now joins profiles and returns true only when auth.uid() has an Admin assignment AND account_status = 'active'.
2. private.has_admin_permission(text) applies the same active-profile requirement before checking the specific permission or active Super Admin role.
3. private.has_any_admin_permission(text[]) applies the same active-profile requirement.
4. private.is_super_admin() now requires both the Super Admin role and an active profile.
5. private.require_active_user() verifies that the current auth.uid() exists and is active.
6. private.require_admin_permission(text) now uses require_active_user() before evaluating the requested permission.
7. Internal guard helpers remain owner-only. No new EXECUTE grant was added to authenticated, anon, or service_role.

All SECURITY DEFINER Admin predicate helpers retain an empty pinned search_path and fully qualify their table references. The existing three caller-scoped Admin predicate helpers remain the only private functions directly executable by authenticated.

### Future migration source consistency

The repository's not-yet-applied source migration supabase/migrations/20261105120800_business_functions.sql was updated as well:
- private.require_admin_permission() calls private.require_active_user(), so a later application of the original business-function migration will preserve the active-account guard.
- private.is_super_admin() joins profiles and requires account_status = 'active'.

The broad Phase 02 business-function and RLS/grants migrations were not applied to Staging as part of this audit. Their original contents include financial tables, campaign-charge/wallet/deposit/withdrawal RPCs and related grants, which remain out of scope and disabled.

## 3. Admin RPC source review

The source review covered the repository's Admin SECURITY DEFINER functions and later Admin governance wrappers across the base business-function migration, Phase 06, Phase 09, Phase 13, Phase 14, and Phase 19.2.

The key authorization patterns verified in the reviewed source are:

- Admin mutation RPCs use the central require_admin_permission() guard or an equivalent exact has_admin_permission()/has_any_admin_permission() check.
- Actor identity is derived from auth.uid() inside the trusted function/helper; the browser does not supply the Admin actor identity.
- The functions inspected pin search_path to the empty string and use schema-qualified objects.

- The Phase 13 platform-analytics aggregate helper was a second custom authorization path: it checked membership/permission tables directly rather than using the shared helper. The PR branch now updates supabase/migrations/20261221105853_phase13_admin_analytics.sql so the helper calls private.require_active_user() and private.has_admin_permission('analytics.view'). It remains SECURITY DEFINER with an empty search_path, and its existing execute grant is still protected by the in-function check.

- Role assignment in the Phase 14.4 governance source checks the actor's admin_security.manage permission, rejects self-assignment, requires the target profile to be active, and restricts Super Admin assignment to an active Super Admin.
- Role permission changes and custom role creation/deletion in the Phase 14.4 source require the Super Admin check, reject changes to the Super Admin role's permission set, and require a change reason.
- Super Admin revocation protects the final Super Admin and prevents self-revocation.
- Verification, deposit, withdrawal and submission review functions in the source require the corresponding review permission and contain own-record review safeguards where relevant.
- Private helper functions, including require_admin_permission() and is_super_admin(), are kept owner-only. Public SECURITY INVOKER wrappers do not acquire any additional authority from this change.

This is a repository-source review plus a focused Staging test of the shared authorization helpers. It is not a claim that the full un-applied business-function migration set has been deployed or that every Admin RPC has been end-to-end executed on Staging.

## 4. Regression tests

Added:

- supabase/tests/phase_a3_admin_authorization_test.sql

The regression transaction creates:
- an active Moderator;
- a suspended Moderator;
- an active Super Admin.

It verifies:
- an active Moderator retains the exact Moderator permissions;
- a suspended Moderator cannot pass is_admin(), has_admin_permission(), or has_any_admin_permission();
- a suspended Moderator cannot read the Admin catalogue or other users' profile/role rows through the A.3.2 RLS policies;
- require_admin_permission() succeeds for the active Moderator and raises insufficient_privilege for the suspended Moderator;
- the active Super Admin still passes the Super Admin helper and admin_security.manage predicate;
- the three caller-scoped helper EXECUTE grants remain present, while require_active_user(), require_admin_permission() and is_super_admin() remain non-executable directly by API roles.

The Auth user-created trigger is disabled only inside the test transaction so no wallet fixture is created. Normal trigger mode is restored before assertions. The test ends with ROLLBACK.

After applying A.3.3, both SQL test files passed on Staging:
- phase_a3_admin_authorization_test.sql
- phase_a3_nonfinancial_rls_test.sql

The final post-test Staging audit confirms:
- authenticated private-function EXECUTE count: 3;
- authenticated EXECUTE on is_admin/has_admin_permission/has_any_admin_permission: yes;
- authenticated EXECUTE on require_admin_permission/is_super_admin: no;
- Auth users: 0;
- profiles: 0;
- Admin user-role assignments: 0.

## 5. Migration-history and final Staging state

The migration tool initially generated a different timestamp. The stored SQL was compared byte-for-byte with the matching GitHub migration file (both 8,425 characters and exact match). A guarded transaction then changed only the migration-history version metadata from the tool-generated version to 20261226152000. The migration name and stored SQL statement were preserved.

| Check | Final result |
|---|---:|
| Public tables | 19 |
| RLS-enabled public tables | 19 |
| Non-financial policies | 14 |
| Policies on the six finance tables | 0 |
| Auth users / profiles | 0 / 0 |
| Persistent Admin assignments | 0 |
| Wallets / wallet transactions | 0 / 0 |
| Payment-method configuration rows | 3, unchanged |
| Deposit / withdrawal requests | 0 / 0 |
| Authenticated private helper EXECUTE grants | 3 |

Supabase Advisors:
- Security: six RLS-enabled/no-policy informational findings remain for the six deliberately closed financial tables. No Admin helper or rls_auto_enable EXECUTE warning was observed.
- Performance: one existing unindexed FK (admin_user_roles.assigned_by_fkey) and 38 unused-index informational notices remain. No index was removed.
- Health: no findings.

## 6. Deliberate exclusions and remaining A.3 work

- No Admin or Super Admin account was assigned or created.
- No financial RPC, wallet/payment/deposit/withdrawal/campaign-charge path was enabled or invoked.
- No money movement, cryptocurrency operation, payout, seed data, Storage object, SMTP, cron, background job, or Production change was performed.
- The full business-function migration 20261105120800 and broad Phase 02 RLS/grants migration 20261105120900 remain unapplied on this partial Staging database. Do not apply those all-in-one files unchanged: they contain financial access and RPCs.
- A separate disposable PostgreSQL 17.12 scratch replay and independent human review remain open.
- Application-level integration of the full Admin RPC surface, storage/screenshot ownership policies, A.1/A.2 owner-controlled environment and reviewer gates remain open.

Evidence:
- A.3 database security review: docs/audits/phase-a3-database-security-review.md
- A.3.2 non-financial policy matrix: docs/audits/phase-a3-nonfinancial-rls-policy-matrix.md

**A.3.3 status:** active-account Admin authorization fix applied and both Staging SQL regression suites pass. **Full A.3:** still in progress. **Production/public launch:** NO-GO.
