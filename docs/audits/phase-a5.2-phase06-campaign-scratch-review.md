# A.5.2 — Phase06 Finance-Excluded Campaign/Task Schema Scratch Replay

**Audit date:** 27 December 2026  
**Repository:** \`mdleyon511-cpu/al-task\`  
**Branch:** \`security/phase-a5.2-phase06-schema-2026-12-27\`  
**Base:** A.5.1 branch \`security/phase-a5-phase06-07-scratch-2026-12-27\`  
**Database:** Disposable GitHub Actions PostgreSQL 17.12 / \`al_task_a4_scratch\`  
**Decision:** **A.5.2 Phase06 non-financial campaign/task schema replay — PASS. Full Phase06/07 application integration — PARTIAL. Production/public launch — NO-GO.**

## 1. Scope and safety boundary

A.5.2 extends the previously successful A.4 and A.5.1 scratch baselines with the Phase02 campaign/task table schema and the reviewed non-financial portions of the Phase06 extension.

The migration replay ran only in an isolated GitHub Actions PostgreSQL 17.12 service. The runner verifies the exact loopback-only database identity and version, refuses hosted Supabase credentials, and requires the expected A.5.1 baseline before applying Phase06 SQL.

No Staging or Production migration was applied. No Production write, secret decryption, seed, SMTP send, cron/background-job activation, Storage object upload, wallet/payment/deposit/withdrawal operation, Pro campaign charge, reward settlement, participant invitation, or real-money action was performed.

## 2. Implemented schema and policy scope

The scratch replay adds the seven Phase02 campaign/task tables:
- \`campaigns\`
- \`campaign_targeting\`
- \`pro_campaign_details\`
- \`task_reservations\`
- \`task_submissions\`
- \`task_reviews\`
- \`task_issue_reports\`

It also applies the two non-financial Phase06 extension tables:
- \`campaign_events\` (append-only event history)
- \`network_account_screenshots\` (append-only verification evidence metadata)

The exact Phase02 campaigns/tasks grant and RLS policy section is extracted from \`20261105120900_rls_policies_grants.sql\`. It is applied with RLS enabled on every new public table. Phase06 adds the campaign event and screenshot read policies. The base support audit writer is extended to \`pro_campaign_details\` and \`task_issue_reports\`.

Authenticated users receive only the intended owner/read surfaces. Campaign direct column SELECT is narrowed to non-financial fields; authenticated users cannot directly read:
- \`budget_total\`
- \`advertiser_price_snapshot\`
- \`worker_reward_snapshot\`
- \`platform_commission_snapshot\`
- \`charge_transaction_id\`
- \`unspent_amount_at_close\`

The worker-facing task search/detail functions may return the task reward display value as task metadata; this is not a wallet transaction, balance, credit, or settlement operation. No campaign/task records persist after the rollback-only test.

## 3. Finance-excluded adaptations

The original Phase02 campaigns/task schema has two wallet-ledger foreign keys. The scratch adapter preserves the existing UUID columns as opaque references but removes the foreign-key dependency:
- \`campaigns.charge_transaction_id\` remains a NOT NULL UUID, with no \`wallet_transactions\` FK.
- \`task_submissions.reward_transaction_id\` remains a nullable UUID, with no \`wallet_transactions\` FK.

This preserves the source table shape needed for future reconciliation without fabricating a wallet ledger or transaction. The test used a disposable dummy UUID only; no ledger row or money movement occurred.

From the Phase06 extension, the scratch adapter explicitly omits:
- the \`pro_campaigns.review\` permission seed and Moderator role mapping;
- the Pro campaign request table and request/approval functions;
- the Admin dashboard RPC that reads wallets, deposits and withdrawals;
- the campaign aggregate RPC that returns worker-pool and platform-revenue amounts;
- the queued-submission Admin reward-settlement RPC, because it calls \`private.finalize_submission\` from the excluded all-in-one business-functions migration;
- direct \`service_role\` SELECT grants on campaign/evidence tables.

It also removes unspent amount from the cancelled-campaign event JSON. It retains task/campaign constraints, capacity enforcement, ownership RLS, append-only event/evidence structures, and non-settlement worker read RPCs.

All Phase06 \`admin_*\` functions are explicitly revoked from \`PUBLIC\`, \`anon\`, \`authenticated\`, and \`service_role\` after replay, keeping the A.3.6 fail-closed Admin RPC boundary. Admin functions may exist in the scratch schema, but none is API-executable.

The Phase06 Storage migration was not applied because its source also configures the \`deposit-proofs\` bucket and finance-related policies. The existing A.4 private evidence/task-proof buckets and five SELECT-only Storage policies remain unchanged. No Storage objects were uploaded.

## 4. Automated execution

- GitHub Actions run [52084144591 — completed / success](https://github.com/mdleyon511-cpu/al-task/actions/runs/52084144591).
- Job: **PostgreSQL 17.12 Phase06 campaign/task schema replay — success**.
- A.4 baseline replay — success.
- A.4 source-contract tests — **7 passed, 0 failed**.
- A.5.1 Phase07 Support replay and rollback tests — success.
- A.5.1 source-contract tests — **7 passed, 0 failed**.
- A.5.2 Phase06 scratch replay, rollback-only SQL tests and final invariants — success.
- A.5.2 source-contract tests — **9 passed, 0 failed**.

The A.5.2 runner records source and applied-SQL SHA-256 values for both the base campaign schema and the Phase06 extension adapter. Adaptations are explicit and limited to the finance dependency boundaries documented above; the repository migration source is not changed by the runner.

## 5. Synthetic regression coverage

The rollback-only SQL test creates four synthetic Auth/profile identities (one advertiser and three workers), then:
- inserts one schema-only Pro campaign with an opaque dummy charge-reference UUID;
- inserts its non-financial Pro detail metadata;
- creates two active reservations for a two-slot campaign;
- verifies that a third worker cannot reserve beyond the database capacity limit;
- verifies that the campaign launch event is recorded without unspent/ledger amounts;
- verifies that the advertiser can read safe campaign columns and their own event history;
- verifies a worker can read only their own reservation;
- verifies hidden campaign budget, price, ledger-reference and commission columns are not SELECT-accessible;
- verifies campaign/reservation/submission direct write grants are absent, and service-role direct table reads are not restored;
- verifies the Admin RPC surface is closed and the excluded finance/settlement functions do not exist.

All Auth, profile, application role, campaign, reservation, event, and Storage-related synthetic data is rolled back before final-invariant verification.

## 6. Final scratch invariants

All final-invariant assertions passed:

| Control | Result |
| --- | ---: |
| PostgreSQL | 17.12 |
| Public base tables | 39 |
| Public tables with RLS | 39 / 39 |
| Public RLS policies | 36 |
| Private Storage SELECT policies | 5 |
| Admin roles | 4 |
| Admin permissions | 49 |
| Admin role-permission links | 89 |
| Persistent Admin assignments | 0 |
| API-executable Admin RPCs | 0 |
| Authenticated-executable private helper functions | exactly 3 |
| Narrow service-only verification RPC grants | 8 |
| Wallet/payment/deposit/withdrawal tables | absent |
| Pro campaign request/charge tables and RPCs | absent |
| Persisted synthetic Auth/profile/campaign/task/event/Storage rows | 0 |

## 7. Remaining Phase06/07 integration limits

A.5.2 is a schema and non-financial policy replay, not a complete application or production rehearsal.

Still outside this slice:
- Phase02 all-in-one business-functions migration, including wallet ledger, reward settlement and campaign launch/billing functions;
- \`private.finalize_submission\` and the Admin queue reward-settlement path;
- live campaign creation, reservation/submission/review lifecycle through the application RPC layer;
- full non-financial business RPC extraction from the original mixed Phase02 function migration;
- Phase06 Storage policy integration and real object upload/download/expiry lifecycle;
- hosted Staging application smoke tests and a full database/Auth/Storage restore drill;
- independent security review and A.1–A.4 owner-controlled release gates.

The campaign/task amounts and opaque UUID reference columns remain in the internal schema because existing constraints and future application contracts refer to them. They are not granted to authenticated direct table reads, no ledger table exists in the scratch database, and no charge or settlement function was imported or executed.

## 8. Vercel status

GitHub Actions SQL/source validation is green. The separate Vercel status for this branch reports a build-rate-limit failure at the account/team level:
[ Vercel status / build-rate-limit prompt ](https://vercel.com/mdleyon511-cpu?upgradeToPro=build-rate-limit)

No paid upgrade was made. A hosted UI preview/build and browser smoke check are therefore **not** reported as successful.

## 9. Conclusion

**A.5.2 — Phase06 finance-excluded campaign/task schema replay: PASS and CI-verified.**

Combined with A.5.1, the A.4 disposable baseline now includes the Phase07 Support and the non-financial Phase06 campaign/task schema, with RLS and default-deny Admin RPCs enforced in scratch.

**A.5 overall remains PARTIAL** until the safe application RPC slice, Storage flow, wider integration, independent review and owner-controlled release gates are complete. No Staging/Production migration was applied. Public Production launch and any real-participant beta remain **NO-GO**.
