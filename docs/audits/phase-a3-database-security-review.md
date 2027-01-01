# Phase A.3 — Database Security, RLS & Admin Authorization

**Audit date:** 26 December 2026  
**Repository:** `mdleyon511-cpu/al-task`  
**Staging project:** `al-task-staging` (`hxidwconbmcspqvjxhti`)  
**Scope:** Staging only. Production was not changed.  
**Status:** A.3.1 privilege hardening, A.3.2 non-financial RLS/grant coverage, A.3.3 active-account Admin authorization hardening, and A.3.4 Storage ownership policies are applied and verified on Staging. A.3.5 application/source upload guards are complete with green CI; full Phase 06/07 deployment and physical file-flow validation remain open.

## 1. Executive summary

The initial A.3 audit found two concrete privilege problems in the partial Staging database:

1. All 19 existing public tables were protected by RLS, but had no row policies. Alongside that fail-closed state, `anon`, `authenticated`, and `service_role` still had table-level `TRUNCATE`, `REFERENCES`, and `TRIGGER` privileges on every current public table.
2. Every function in the private schema inherited PostgreSQL's default `PUBLIC EXECUTE` privilege. Because `authenticated` and `service_role` had `USAGE` on the private schema, they could execute internal helpers directly. This included security-sensitive internal helpers that should only be called by owner-controlled functions/triggers. The public `rls_auto_enable()` event-trigger function was also executable by API roles.

Two guarded Staging-only migrations, `20261226143850_phase_a3_privilege_hardening` and `20261226144301_phase_a3_global_function_default_acl`, have now:
- revoked all direct table and sequence privileges from `PUBLIC`, `anon`, `authenticated`, and `service_role` in the current `public` schema;
- revoked direct function execution across the current `public` and `private` schemas from API roles;
- re-granted only three identity-scoped Admin-check helpers to `authenticated`;
- hardened future default privileges for application tables, sequences, and functions created by the `postgres` migration role, including the global function EXECUTE default;
- included a postcondition block that aborts if the event-trigger or internal ledger helper remains executable by an API role.

These migrations create no row policies, assign no Admin users, seed no users, and grant no access to wallet/payment/deposit/withdrawal tables or functions.

## 2. Staging baseline before A.3.1

| Control | Pre-fix result |
|---|---:|
| Public tables | 19 |
| Tables with RLS enabled | 19 |
| Public RLS policies | 0 |
| Table privileges on each public table | `TRUNCATE`, `REFERENCES`, `TRIGGER` exposed to anon/authenticated/service_role |
| Private functions with default PUBLIC execute | 19 |
| SECURITY DEFINER internal functions | 9 |
| Public SECURITY DEFINER event-trigger function | 1 |
| Auth users | 0 |
| Admin role definitions | 4 |
| Admin permissions | 43 |
| Admin role-permission links | 77 |
| Admin user-role assignments | 0 |

The Admin role/permission catalogue contains system role definitions, including the Super Admin and Finance Admin role labels, but **no actual user is assigned any Admin role**. No Super Admin was created or assigned by A.3.

## 3. SECURITY DEFINER and private-schema review

All inspected SECURITY DEFINER functions had a pinned `search_path`:
- private helper functions use an empty `search_path` and fully-qualified object references;
- the `rls_auto_enable()` event-trigger function uses `pg_catalog, pg_temp`.

The problem was the function ACL, not an unpinned search path. The private-schema function ACLs were null (PostgreSQL default), which means EXECUTE was inherited by PUBLIC. The A.3.1 migration now revokes that implicit access and grants authenticated only:
- `private.is_admin()`
- `private.has_admin_permission(text)`
- `private.has_any_admin_permission(text[])`

Each of those helpers derives the current actor from `auth.uid()`; no arbitrary user-id parameter is exposed. Arbitrary-user status and Admin-role lookup helpers remain private. Trigger functions remain callable by PostgreSQL's trigger mechanism, not directly by API roles.

