# Phase 05 — File manifest

SHA-256 of every file is in `SHA256SUMS.txt` at the ZIP root (not copied into the project by the integrator).

| Status | Path |
|---|---|
| NEW | `public/logos/networks/README.md` |
| NEW | `scripts/phase05-check-logos.mjs` |
| NEW | `scripts/phase05-integrate.mjs` |
| NEW | `src/app/(dashboard)/worker/accounts/error.tsx` |
| NEW | `src/app/(dashboard)/worker/accounts/loading.tsx` |
| NEW | `src/app/(dashboard)/worker/accounts/page.tsx` |
| NEW | `src/components/networks/AddAccountView.tsx` |
| NEW | `src/components/networks/DetailsDialog.tsx` |
| NEW | `src/components/networks/LinkDialog.tsx` |
| NEW | `src/components/networks/Modal.tsx` |
| NEW | `src/components/networks/NetworkLogo.tsx` |
| NEW | `src/components/networks/StatusBadge.tsx` |
| NEW | `src/components/networks/UnlinkDialog.tsx` |
| NEW | `src/lib/networks/actions.ts` |
| NEW | `src/lib/networks/core/catalog.ts` |
| NEW | `src/lib/networks/core/data.ts` |
| NEW | `src/lib/networks/core/flows.ts` |
| NEW | `src/lib/networks/core/model.ts` |
| NEW | `src/lib/networks/core/status.ts` |
| NEW | `src/lib/networks/core/validation.ts` |
| NEW | `supabase/migrations/20261117120000_phase05_network_account_management.sql` |
| NEW | `supabase/proposed/20261117130000_PROPOSED_canonical_percent_decoding.rollback.sql` |
| NEW | `supabase/proposed/20261117130000_PROPOSED_canonical_percent_decoding.sql` |
| NEW | `supabase/proposed/tests/run-proposed-check.sh` |
| NEW | `supabase/rollback/20261117120000_phase05_rollback.sql` |
| NEW | `supabase/tests/database/14_phase05_network_account_management.test.sql` |
| NEW | `supabase/tests/database/15_phase05_verification_sync_and_privileges.test.sql` |
| NEW | `supabase/tests/database/16_phase05_audit_actor_retention.test.sql` |
| NEW | `supabase/tests/manual/phase05-concurrency.sh` |
| NEW | `supabase/tests/manual/phase05-constraints-precheck.sql` |
| NEW | `supabase/tests/manual/phase05-privileges.sql` |
| NEW | `supabase/tests/manual/phase05-unicode-identity-limitation.test.sql` |
| NEW | `tests/networks/browser/actions-stub.js` |
| NEW | `tests/networks/browser/add-account.browser.test.mjs` |
| NEW | `tests/networks/browser/harness.jsx` |
| NEW | `tests/networks/catalog.test.mjs` |
| NEW | `tests/networks/contract.test.mjs` |
| NEW | `tests/networks/data.test.mjs` |
| NEW | `tests/networks/db-parity.test.mjs` |
| NEW | `tests/networks/flows.test.mjs` |
| NEW | `tests/networks/helpers.mjs` |
| NEW | `tests/networks/integrate-script.test.mjs` |
| NEW | `tests/networks/loader.mjs` |
| NEW | `tests/networks/network-rules.test.mjs` |
| NEW | `tests/networks/render.test.mjs` |
| NEW | `tests/networks/status-model.test.mjs` |
| NEW | `tests/networks/stubs/account-actions.mjs` |
| NEW | `tests/networks/stubs/actions.mjs` |
| NEW | `tests/networks/stubs/link.mjs` |
| NEW | `tests/networks/stubs/navigation.mjs` |
| NEW | `tests/networks/validation.test.mjs` |
| NEW | `docs/phase-05-changelog.md` |
| NEW | `docs/phase-05-file-manifest.md` |
| NEW | `docs/phase-05-integration.md` |
| NEW | `docs/phase-05-manual-checklist.md` |
| NEW | `docs/phase-05-network-rules.md` |
| NEW | `docs/phase-05-plan.md` |
| NEW | `docs/phase-05-test-report.md` |
| MODIFIED (by integrator) | `src/lib/dashboard/core/nav.ts` — one nav item |
| MODIFIED (by integrator) | `package.json` — `test` script only |

`supabase/proposed/**` is copied for review but is NOT a migration (not applied by anything). Not included: .env.local, secrets, node_modules, .next, .git, the 20 network logos (OWNER ACTION REQUIRED).
