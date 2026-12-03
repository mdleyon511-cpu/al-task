# Phase 07 file manifest

`new` = added by Phase 07; `modified` = existing Phase 06 file changed (replaced only when your copy still equals the Phase 06 original). SHA-256 values are in `phase07-manifest.json` and `SHA256SUMS.txt`.

| Status | Path |
|---|---|
| new | `docs/phase-07-README.md` |
| new | `docs/phase-07-changelog.md` |
| new | `docs/phase-07-database.md` |
| new | `docs/phase-07-integration.md` |
| new | `docs/phase-07-manual-checklist.md` |
| new | `docs/phase-07-plan.md` |
| new | `docs/phase-07-report.md` |
| new | `docs/phase-07-security.md` |
| new | `docs/phase-07-test-report.md` |
| new | `scripts/phase07-integrate.mjs` |
| new | `src/app/(dashboard)/advertiser/support/[id]/page.tsx` |
| new | `src/app/(dashboard)/advertiser/support/new/page.tsx` |
| new | `src/app/(dashboard)/advertiser/support/page.tsx` |
| new | `src/app/(dashboard)/worker/support/[id]/page.tsx` |
| new | `src/app/(dashboard)/worker/support/new/page.tsx` |
| new | `src/app/(dashboard)/worker/support/page.tsx` |
| new | `src/app/admin/support-tickets/[id]/page.tsx` |
| new | `src/app/admin/support-tickets/page.tsx` |
| new | `src/app/support-download/route.ts` |
| modified | `src/components/dashboard/Icons.tsx` |
| new | `src/components/support/SupportForms.tsx` |
| new | `src/components/support/SupportViews.tsx` |
| new | `src/components/support/pages.tsx` |
| modified | `src/lib/admin/core/sections.ts` |
| modified | `src/lib/dashboard/core/nav.ts` |
| new | `src/lib/support/actions.ts` |
| new | `src/lib/support/core/attachments.ts` |
| new | `src/lib/support/core/flows.ts` |
| new | `src/lib/support/core/format.ts` |
| new | `src/lib/support/core/model.ts` |
| new | `src/lib/support/core/transitions.ts` |
| new | `src/lib/support/server.ts` |
| new | `supabase/migrations/20261201120000_phase07_support_status_enum.sql` |
| new | `supabase/migrations/20261201120100_phase07_support_helpdesk.sql` |
| new | `supabase/migrations/20261201120200_phase07_support_storage.sql` |
| new | `supabase/prechecks/phase07-precheck.sql` |
| new | `supabase/rollback/20261201120000_phase07_rollback.sql` |
| new | `supabase/tests/database/21_phase07_support_helpdesk.test.sql` |
| modified | `tests/dashboard/contract.test.mjs` |
| new | `tests/integration-helper/phase07-integrate.test.mjs` |
| new | `tests/integration-helper/phase07-package-contents.test.mjs` |
| new | `tests/integration-helper/phase07-rollback.test.mjs` |
| new | `tests/integration/support-db.test.mjs` |
| modified | `tests/phase06/pages-contract.test.mjs` |
| new | `tests/support/core.test.mjs` |
| new | `tests/support/loader.mjs` |
| new | `tests/support/security.test.mjs` |
| new | `tests/support/stubs/link.mjs` |
| new | `tests/support/stubs/navigation.mjs` |
| new | `tests/support/stubs/support-actions.mjs` |
| new | `tests/support/ui.test.mjs` |

Not shipped: package.json / package-lock.json (the integrator edits only `scripts.test`), `.env*`, `node_modules`, `.next`, `.git`.