## 4. Applied remediation and verification

### Applied migration

`supabase/migrations/20261226143850_phase_a3_privilege_hardening.sql`
`supabase/migrations/20261226144301_phase_a3_global_function_default_acl.sql`

Staging migration history now includes:
- `20261226143850` — `phase_a3_privilege_hardening`
- `20261226144301` — `phase_a3_global_function_default_acl`

### Verified postconditions

| Check | Result |
|---|---:|
| anon can execute `public.rls_auto_enable()` | No |
| authenticated can execute `public.rls_auto_enable()` | No |
| service_role can execute `public.rls_auto_enable()` | No |
| authenticated can execute internal ledger helper | No |
| service_role can execute internal ledger helper | No |
| authenticated can execute arbitrary-user role/status lookups | No |
| authenticated can execute the 3 auth.uid()-scoped Admin helpers | Yes |
| Private functions executable by authenticated | 3 only |
| Public tables with any direct API-role privileges | 0 |
| RLS-enabled public tables | 19 |
| Public RLS policies | 0 |

Rollback-only dry-runs were run before both migrations. The migrations include server-side postconditions that raise an exception if the sensitive execute/table access or global function default remains.

Supabase Security Advisor no longer reports the two `rls_auto_enable()` SECURITY DEFINER execution warnings. Its remaining A.3 security finding is the 19 RLS-enabled tables without policies. The current function inventory contains 10 SECURITY DEFINER functions across `public`/`private`; none lacks a pinned `search_path`.


### Global default-function ACL follow-up

A rollback-only probe after the first hardening migration exposed a PostgreSQL behaviour that needed a second, explicit fix: schema-specific default-privilege REVOKEs do not cancel the inherited global `PUBLIC EXECUTE` default for newly created functions.

A follow-up Staging migration was therefore applied:
- `20261226144301` — `phase_a3_global_function_default_acl`
- Executes `ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated, service_role`.
- Uses a postcondition that fails if the global default ACL still gives EXECUTE to PUBLIC or an API role.
- Does not change the separate Supabase-managed `storage` schema defaults.

After applying it, rollback-only probes created test functions in `public` and `private`: all three API roles were denied EXECUTE on both new functions. The three explicitly granted, identity-scoped Admin helpers remain executable by `authenticated`. This test transaction was rolled back and left no probe functions behind.


### Further verification

- All 19 public tables retain RLS after hardening; the public policy count remains 0.
- A rollback-only event-trigger probe created `public.__a3_event_trigger_probe`. The event trigger automatically enabled RLS on it, and anon/authenticated/service_role had no table privileges. The transaction rolled back; a separate check confirmed the probe table was not left behind.
- The A.3 privilege regression SQL file was run against Staging and returned no errors.
- Post-fix Supabase Security Advisor: only 19 RLS-enabled/no-policy findings remain; the two `rls_auto_enable()` EXECUTE warnings are gone.
- Performance Advisor: one unindexed FK (`admin_user_roles.assigned_by_fkey`) and 38 unused-index informational findings. No index was removed; the low-use signals are expected on the near-empty Staging DB.
- Health Advisor: no findings.
- `pg_default_acl` now shows the global and public function defaults owned by postgres as owner-only. The separate `storage` default ACL still contains its platform-level grants; it was not modified.

## 5. What deliberately remains closed

- No direct table access to anon or service_role. Authenticated has only the A.3.2 non-financial read grants and the allow-listed own-profile column UPDATE.
- No direct execution of private helper functions other than the three auth.uid()-scoped Admin checks.
- No access to wallet/payment/deposit/withdrawal tables or internal helpers.
- No persistent user/Admin role assignment. The synthetic Moderator membership used by the regression test existed only inside a rolled-back transaction.
- No Super Admin bootstrap.
- No campaign billing, wallet adjustment, deposit, withdrawal, payout, or other financial action.
- No seed data, email send, SMTP, cron, or background-job activation.

