# Phase 06 changelog

## Added
- DB: `20261124120000_phase06_tasks_campaigns_admin.sql` (verification pipeline functions, task/campaign/wallet RPCs, Pro approval, admin RPCs, evidence tables, audit), `20261124120100_phase06_canonical_identifier.sql` (Facebook id, Bluesky DID, YouTube Unicode), `20261124120200_phase06_storage.sql` (private buckets `network-evidence`, `task-proofs`, `deposit-proofs`, owner-scoped policies). Rollbacks in `supabase/rollback/`. Precheck `supabase/prechecks/phase06-precheck.sql`. Seeds: required services (idempotent), optional services (PROPOSED, disabled), admin provisioning TEMPLATE.
- Pricing core (integers only), verification core/adapters/OCR/pipeline, tasks/campaigns/wallet/admin cores.
- Pages: `/worker/tasks`, `/worker/tasks/[id]`, `/worker/my-tasks`, `/worker/withdraw`, `/worker/accounts/verify/[id]`, `/advertiser/campaigns`, `/new`, `/[id]`, `/advertiser/pro`, `/advertiser/add-funds`, `/admin`, `/admin/<22 sections>`, `/admin/account-verification/[id]`, `/admin/evidence`.
- Tests: DB 17–20, pricing, verification, phase06 cores/page contract, admin core/db/evidence, PostgreSQL concurrency, integration helper.
- `scripts/phase06-integrate.mjs`.

## Changed
- `src/proxy.ts`: `/admin` is protected (still re-checked on the server).
- `src/lib/dashboard/core/nav.ts`: Find Tasks, My Tasks, Withdraw, Campaigns, Pro Campaigns, Add Funds are real links.
- Dashboard home pages: real links instead of disabled buttons; Account details dialog links to “Verify this account”.
- `src/lib/networks/core/{validation,catalog}.ts`: Facebook `profile.php?id=`, Bluesky `did:plc:`.
- DB tests 11 and 15 updated for the new privileges.
- Phase 04 dashboard tests updated (nav now has real links; contract test still guards the Phase 04 files). Phase 04 helper tests moved to `tests/integration-helper/`.
- `package.json` scripts only: `test` includes the new suites, `test:integration-helper` added. **No dependency changes; `package-lock.json` untouched.**

## Not changed
Phase 01–05 behaviour, the AL Task logo, Production data.
