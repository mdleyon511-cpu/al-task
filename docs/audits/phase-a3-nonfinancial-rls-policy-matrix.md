# Phase A.3.2 — Non-Financial RLS & Grant Matrix

**Date:** 26 December 2026  
**Repository:** \`mdleyon511-cpu/al-task\`  
**Staging project:** \`al-task-staging\` (\`hxidwconbmcspqvjxhti\`)  
**Scope:** Staging only. No Production schema or environment was changed.  
**Applied migrations:**  
- \`20261226150051\` — \`phase_a3_nonfinancial_rls_policies\` (repository file: \`20261226150000_phase_a3_nonfinancial_rls_policies.sql\`)
- \`20261226150215\` — \`phase_a3_policy_consolidation\` (repository file: \`20261226150500_phase_a3_policy_consolidation.sql\`)

## 1. Access model

A.3.2 opens only explicitly listed non-financial reads to \`authenticated\`. \`anon\` and \`service_role\` receive no direct privileges on these selected tables. Direct mutation remains closed except an authenticated user may update the allow-listed profile columns on their own row.

| Table | Authenticated read access | Direct write access | Sensitive columns withheld |
|---|---|---|---|
| \`profiles\` | Own row; Admin with \`users.view\` or \`advertisers.view\` can read all | Own row only; update \`username,country,country_code,city,gender,postcode,primary_device,hobby,date_of_birth,occupation,preferred_language,avatar_url\` | \`id,account_status,created_at,updated_at\` cannot be updated |
| \`user_roles\` | Own rows; Admin with \`users.view\` or \`advertisers.view\` | None | Role rows cannot be assigned or edited directly |
| \`admin_roles\` | Only an assigned Admin (\`private.is_admin()\`) | None | Role creation/edit/delete is not available directly |
| \`admin_permissions\` | Only an assigned Admin | None | Permission catalogue is read-only |
| \`admin_role_permissions\` | Only an assigned Admin | None | Permission-link writes remain closed |
| \`admin_user_roles\` | Own membership; Admin with \`admin_security.view\` | None | Assignment/revocation remains RPC-only and RPC grants are not enabled by A.3.2 |
| \`networks\` | Enabled rows; Admin with \`networks.view\` or \`networks.manage\` can also see disabled rows | None | Catalogue management remains closed |
| \`services\` | Enabled services under an enabled network; Admin with \`services.view\` or \`services.manage\` can see all rows | None | \`advertiser_price_per_1000,worker_reward_per_1000,platform_commission_per_1000\` are not selectable |
| \`service_instruction_templates\` | Active templates whose service is visible; Admin with \`services.view\` or \`services.manage\` can also view inactive rows | None | \`created_by\` is not selectable; revisions remain write-closed |
| \`user_network_accounts\` | Own rows; Admin with \`verification.view\` can review all | None | Linking/unlinking direct writes are closed |
| \`network_account_verification_requests\` | Own rows; Admin with \`verification.view\` can review all | None | \`code_hash\` is not selectable |
| \`network_account_verification_attempts\` | Own rows; Admin with \`verification.view\` can review all | None | Append-only; no direct writes |
| \`network_account_evidence\` | Own rows; Admin with \`verification.view\` can review all | None | Append-only; no direct writes |

The owner/Admin read predicates are consolidated into a single SELECT policy on each paired table to avoid multiple permissive-policy overhead. There are 14 policies total across these 13 tables: 13 SELECT policies and one profile UPDATE policy.

## 2. Explicitly excluded financial surface

These six tables remain RLS-enabled, have no policies, and have no direct table or column privileges for \`anon\`, \`authenticated\`, or \`service_role\`:

- \`wallets\`
- \`wallet_transactions\`
- \`payment_methods\`
- \`exchange_rate_quotes\`
- \`deposit_requests\`
- \`withdrawal_requests\`

No financial RPC EXECUTE grant was added. A.3.2 does not test or enable any wallet, deposit, withdrawal, payout, payment, crypto, or campaign-charge action. The existing three \`payment_methods\` configuration rows were not read, updated, or deleted by this work.

The original all-in-one Phase 02 RLS/grants migration is deliberately not applied unchanged because it contains financial table policies, write grants, and financial RPC access.

## 3. Sensitive-column rules

The following client-readable columns are explicitly omitted from column-level grants:

- \`services\`: all three price/reward/commission values.
- \`service_instruction_templates\`: \`created_by\`.
- \`network_account_verification_requests\`: \`code_hash\`.
- \`profiles\`: \`account_status\`, \`id\`, and timestamps are not writable. Only the listed ordinary profile fields have UPDATE permission.

The Auth caller identity is derived through \`auth.uid()\`. A.3.2 adds no new SECURITY DEFINER helper, no new RPC, no EXECUTE grant, and no role assignment.

## 4. Staging verification

The SQL migration and regression file were first executed together inside a rollback-only transaction. After successful dry-run, both migration files were applied to Staging and the regression file was run again as a separate transaction.

The synthetic test uses three temporary identities: an ordinary owner, a different user, and a Moderator with only its existing role permissions. It asserts:

- owner can read their own profile, user role, network account and verification records;
- a different user cannot read another user's profile, role, account, request, attempt or evidence;
- an ordinary user cannot read the Admin catalogue;
- an Admin with \`users.view\` and \`verification.view\` can read only the corresponding Admin-scoped records;
- Moderator does not gain unrelated \`services.manage\`, \`networks.manage\`, or \`admin_security.view\` permissions;
- only allow-listed profile fields can be updated;
- service price/reward/commission columns, template \`created_by\`, and verification \`code_hash\` cannot be selected;
- \`anon\` cannot read profile rows;
- wallet and payment tables remain inaccessible;
- no wallet row is created by the synthetic Auth fixture.

The test suppresses the Auth user-created trigger only inside the test transaction, inserts consistent synthetic fixture rows, restores normal trigger mode before assertions, and ends with \`ROLLBACK\`. Post-test Staging counts confirmed that no synthetic Auth user, profile, Admin assignment, test catalogue row, or wallet row was retained.

### Final observed Staging counts

| Check | Result |
|---|---:|
| Public tables | 19 |
| Tables with RLS enabled | 19 |
| Non-financial RLS policies | 14 |
| Policies on the six finance tables | 0 |
| Auth users | 0 |
| Profiles | 0 |
| Admin assignments | 0 |
| Wallets | 0 |
| Wallet transactions | 0 |
| Payment-method configuration rows (unchanged) | 3 |
| Deposit requests | 0 |
| Withdrawal requests | 0 |

### Supabase Advisors

- **Security:** six RLS-enabled/no-policy informational findings remain, one per intentionally closed financial table. No \`rls_auto_enable()\` EXECUTE warning returned.
- **Performance:** one existing unindexed FK (\`admin_user_roles.assigned_by_fkey\`) and 39 unused-index informational notices remain. No indexes were removed. The seven multiple-permissive-policy warnings introduced by the first policy layout disappeared after consolidation.
- **Health:** no findings.

## 5. Not yet complete

A.3.2 is applied and its Staging SQL regression test passes, but this does **not** close the full A.3 or release-readiness work:

1. Complete the separate audit of every Admin-facing SECURITY DEFINER RPC, exact EXECUTE grant, and role-change invariant before allowing any corresponding RPC.
2. Review the application’s expected Data API reads against the deliberately narrow column grants. Any newly needed access must be a separate, reviewed grant + policy or permission-checked RPC.
3. Complete independent human review of PR #80 and the outstanding A.1/A.2 owner/reviewer/environment gates.
4. Run the wider application/browser flow validation only after the staging authorization layer and required owner-controlled environment checks are ready.

**Production:** untouched. **Admin/Super Admin assignment:** none persisted. **SMTP:** deferred by project owner until domain/sender is ready. **Launch:** NO-GO.