This Staging database is still not a ready full application database. Thirteen non-financial tables now have limited RLS policies, while all six finance tables remain deliberately closed with no policy or API grant. Other Admin RPC, Storage, application-integration, and release gates remain open.

## 6. A.3 remaining work

1. **Completed on Staging:** finance-excluded non-financial RLS/grant matrix for profiles, roles, network/service catalogue, instruction content, network-account metadata/evidence, and read-only Admin catalogue. See docs/audits/phase-a3-nonfinancial-rls-policy-matrix.md.
2. Keep sensitive Admin writes behind permission-checked RPCs; review every SECURITY DEFINER RPC body and exact EXECUTE grants before any later migration is accepted.
3. Ensure role membership writes remain impossible directly from user sessions. The current `admin_user_roles` table has no direct API privileges and no assignments.
4. **Completed on Staging in rollback-only transaction:** owner, different-user, and permission-scoped Moderator positive/negative RLS tests. A separate disposable PostgreSQL 17.12/Supabase scratch replay remains outstanding because no local CLI/server is available and no paid branch was created.
5. Review every remaining public function and view after the later application migrations are applied through a finance-excluded plan. Do not apply the existing all-in-one Phase 02 RLS/grants migration unchanged because it includes financial RPCs and grants.

## 7. Operational note

Custom SMTP and sender-email configuration are intentionally deferred until the project has a domain and sender address. A.3 does not require SMTP. No secrets are included in this report.

**A.3 status:** A.3.1 privilege hardening and A.3.2 non-financial RLS policies are applied to Staging and verified. Admin SECURITY DEFINER RPC review, application-level authorization integration, independent review, and wider scratch replay remain open.  
**Production:** untouched. **Launch:** NO-GO.


## 8. A.3.2 — Non-Financial RLS & Grant Matrix (26 December 2026)

The non-financial access layer has now been applied to Staging after inspecting the original Phase 02 RLS/grants source. That original all-in-one migration was not reused unchanged because it includes wallet/payment/deposit/withdrawal grants and financial RPC access.

### Applied migrations and history alignment

- supabase/migrations/20261226150000_phase_a3_nonfinancial_rls_policies.sql
  - Staging migration version: 20261226150000 — phase_a3_nonfinancial_rls_policies
- supabase/migrations/20261226150500_phase_a3_policy_consolidation.sql
  - Staging migration version: 20261226150500 — phase_a3_policy_consolidation

The migration tool initially generated alternate timestamps for these two rows. Before final verification, the stored SQL in supabase_migrations.schema_migrations was compared byte-for-byte with each GitHub migration file (both exact matches), then only the two version metadata values were aligned to the repository filename versions in a guarded transaction. The migration names and stored SQL statements were preserved.

### Policies and grants

- 13 selected non-financial tables now have 14 RLS policies.
- profiles: own-row read/update, with update restricted to the 12 allow-listed profile fields; account_status, id, and timestamps cannot be updated.
- user_roles: owner and users.view/advertisers.view Admin reads only.
- admin_roles, admin_permissions, admin_role_permissions: read-only for an assigned Admin.
- admin_user_roles: own membership or admin_security.view read; no direct role membership writes.
- networks: enabled catalogue for ordinary users; networks.view/networks.manage Admin access.
- services: enabled service under an enabled network, or services.view/services.manage Admin access; all three price/reward/commission columns are omitted from client grants.
- service_instruction_templates: active templates whose service is visible, or service-management Admin access; created_by omitted.
- user_network_accounts, verification requests, attempts, and evidence: owner or verification.view Admin read only. Request code_hash is omitted. No direct account/verification writes or RPC EXECUTE grants were added.

Seven owner/Admin paired SELECT policy groups initially triggered the Supabase multiple-permissive-policy performance lint. A follow-up migration consolidated each pair to a single OR predicate. The final Staging policy count is 14 and the seven duplicate-policy warnings are gone.

### Finance remains fully closed

