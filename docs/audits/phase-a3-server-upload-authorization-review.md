# Phase A.3.5 — Server Upload & Active-Account Authorization

**Date:** 26 December 2026  
**Repository:** mdleyon511-cpu/al-task  
**Scope:** GitHub source/CI and dedicated Staging review. Production was not changed.  
**Status:** Application/source guard hardening and CI tests are complete. Full Phase 06/07 SQL deployment and physical file-flow verification remain open because the current Staging database is only the partial base schema.

## 1. Scope and security model

A.3.5 checks the paths where the application uses its server-only service client to upload screenshots or evidence. Supabase service_role bypasses RLS, so row policies alone are not sufficient to protect the target user or Storage object path.

The intended rules are:

- The user identity is always taken from the server-verified Supabase session.
- The user's own profiles.account_status is read using the session-bound client; if the profile is absent, the query errors, or the value is not exactly active, the flow denies.
- The service-role upload helper re-checks the first path-segment owner against profiles.account_status immediately before an upload. This reduces the risk of using stale session state after a suspension.
- Verification RPCs, evidence triggers and Admin decisions also reject inactive target accounts at the database source level.
- Task submission was already protected by private.require_active_user() in public.submit_task; the application now denies before the service-role screenshot upload, rather than relying on cleanup after the RPC rejects.
- Support/appeal flows are intentionally not globally blocked by the active-account gate. A suspended user must still be able to contact Support.

## 2. Application changes

### Session status lookup

src/lib/phase06/server.ts now performs a session-bound read of the caller's own profile:

- selects only account_status;
- matches profiles.id to the authenticated user's session ID;
- sets accountActive to true only when the query succeeds and the status is exactly active;
- treats query errors, missing profiles and all non-active statuses as inactive.

The common FlowUser.accountActive field is optional for compatibility with unrelated security/support flows, but sensitive verification/task gates require accountActive === true. Missing status never grants access.

### Verification and task-proof uploads

