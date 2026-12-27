# A.5.3 — Non-Financial Worker Task Lifecycle RPC Scratch Replay

**Audit date:** 27 December 2026  
**Repository:** \`mdleyon511-cpu/al-task\`  
**Branch:** \`security/phase-a5.3-nonfinancial-task-rpcs-2026-12-27\`  
**Base:** A.5.2 branch \`security/phase-a5.2-phase06-schema-2026-12-27\`  
**Database:** Disposable GitHub Actions PostgreSQL 17.12 / \`al_task_a4_scratch\`  
**Decision:** **A.5.3 non-financial Worker task RPC replay — PASS. Full Phase06/07 application/Storage integration — PARTIAL. Production/public launch — NO-GO.**

## 1. Scope and safety boundary

A.5.3 extends the validated A.4/A.5.1/A.5.2 scratch database with the non-financial Worker task lifecycle functions needed by the existing Worker task actions.

The workflow rebuilds the full disposable PostgreSQL 17.12 baseline from its prior reviewed slices, then extracts only four exact-source function definitions from \`20261105120800_business_functions.sql\`:
- \`private.close_campaign(uuid, public.campaign_status, text)\`;
- \`public.reserve_task(uuid)\`;
- \`public.submit_task(uuid, text, text)\`;
- \`public.report_task_issue(uuid, public.task_issue_category, text)\`.

The existing \`private.require_active_user()\` is reused from A.3.5. A.5.3 does not redefine that helper.

The scratch runner accepts only the loopback PostgreSQL scratch target, verifies the A.5.2 baseline and exact PostgreSQL version, and refuses hosted Supabase credentials.

No Staging or Production migration was applied. No live Auth user, campaign, participant, task, report, proof object, seed, SMTP delivery, cron/background-job activation, wallet/payment/deposit/withdrawal operation, reward settlement, Pro campaign charge or real-money operation was performed.

## 2. Non-financial function slice and access boundary

### 2.1 Active-account enforcement

The task lifecycle RPCs call the existing A.3.5 \`private.require_active_user()\` guard. A.5.3 preflight verifies that this helper exists and is not directly executable by \`authenticated\` or \`service_role\`.

### 2.2 Campaign closure helper

The exact-source \`private.close_campaign\` helper remains internal. Its scratch-only adapter changes the close analytics assignment to \`unspent_amount_at_close = null\`. Campaign status changes and reservation cancellation still occur, but no unspent monetary analytics are calculated or persisted. The A.5.2 campaign-event adapter already excludes unspent financial details from event JSON.

### 2.3 Worker RPC access

The three Worker-facing functions are explicitly revoked from \`PUBLIC\`, \`anon\`, \`authenticated\`, and \`service_role\`, then granted only to \`authenticated\`:
- \`reserve_task(uuid)\`;
- \`submit_task(uuid, text, text)\`;
- \`report_task_issue(uuid, public.task_issue_category, text)\`.

The internal \`private.close_campaign\` helper and the A.3.5 \`private.require_active_user()\` helper remain non-executable directly by API roles. All \`admin_*\` RPCs remain API-inaccessible under the A.3.6 default-deny boundary.

The extracted functions retain their source \`SECURITY DEFINER\` and empty pinned \`search_path\` contracts. The existing application flow already calls these exact RPC names; A.5.3 adds database/source verification rather than changing the user-facing task UI.

## 3. Rollback-only synthetic regression

The SQL regression test creates synthetic Auth/profile/role identities, two unpublished schema-only Pro campaigns, and task/report fixtures. All data is created inside one transaction and rolled back.

Assertions passed:
1. An advertiser cannot reserve their own campaign.
2. A Worker can reserve an available slot; the reservation is tied to that authenticated Worker.
3. A different Worker cannot submit another user's reservation.
4. Empty proof-path metadata is rejected.
5. A valid synthetic proof path can be submitted; the new Pro submission remains \`pending\`, its reward transaction reference stays NULL, and the reservation/campaign counters transition consistently.
6. A Worker can reserve and report an internal campaign issue; their own reservation is released.
7. Ten distinct reports cause campaign removal, with another Worker’s active reservation cancelled.
8. Duplicate reporting by the same Worker is rejected before the ten-report threshold is reached.
9. Campaign removal and event details contain no unspent amount, wallet or transaction data.
10. The user-facing task RPCs are executable by \`authenticated\` only; they are not executable by \`anon\` or \`service_role\`.
11. Internal helpers and all Admin RPCs remain directly API-inaccessible.
12. No wallet/ledger table, wallet-transaction function, reward settlement helper, or Storage object is created.

The synthetic proof is a database path string only. The test does not upload an image or create Storage object metadata; actual private Storage upload/download and cleanup validation remains a separate gate.

## 4. Automated execution

- GitHub Actions run [52087218855 — completed / success](https://github.com/mdleyon511-cpu/al-task/actions/runs/52087218855).
- Job: **PostgreSQL 17.12 non-financial Worker task RPC integration — success**.
- A.4 baseline replay — success; A.4 source contracts **7/7**.
- A.5.1 Phase07 Support replay — success; A.5.1 source contracts **7/7**.
- A.5.2 Phase06 campaign/task schema replay — success; A.5.2 source contracts **9/9**.
- A.5.3 Worker task RPC replay, rollback-only SQL regression and final invariants — success.
- A.5.3 source contracts — **8/8 passed**.

The workflow recorded these hashes:
- Source migration \`20261105120800_business_functions.sql\`: \`c678668c87949ce66da67424c356aafb82a5c8badd99a7d4826967cf72ef9a9f\`.
- Applied A.5.3 function slice: \`9bc051b2ab3c2c7564e69f5ef60249ff355ca64ebc952905fdd243a63245199b\`.

## 5. Final scratch invariants

All final-invariant assertions passed:
| Control | Result |
| --- | ---: |
| PostgreSQL | 17.12 |
| Public base tables | 39 |
| Public tables with RLS | 39 / 39 |
| Public RLS policies | 36 |
| Admin roles | 4 |
| Admin permissions | 49 |
| Admin role-permission links | 89 |
| Persistent Admin assignments | 0 |
| API-executable Admin RPCs | 0 |
| Authenticated-executable private helper functions | exactly 3 |
| Authenticated-executable Worker task lifecycle RPCs newly added | 3 |
| Wallet/payment/deposit/withdrawal tables | absent |
| Wallet charge/reward settlement functions | absent |
| Persisted synthetic Auth/profile/campaign/task/report/event/Storage rows | 0 |

## 6. Vercel and remaining integration work

GitHub Actions database/source validation is green. The separate Vercel status for this branch continues to report an account/team build-rate-limit failure:
[ Vercel status / build-rate-limit prompt ](https://vercel.com/mdleyon511-cpu?upgradeToPro=build-rate-limit)

No paid upgrade was made. A hosted UI preview or browser smoke check is therefore not reported as successful.

Still outside A.5.3:
- Phase02 all-in-one financial business functions, campaign launch/charge, reward settlement, deposits and withdrawals;
- Admin task review / reward credit and Admin RPC API execution;
- Phase06 Storage migration pieces that include deposit proofs, plus real private task-proof upload/download/cleanup testing;
- end-to-end hosted application testing with authenticated owner/stranger sessions;
- independent security review and A.1–A.4 owner-controlled release gates.

## 7. Conclusion

**A.5.3 non-financial Worker task lifecycle RPC scratch replay: PASS and CI-verified.**

A.5.1 now covers the finance-excluded Support stack; A.5.2 covers non-financial campaign/task schema and RLS; A.5.3 adds Worker reserve/submit/report lifecycle RPCs with a fail-closed access boundary. Together, they provide an integrated non-financial database scratch proof.

**A.5 overall remains PARTIAL** until private Storage flow, broader application integration, independent security review and owner-controlled release gates are complete. No Staging/Production migration was applied. Public Production launch and any real-participant beta remain **NO-GO**.