The six finance tables (wallets, wallet_transactions, payment_methods, exchange_rate_quotes, deposit_requests, withdrawal_requests) remain RLS-enabled with zero policies and no direct table/column grants for anon, authenticated, or service_role. No financial RPC EXECUTE grant was added. No wallet, deposit, withdrawal, payout, payment, crypto, or campaign-charge action was run.

### Synthetic RLS test

supabase/tests/phase_a3_nonfinancial_rls_test.sql was dry-run together with the migrations inside one transaction, then run again after application as its own rollback-only transaction. It created three temporary synthetic identities: an owner, a different user, and a Moderator with only the existing Moderator permissions. The test asserted owner isolation, other-user denial, read-only Admin catalogue access, permission-scoped Moderator reads, enabled-network/service visibility, the profile column allow-list, hidden price/creator/code-hash columns, and denied anonymous/finance reads.

The Auth user-created trigger was suppressed only inside the test transaction so no wallet row was created. Normal trigger mode was restored before assertions. The test ended with ROLLBACK.

### Final Staging evidence

| Check | Result |
|---|---:|
| Public tables | 19 |
| RLS-enabled public tables | 19 |
| Non-financial policies | 14 |
| Finance-table policies | 0 |
| Auth users after test | 0 |
| Profiles after test | 0 |
| Persistent Admin assignments | 0 |
| Wallets / wallet transactions | 0 / 0 |
| Payment-method config rows (unchanged) | 3 |
| Deposit / withdrawal requests | 0 / 0 |

Supabase Security Advisor now reports only six RLS-enabled/no-policy informational findings—one for each intentionally closed finance table. Performance Advisor shows one existing unindexed FK and 39 unused-index informational findings; no indexes were removed. Health Advisor has no findings.

The policy matrix is documented in docs/audits/phase-a3-nonfinancial-rls-policy-matrix.md. A.3.2 is complete for its Staging scope, but full A.3 remains open for the separate Admin RPC authorization review, app integration, independent review, and wider scratch replay.


## 9. A.3.3 — Admin SECURITY DEFINER & Authorization Review (26 December 2026)

A live rollback-only synthetic test found that an Admin account with account_status = suspended still passed private.is_admin(), private.has_admin_permission('users.view') and private.has_any_admin_permission(['verification.view']). The synthetic account had an existing Moderator role. The test was rolled back; no fixture persisted.

Applied repository migration 20261226152000 — phase_a3_admin_account_status_enforcement to Staging. It updates the three caller-scoped Admin predicate helpers to join profiles and require account_status = active. It also hardens private.is_super_admin() and ensures the shared internal private.require_admin_permission() calls private.require_active_user() before checking the requested permission.

The not-yet-applied original source migration 20261105120800_business_functions.sql was updated in the PR branch as well. That prevents a future deployment of the original business-function migration from overwriting the hardened require_admin_permission()/is_super_admin() definitions. The full business-function/RLS migration pair remains unapplied on partial Staging because that pair includes wallet/payment/deposit/withdrawal and campaign-charge access. A further source audit found the Phase 13 platform analytics aggregate helper was checking Admin membership/permission tables directly. Its source migration 20261221105853_phase13_admin_analytics.sql is now hardened in this PR to call private.require_active_user() and private.has_admin_permission('analytics.view'), so this future SECURITY DEFINER path also honors active-account state.

Regression file supabase/tests/phase_a3_admin_authorization_test.sql covers an active Moderator, a suspended Moderator and an active Super Admin. It checks legitimate permission retention, suspended-account denial, RLS reads, the internal permission guard, and owner-only Super Admin helper execution. It runs inside a transaction and rolls back all fixtures. After A.3.3, both this test and the A.3.2 non-financial RLS regression test passed on Staging.

### A.3.3 final Staging evidence