- src/lib/verification/core/pipeline.ts: the verification gate rejects unless accountActive === true, before rate-limit work, user/service database calls, external provider adapters or Storage upload.
- src/lib/tasks/core/flows.ts: submitTaskFlow rejects unless accountActive === true, before image upload or submit_task RPC.
- src/lib/phase06/server.ts: storageFor() reads the path's first segment as the owner ID using the server-only service client, checks the owner's profile is active, and only then sends the upload request to Storage.
- src/lib/support/* is deliberately unchanged; the common flow gate does not check accountActive, so support access remains available to suspended users.
- public.submit_task() in the not-yet-applied business-function source already starts with private.require_active_user(). The app check prevents an unnecessary service-role proof upload before that RPC is reached.

### Storage upload boundary

The upload helper still uses server-only service credentials. No service-role key was moved to browser code. Upload paths are still derived by server code from the authenticated session and operation-specific identifiers. Existing image validation remains in place. A failed database submission continues to trigger best-effort object cleanup.

## 3. Database source hardening for verification

The following existing migration sources were updated in the PR branch. They are not applied to the partial Staging database because the corresponding Phase 06/business application schema is not present there and the larger migrations include unrelated financial/business paths.

### supabase/migrations/20261124120000_phase06_tasks_campaigns_admin.sql

The following trusted service-role RPCs now require the target request/account owner's profile to exist and have account_status = active before making their state transition or recording screenshot metadata:

- public.issue_verification_code
- public.escalate_verification_to_manual_review
- public.record_network_account_screenshot
- public.admin_decide_verification

The manual Admin decision function checks the target owner's status as well as the reviewer's existing verification.review permission. This does not bypass the normal reason, state-machine, self-review or evidence requirements.

### supabase/migrations/20261105120800_business_functions.sql

The base source now adds active-target checks to:

- private.verification_attempt_before_insert: automatic attempt trigger cannot advance an inactive target account to verified/manual-review or increment its attempt state.
- public.admin_review_verification: manual review rejects an inactive target.
- public.record_network_account_evidence: active target required for both trusted service-role and permissioned Admin evidence writes.

record_network_account_evidence authorizes the caller first (service-role JWT check or active Admin verification.review permission), and only then looks up the target account/profile. This ordering prevents an unauthorized caller from using arbitrary account IDs to probe whether an account is active.

### supabase/migrations/20261105120400_network_accounts.sql

private.network_account_evidence_before_insert has a trigger-level active-profile check for every evidence writer, including service-role. This is a second line of defence beneath the public evidence RPC.

## 4. Regression coverage

Added or updated tests:

- tests/verification/core.test.mjs: a suspended session cannot start a code request or submit a verification screenshot; asserts the limiter, user-session DB, service-role RPC and upload adapters are not called.
- tests/phase06/cores.test.mjs: a suspended task submit is rejected before service-role task-proof upload and before submit_task.
- tests/content/security.test.mjs: static source contracts verify session-bound account-status lookup, fail-closed verification/task gates, service-role upload-time owner check, unchanged shared Support gate, active-target checks in each verification RPC/trigger, authorization-before-target-lookup ordering, and the pre-existing active-user guard in submit_task.
- The existing four A.3 SQL suites remain passing on Staging: privilege hardening, non-financial RLS, Admin authorization and Storage ownership.

The application unit tests use injected adapters and counters to prove the sensitive operations are not called for inactive sessions. The SQL migration files are source-reviewed/static-contract tested, not deployed to the partial Staging schema.

## 5. CI and Preview results

Latest verified A.3.5 code head: 53da7d8ffc5d71c2531caf89cf4fd51a819c8575

GitHub Actions:
- Quality & Security Checks: success.
  - Unit and regression tests: success.
  - Integration-helper tests: success.
  - ESLint: success.
  - TypeScript: success.
  - Production build: success.
  - Production route smoke and bounded local GET performance: success.
  - Chromium browser job: success.
- CodeQL Security Analysis: success.
- Vercel Staging Preview status: success.

The PR remains Draft and unmerged. Independent review is still required.

## 6. What was not deployed or tested on Staging

The current partial Staging database has the base 19 public tables and A.3.1–A.3.4 security changes, but does not contain the later Phase 06/07 application tables/functions such as:

- network_account_screenshots
- task_submissions
- support_attachments
- Phase06 verification screenshot RPC/table set
- full Phase06 task/campaign business-function stack

For that reason:

- No Phase06/business-function migration was run on Staging as part of A.3.5.
- No finance-bearing all-in-one base business-function or broad RLS/grants migration was applied.
- No real file was uploaded, downloaded, signed, or deleted.
- No live service-role verification function was invoked on Staging.
- No database-backed multi-user test of the Phase06 target-active guards was run on Staging.
- The source SQL guards are ready for a future finance-excluded schema plan and PG17.12 scratch replay; they are not represented as already deployed.

No wallet, payment, deposit, withdrawal, payout, cryptocurrency or campaign-charge operation was enabled or invoked. No seed, SMTP, cron or background-job activation was performed. Production remains untouched.

## 7. Remaining work

1. Build a finance-excluded migration set for the missing Phase 06/07 profile, task, verification screenshot and support attachment tables/RPCs. Do not replay the broad Phase 02 functions/RLS files unchanged because they contain financial code.
2. Apply and positive/negative test the non-financial source migration set on a disposable PostgreSQL 17.12 scratch database before using Staging.
3. After the exact non-financial schema is deployed, validate real signed-download routes, object owner registration, MIME/size validation, expired/removed object behavior and failure cleanup with synthetic metadata/test files only.
4. Complete the broader Admin RPC application-integration audit, independent human review, and A.1/A.2 owner-controlled environment/reviewer gates.

**A.3.5 status:** active-account checks now block inactive users before verification/task service-role upload, and future verification RPC/trigger source guards enforce the same state at the database layer. CI is green. Full Phase 06/07 deployment and physical file-flow integration are still open. Production/public launch remains NO-GO.


## 8. A.3.7.1 — Minimal service-role active-profile lookup (26 December 2026)

The A.3.5 Storage uploader needed to re-check that the path owner profile remained active immediately before a service-role upload. A3.1 deliberately removed direct Data API table access from service_role, so the earlier direct service.from("profiles").select("account_status") call was incompatible with the least-privilege database policy.

### Applied migration

- Repository file: supabase/migrations/20261226155000_phase_a3_service_profile_status_rpc.sql
- Staging migration version/name: 20261226155000 — phase_a3_service_profile_status_rpc
- The migration creates public.service_is_account_active(uuid), a SECURITY DEFINER function with an empty pinned search_path.
- The function rejects any JWT whose auth.role() is not exactly service_role and returns only a boolean. It does not return profile fields.
- EXECUTE is explicitly granted only to service_role; PUBLIC, anon, authenticated and service_role defaults are revoked first.
- No direct table/column, Storage, wallet, payment, deposit, withdrawal or campaign privilege is added.

The migration SQL stored in Staging was byte-compared with the GitHub migration file (3,159 bytes; exact match). A guarded metadata-only transaction aligned the generated migration version to 20261226155000 while preserving the stored name and SQL statement.

### Application change

src/lib/phase06/server.ts — storageFor().upload() now calls service_is_account_active({ p_user_id: ownerId }) immediately before Storage upload. Any RPC error, missing profile or result other than true denies upload. The service-role upload path no longer runs a direct profiles SELECT.

The session-bound profile read in sessionDeps() remains on the authenticated session client and is allowed by the A.3.2 own-profile SELECT policy. The common flow gate still deliberately does not block Support/appeals for suspended users.

### Rollback-only regression test

Added supabase/tests/phase_a3_service_profile_status_rpc_test.sql. It creates one synthetic Auth user/profile inside a transaction, checks:
- active profile returns true;
- suspended profile returns false;
- missing profile returns false;
- authenticated cannot execute the service-only RPC;
- service_role has the RPC grant but no direct public.profiles table/column SELECT.

The Auth trigger is suppressed only inside the transaction; the test ends with ROLLBACK. Staging run passed with no SQL errors.

### Final Staging evidence

| Check | Result |
|---|---:|
| anon can execute service_is_account_active | No |
| authenticated can execute service_is_account_active | No |
| service_role can execute service_is_account_active | Yes |
| service_role direct profiles SELECT | No |
| service_role profiles.account_status SELECT | No |
| Auth users after test | 0 |
| Profiles after test | 0 |
| Admin assignments after test | 0 |
| Wallets after test | 0 |

The static source contract is covered by tests/security/admin-rpc-source.test.mjs. The wider A.3.7 audit remains open for the verification request/attempt service-role reads/writes and the Phase05 network-account event history grants.
