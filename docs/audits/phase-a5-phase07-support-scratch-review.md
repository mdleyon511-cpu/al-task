# A.5.1 — Phase07 Support Finance-Excluded Scratch Integration

**Audit date:** 27 December 2026  
**Repository:** \`mdleyon511-cpu/al-task\`  
**Branch:** \`security/phase-a5-phase06-07-scratch-2026-12-27\`  
**Base:** A.4 branch \`security/phase-a4-postgres-scratch-replay-2026-12-27\`  
**Database target:** Disposable GitHub Actions PostgreSQL 17.12 / \`al_task_a4_scratch\`  
**Decision:** **A.5.1 Phase07 Support scratch integration — PASS. Full A.5 Phase06/07 application integration — PARTIAL; Phase06 remains gated.**

## 1. Scope and boundaries

A.5 was split into smaller, dependency-aware parts. A.5.1 integrates the base Phase02 support/content/audit schema and Phase07 helpdesk migration on top of the previously verified A.4 non-financial scratch baseline.

This is a disposable PostgreSQL 17.12 replay only. The workflow rebuilds the A.4 baseline from source and then applies the Phase07 Support slice. The runner accepts only the loopback PostgreSQL scratch target, verifies the exact database/version, and refuses hosted Supabase credentials.

No Staging or Production migration was applied. No Production project was queried for writes. No credential was decrypted. No seed.sql, SMTP delivery, cron/background-job activation, Storage object upload, wallet/payment/deposit/withdrawal operation, campaign charge, participant invitation, or real-money action was performed.

## 2. Implemented changes

### 2.1 Phase07 active-account helper hardening

Updated the source migration \`supabase/migrations/20261201120100_phase07_support_helpdesk.sql\` so \`private.support_user_can(p_user, p_permission)\` joins \`public.profiles\` and requires \`account_status = 'active'\`.

This makes the helper's role/permission result consistently reject suspended or missing Admin accounts. The assignment RPC also retains its explicit active-account check. This source change is in this A.5 branch only; it has not been applied to Staging or Production.

### 2.2 Disposable replay harness

Added:
- \`scripts/qa/phase-a5-phase07-support-scratch-replay.mjs\`
- \`supabase/tests/phase_a5_phase07_support_scratch_test.sql\`
- \`tests/fixtures/phase-a5/phase07-final-invariants.sql\`
- \`tests/security/phase-a5-phase07-support-source.test.mjs\`
- \`.github/workflows/phase-a5-phase07-support-scratch.yml\`
- \`npm run qa:phase-a5-phase07-scratch\`

The workflow rebuilds the A.4 baseline, runs the A.4 source contracts, applies the finance-excluded Phase07 Support slice, executes rollback-only synthetic tests, and checks final catalog/ACL invariants.

### 2.3 Exact-source adaptations, applied only in scratch

The base Phase02 support/content/audit migration \`20261105120700_support_content_audit.sql\` has a generic audit-trigger list including \`payment_methods\`, \`pro_campaign_details\`, and \`task_issue_reports\`. Those finance/Phase06 dependencies are absent by design in the scratch environment. The runner adapts only that trigger list, retaining the available non-financial audit targets. It also omits the embedded achievement reference-data insert; no seed rows are required for the Support replay.

The Phase07 helpdesk migration's final privilege block grants both owner Support RPCs and \`admin_support_*\` RPCs to authenticated. The A.5.1 scratch adapter retains only the owner Support RPC grants and leaves all \`admin_support_*\` RPCs EXECUTE-revoked, preserving the A.3.6 fail-closed Admin RPC boundary. Admin behavior is exercised inside the disposable test database as the database owner with synthetic JWT identity claims; it is not exposed through API EXECUTE.

The original migration files remain source-of-truth. These transformations are explicit runner adapters, not modifications to the Staging migration history.

## 3. Successful automated execution

- GitHub Actions run [52083075819 — completed / success](https://github.com/mdleyon511-cpu/al-task/actions/runs/52083075819).
- Job: **PostgreSQL 17.12 Phase07 support / RLS integration — success**.
- A.4 baseline replay — success.
- A.4 source-contract suite — **7 passed, 0 failed**.
- A.5.1 Phase07 migration replay + SQL regression + final invariants — success.
- A.5.1 source-contract suite — **7 passed, 0 failed**.

The earlier run [52082968018](https://github.com/mdleyon511-cpu/al-task/actions/runs/52082968018) completed the SQL replay/regression/invariants successfully but failed one source-test assertion because the test searched for the campaign \`wallet_transactions\` FK in the Phase06 extension rather than the Phase02 base campaigns migration. The assertion was corrected to inspect \`20261105120600_campaigns_tasks.sql\`; the final run above passed all checks.

## 4. Synthetic regression coverage

The SQL test creates four synthetic Auth/profile identities inside a transaction:
- active Worker ticket owner;
- unrelated active Worker;
- active Support Admin;
- suspended Support Admin.

Assertions passed:
- owner can create/read their Support ticket and reply through the owner RPCs;
- a stranger cannot read another user's ticket;
- active Support Admin can inspect a ticket and assign it to a valid active Support Admin;
- suspended Support Admin is rejected as an assignee and cannot pass the Support permission gate as a caller;
- \`private.support_user_can\` returns false for the suspended Admin;
- owner Support RPCs retain authenticated EXECUTE, while \`admin_support_*\` and internal helper functions remain API-inaccessible;
- no direct browser or service-role grant is restored on the Support ticket/message tables;
- an Admin reply creates the expected owner notification and Admin activity audit entry.

The test finishes with \`ROLLBACK\`; all synthetic Auth users, profiles, Admin assignments, tickets, messages, notifications and audit rows are removed before final invariant verification.

## 5. Final scratch invariants

The final-invariant SQL passed and confirmed:
| Control | Result |
| --- | ---: |
| PostgreSQL | 17.12 |
| Public base tables | 30 |
| Public tables with RLS | 30 / 30 |
| Public RLS policies | 19 |
| Private Storage SELECT policies | 5 |
| Admin roles | 4 |
| Admin permissions | 49 |
| Admin role-permission links | 89 |
| API-executable Admin RPCs | 0 |
| Authenticated-executable private helper functions | exactly 3 |
| Synthetic Auth/profile/Admin/Support/notification/audit rows remaining | 0 |
| Storage object metadata remaining | 0 |
| Achievement catalogue seed rows imported | 0 |
| Finance tables / named finance or campaign-charge RPCs | absent |

The \`support-attachments\` bucket remains private and the Support read policies are SELECT-only. No browser insert/update/delete policy or uploaded object was created.

## 6. Phase06 — intentionally not replayed in A.5.1

The Phase06 campaign/task schema remains a distinct dependency gate, not silently counted as completed.

Static source review confirmed:
- Phase02 base campaign table \`campaigns.charge_transaction_id\` has a NOT NULL foreign key to \`public.wallet_transactions(id)\`.
- The Phase06 extension's \`admin_dashboard_stats()\` reads pending deposits, pending withdrawals, available wallet balance and reserved wallet balance.
- Pro campaign approval calls \`private.apply_wallet_transaction(..., 'campaign_charge', ...)\`.
- The Phase06 task/campaign data model therefore cannot be replayed unchanged while keeping the wallet/ledger/payment schema and campaign-charge execution excluded.

A.5.2 must build a separately reviewed schema-only/non-financial Phase06 adapter: the charge reference must remain inert (not a real transaction), finance dashboard metrics and charge/launch functions must not be imported or made API-executable, and the user/task/reviewer data access needs a deliberate RLS/ACL matrix. It must replay in disposable PostgreSQL and verify that no wallet/ledger table, finance RPC, or API-executable Admin RPC was added.

## 7. Vercel status and limitations

The GitHub Actions database/source validation passed. The separate Vercel status for this branch reports a **build-rate-limit failure** at the account/team level:
[ Vercel status / upgrade prompt ](https://vercel.com/mdleyon511-cpu?upgradeToPro=build-rate-limit)

No paid upgrade was made. This is not reported as a successful Vercel preview build; hosted UI/browser smoke validation remains outstanding.

## 8. Release decision

**A.5.1 Phase07 Support finance-excluded scratch integration is PASS and CI-verified.** The Phase07 migration source change and scratch adapters are not yet Staging/Production migrations. Admin Support RPCs remain API-closed in the scratch replay in keeping with A.3.6.

**A.5 as a whole remains PARTIAL** until Phase06 schema isolation/replay, full Phase06/07 application integration, independent security review, and the A.1–A.4 owner-controlled gates are complete. Public Production launch and any real-participant beta remain **NO-GO**.