- Authenticated can execute exactly three private helpers: private.is_admin(), private.has_admin_permission(text), and private.has_any_admin_permission(text[]).
- Authenticated cannot directly execute private.require_active_user(), private.require_admin_permission(text), or private.is_super_admin(); anon and service_role cannot execute the internal Admin guard.
- Each SECURITY DEFINER Admin predicate has search_path = ''.
- 19 public tables, 19 RLS-enabled, 14 non-financial policies, zero finance-table policies.
- After tests: zero Auth users, zero profiles, zero persistent Admin assignments, zero wallets, zero wallet transactions, zero deposits, and zero withdrawals. Three payment-method configuration rows remain unchanged.
- Supabase Security Advisor: six intentional RLS-enabled/no-policy informational findings, one for each closed finance table.
- Performance Advisor: one existing unindexed FK and 38 unused-index informational notices. No index was removed. Health Advisor has no findings.

A separate Admin authorization report is available at docs/audits/phase-a3-admin-authorization-review.md.

**A.3.3 status:** active-account Admin authorization fix applied and verified on Staging. **Full A.3:** still open for complete deployed Admin RPC/app integration review, independent review, and disposable scratch replay. **Production/public launch:** NO-GO.


## 10. A.3.4 — Storage & Screenshot Ownership Security (26 December 2026)

Applied to Staging:

- Repository migration: supabase/migrations/20261226153000_phase_a3_storage_ownership_policies.sql
- Staging version/name: 20261226153000 — phase_a3_storage_ownership_policies
- Three private, image-only buckets: network-evidence, task-proofs, support-attachments (5 MiB; PNG/JPEG/WebP).
- Exactly one authenticated SELECT policy per bucket: own first path segment via auth.uid(), OR the exact active-account-aware Admin permission (verification.view, task_reviews.view, support.view).
- No anon read policy, no browser INSERT/UPDATE/DELETE policy. Only the three known legacy non-financial bucket read policies were replaced with single combined predicates. Deposit-related bucket/policy and all unrelated Supabase Storage policies were left untouched.
- Supabase-managed Storage table grants, service_role access, Storage function ACLs, and Storage default privileges were not modified.
- Three synthetic SQL test suites now pass on Staging: A.3.4 Storage owner/Admin isolation, A.3.3 active-account Admin checks, and A.3.2 non-financial table RLS. The A.3.4 suite inserts metadata-only test rows inside a transaction, tests owner A/B, Moderator, Support Admin, Finance Admin, anon and upload denial, then rolls back. No actual file bytes are uploaded.
- Post-test Storage object count: 0; persistent Auth users, profiles and Admin assignments: 0. Current partial Staging has 3 private buckets, 0 public buckets, 3 SELECT policies, 0 Storage write policies and no deposit-proofs bucket.
- The repository's signed-evidence and support-download source was inspected. Both routes require a verified session, database registration/ownership or permission checks before issuing a 60-second signed URL. However, later Phase06/07 screenshot/task/support application tables are not yet present on this partial Staging database. Physical object upload/download/expiry and full route retrieval were not claimed or tested.
- Migration history version is aligned to 20261226153000. Stored SQL was byte-compared against the GitHub migration file (6,666 characters; exact match) and the migration name/SQL statement were preserved.

Evidence: docs/audits/phase-a3-storage-ownership-review.md and supabase/tests/phase_a3_storage_ownership_test.sql.

**A.3.4 status:** Storage privacy/owner/Admin read policies and browser write denial are applied and verified with synthetic rollback-only tests. Full A.3 remains open for broader deployed application RPC/table integration, real signed-route validation after the non-financial schema is deployed, independent review and wider scratch replay. Production/public launch remains NO-GO.


## 11. A.3.5 — Server Upload & Active-Account Authorization (26 December 2026)

Application and future migration source fixes are in the PR branch. The core partial Staging database does not contain the Phase06/07 task/verification screenshot application tables, so only the existing four SQL suites for A.3.1–A.3.4 were run on Staging; A.3.5 is verified through application unit tests, static SQL source contracts, TypeScript/build, CodeQL and Chromium CI.

- Session-bound profiles.account_status lookup in src/lib/phase06/server.ts fails closed when the profile is missing, the query fails, or status is not exactly active.
- Verification flow gate rejects unless accountActive === true before limiter, user DB, service-role RPC, external adapter or Storage upload.
- Task submit flow rejects unless accountActive === true before service-role task-proof upload. public.submit_task() already begins with private.require_active_user() as the database backstop.
- storageFor() re-checks the owner ID from the server-generated object path against profiles.account_status using the service-only client immediately before upload. Server-only credentials remain server-only.
- Support/appeal flow was deliberately left accessible; common flow gate does not enforce accountActive so suspended users can still contact Support.
- Future Phase06 source SQL adds active-target checks to issue_verification_code, escalate_verification_to_manual_review, record_network_account_screenshot and admin_decide_verification.
- Base business-function source adds active-target checks to verification_attempt_before_insert, admin_review_verification, and record_network_account_evidence. The evidence RPC authorizes the service-role/Admin caller before looking up the target account, preventing unauthorized target-state probing.
- The network_account_evidence_before_insert trigger adds the same active-profile backstop for all evidence writers.

Regression tests:
- tests/verification/core.test.mjs checks inactive users cannot issue verification codes, submit screenshots, hit user/service RPCs or upload evidence.
- tests/phase06/cores.test.mjs checks task proof upload and submit_task are not called for inactive sessions.
- tests/content/security.test.mjs asserts session status lookup, fail-closed gate behavior, upload-time owner status, support-gate exclusion, active-target checks in future RPCs/triggers, and DB-side submit_task active guard.
- GitHub CI at A.3.5 code head 53da7d8ffc5d71c2531caf89cf4fd51a819c8575 passed: unit/regression, integration-helper, ESLint, TypeScript, production build, bounded route smoke/performance, Chromium browser and CodeQL; Vercel Preview succeeded.

No Phase06/business migration was deployed to partial Staging because the required application tables/functions are missing and the broader migration sources include finance/business functionality. No real file upload/download/signed URL test or finance operation was performed. A disposable PostgreSQL 17.12 scratch replay, finance-excluded Phase06/07 schema deployment, real synthetic file-flow validation, independent review, and A.1/A.2 owner release gates remain open. Production/public launch remains NO-GO.


## 12. A.3.6 — Admin RPC Authorization & Data-Exposure Review (26 December 2026)

A further source review covered 53 public Admin RPC definitions across the base business functions, Phase 09, Phase 13, Phase 14.1–14.5, and Phase 19.2. Every inspected Admin SECURITY DEFINER function contains a permission check, and SECURITY INVOKER wrappers delegate to guarded private implementations. All inspected definitions use an empty pinned search_path.

Three additional risks were identified and addressed in the PR's A.3.6 forward migration:

1. Phase 13 analytics manually queried role/permission link tables and did not use the shared active-account guard. The forward patch replaces that path with private.require_admin_permission('analytics.view').
2. Phase 19.2 admin_dashboard_stats checked dashboard.view but also returned wallet balances and pending deposit/withdrawal aggregates. Each financial aggregate is now gated by its own deposits.view, withdrawals.view or wallets.view permission; otherwise it returns zero.
3. Phase 19.2 admin_review_pro_campaign_request calls the internal wallet ledger with campaign_charge. The pro_campaigns.review permission was assigned to Moderator as well as Super Admin. The forward patch removes the Moderator mapping and revokes EXECUTE on that wallet-charging RPC.

Repository migration:
- supabase/migrations/20261226154000_phase_a3_admin_rpc_authorization.sql

The migration revokes API-role EXECUTE from all installed public/private admin_* functions and the listed analytics, finance, network-account and evidence entry points. It adds no EXECUTE grants.

### Dependency guard and Staging status

Current partial Staging does not contain the Phase 13 analytics helper/wrapper or Phase 19.2 dashboard/Pro approval functions. The A.3.6 migration therefore has a strict preflight requiring those function signatures and the relevant role/permission catalogue. It was intentionally **not applied** to partial Staging; this avoids recording a migration that skipped its required patches. A combined rollback-only synthetic transaction installed temporary copies of the exact source function definitions and a test Moderator permission link, applied A.3.6, verified the analytics/dashboard/Pro approval changes and API EXECUTE revokes, and rolled everything back.

The separate supabase/tests/phase_a3_admin_rpc_authorization_test.sql passed on current Staging. Final live checks confirm:
- API-callable Admin functions: 0
- Unexpected private functions executable by authenticated: 0
- Auth users: 0
- Persistent Admin assignments: 0

No wallet, deposit, withdrawal, payout, crypto or campaign-charge operation was invoked. The A.3.6 source patch is prepared and tested synthetically; it must only be applied after the exact finance-excluded Phase 13/19.2 prerequisites are installed and independently validated. PR #80 remains Draft/unmerged, Production is untouched, and public launch remains NO-GO.


## 12. A.3 final engineering verification — 27 December 2026

**Staging remains the only database target.** This final pass resumes the existing A.3 work and does not replay prior migrations or apply any production changes.

### Re-run evidence

The following six live Staging regression files were re-executed without SQL exceptions:
- `supabase/tests/phase_a3_privilege_hardening_test.sql`
- `supabase/tests/phase_a3_nonfinancial_rls_test.sql`
- `supabase/tests/phase_a3_admin_authorization_test.sql`
- `supabase/tests/phase_a3_storage_ownership_test.sql`
- `supabase/tests/phase_a3_admin_rpc_authorization_test.sql`
- `supabase/tests/phase_a3_service_profile_status_rpc_test.sql`

The dependency-gated controls were also revalidated in isolated rollback-only transactions:
- **A.3.7.2:** loaded the exact `private.verification_attempt_before_insert()` function body from the reviewed base business-function source, added the temporary `navat_before_insert` trigger, then ran the exact A.3.7.2 migration and SQL regression test. It passed the active/suspended profile, expiry, owner-path, attempt numbering, service-role-only RPC and zero direct table/column-grant assertions. The transaction rolled back; the trigger and RPCs were not left installed on partial Staging.
- **A.3.7.3:** loaded the exact Phase05 `network_account_events` table/index/append-only trigger source and original grants/owner/Admin policies, then ran the exact A.3.7.3 migration and regression test in the same rollback-only transaction. Owner isolation, stranger denial, Moderator `verification.view` access, `actor_id`/sensitive-column denial, anon/service-role read denial, write/delete/truncate denial and Admin-RPC revocation all passed. The transaction rolled back; Phase05 objects and A.3.7.3 migration were not left installed on partial Staging.
- **RLS event trigger:** a new public-table probe was created. `public.rls_auto_enable()` enabled RLS automatically, no API table-level privileges were inherited, and no API role could directly execute the event-trigger function. The probe table was rolled back.

### Performance remediation

The audit identified the only unindexed public foreign key as `public.admin_user_roles.assigned_by` referencing `public.profiles(id) ON DELETE SET NULL`. Added and applied the narrow index migration:
- Repository: `supabase/migrations/20261227035229_phase_a3_admin_assigner_fk_index.sql`
- Staging migration: `20261227035229` — `phase_a3_admin_assigner_fk_index`
- Regression: `supabase/tests/phase_a3_admin_assigner_fk_index_test.sql`

The migration adds only a valid btree index on `assigned_by`; it does not change grants, RLS, table contents, role mappings or RPC execution. Its SQL regression test passed. The unindexed public foreign-key count is now **0**. The 38 unused-index Advisor notices remain informational and were not acted on because the partial Staging database has no representative query history.

### Final Staging inventory

| Control | Verified result |
|---|---:|
| Public tables | 19 |
| Public tables with RLS | 19 / 19 |
| Non-financial public RLS policies | 14 |
| API-executable Admin RPCs | 0 |
| SECURITY DEFINER functions missing an expected pinned search_path | 0 |
| Authenticated-executable private helpers | 3 — the intended caller-scoped predicates |
| Unindexed public foreign keys | 0 |
| Auth users / profiles / Admin assignments | 0 / 0 / 0 |
| Wallets / wallet transactions / deposits / withdrawals | 0 / 0 / 0 / 0 |
| Finance-table RLS policies | 0 — intentionally closed |
| Private evidence Storage buckets | 3; no browser write policies |

### Dependency-gated migrations — intentionally not applied to partial Staging

- **A.3.6 Admin RPC/data-exposure migration:** requires the Phase13 analytics and Phase19.2 Admin dashboard/Pro-approval RPCs. Those source migrations are finance-sensitive and are not installed on the partial Staging schema. A.3.6 remains source-hardened and synthetic-tested; no Admin RPC EXECUTE grant is opened.
- **A.3.7.2 service verification RPC migration:** requires the authoritative Phase02 verification-attempt trigger. The exact trigger + migration + regression was validated in a rollback-only dependency replay. Staging retains no direct service_role table access and the service verification RPCs are not installed there.
- **A.3.7.3 event-history RLS migration:** requires the Phase05 event table and append-only triggers. The exact Phase05 prerequisite + migration + regression was validated in a rollback-only dependency replay. Staging retains no event-history table or broadened service_role access because the underlying Phase05 table is not installed.
- **A.3.5 physical upload/download lifecycle:** source-level active-account and owner-path gates are implemented; real object upload/download/expiry still depends on the later Phase06/07 finance-excluded schema rollout. No physical file or real user attachment was uploaded.

These are intentional dependency guards, not failed migrations. Removing those guards or applying the all-in-one base business/Phase05 migrations unchanged would reintroduce unreviewed finance/business paths into the partial Staging project.

### A.3 completion decision

**A.3 engineering/security work is complete for the currently installed partial Staging scope and the reviewed future-source paths:** active RLS/privilege controls, Admin authorization, service-role least privilege, storage ownership, event-trigger behavior, Admin RPC deny-by-default, event-history column boundaries, and the identified FK performance gap have all been covered by live or exact-source synthetic tests.

**Release readiness is still NO-GO.** Before the broader application schema can be called integrated, the remaining finance-excluded Phase02/05/13/19.2 prerequisites must be rehearsed on a disposable PostgreSQL 17.12/Supabase scratch database and PR #80 must receive independent human review. A.1/A.2 owner-controlled environment, secrets, Auth redirect and reviewer gates also remain open. No Production changes, payment/wallet execution, email send, cron/job activation, seed execution or live-money test was performed.


## 13. Final CI closure evidence — 27 December 2026

Latest reviewed branch head: `306c08cfc72bf3d09807130ef8bf090346041a84`.

Both required GitHub Actions workflows completed successfully:
- **AL Task — Quality & Security Checks**, run `52053464365`: validate and browser jobs completed successfully. Dependency audit, unit/regression tests, integration-helper tests, ESLint, TypeScript, production build, production route smoke/bounded GET performance, Chromium installation, no-silent-skip guard, and real Chromium interaction tests all passed.
- **AL Task — CodeQL Security Analysis**, run `52053464348`: JavaScript/TypeScript analysis completed successfully.
- Vercel Staging Preview status: **success** — https://vercel.com/mdleyon511-cpu/al-task-staging/5y4amqfpRLY7uNuA9QvSk6KfJUS7

The prior validation run exposed three static-contract assertion text mismatches involving the exact A.3.7.3 regression failure message. The two static test files were corrected to assert the actual SQL regression wording; the subsequent complete workflow passed. No application authorization behavior was weakened to satisfy the tests.

PR #80 remains **Draft** and unmerged. The latest review query returned no independent review submissions and no review threads. This is an open governance gate, not a CI failure. Keep the release decision **NO-GO** until an independent reviewer and the remaining A.1/A.2 owner gates are satisfied.
