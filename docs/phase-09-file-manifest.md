# Phase 09 file manifest

`new` = added by Phase 09; `modified` = existing Phase 08 file changed (replaced only when your copy still equals the Phase 08 original). SHA-256 values are in `phase09-manifest.json` and `PHASE09_MANIFEST.sha256`.

| Status | Path | Note |
|---|---|---|
| new | `docs/phase-09-admin-guide.md` |  |
| new | `docs/phase-09-integration.md` |  |
| new | `docs/phase-09-manual-checklist.md` |  |
| new | `docs/phase-09-migration-guide.md` |  |
| new | `docs/phase-09-overview.md` |  |
| new | `docs/phase-09-test-report.md` |  |
| new | `scripts/phase09-integrate.mjs` |  |
| new | `src/app/(protected)/account/help/faq/page.tsx` |  |
| new | `src/app/(protected)/account/help/guides/[slug]/page.tsx` |  |
| new | `src/app/(protected)/account/help/guides/page.tsx` |  |
| new | `src/app/(protected)/account/help/page.tsx` |  |
| modified | `src/app/(protected)/account/page.tsx` | adds Help Center and AL Task Rules links |
| new | `src/app/(protected)/account/rules/[versionId]/page.tsx` |  |
| new | `src/app/(protected)/account/rules/acknowledgements/page.tsx` |  |
| new | `src/app/(protected)/account/rules/history/page.tsx` |  |
| new | `src/app/(protected)/account/rules/page.tsx` |  |
| new | `src/app/admin/al-task-rules/[id]/page.tsx` |  |
| new | `src/app/admin/al-task-rules/new/page.tsx` |  |
| new | `src/app/admin/al-task-rules/page.tsx` |  |
| new | `src/app/admin/al-task-rules/versions/[id]/page.tsx` |  |
| new | `src/app/admin/guides/[id]/page.tsx` |  |
| new | `src/app/admin/guides/categories/page.tsx` |  |
| new | `src/app/admin/guides/new/page.tsx` |  |
| new | `src/app/admin/guides/page.tsx` |  |
| new | `src/app/admin/guides/versions/[id]/page.tsx` |  |
| new | `src/components/content/ContentForms.tsx` |  |
| new | `src/components/content/SafeMarkdown.tsx` |  |
| new | `src/components/content/pages.tsx` |  |
| modified | `src/lib/admin/core/actions.ts` | removed the old `guide-toggle` action (the table is no longer directly writable) |
| modified | `src/lib/admin/core/sections.ts` | guides / rules sections: new summaries, no direct-edit panels |
| new | `src/lib/content/actions.ts` |  |
| new | `src/lib/content/core/flows.ts` |  |
| new | `src/lib/content/core/markdown.ts` |  |
| new | `src/lib/content/core/model.ts` |  |
| modified | `src/lib/dashboard/core/nav.ts` | adds the Help Center navigation entry |
| new | `supabase/migrations/20261215120000_phase09_guides_rules.sql` |  |
| new | `supabase/prechecks/phase09-precheck.sql` |  |
| new | `supabase/rollback/20261215120000_phase09_rollback.sql` |  |
| new | `supabase/seed/phase09_initial_content.sql` |  |
| new | `supabase/tests/database/23_phase09_guides_rules.test.sql` |  |
| new | `tests/content/core.test.mjs` |  |
| new | `tests/content/loader.mjs` |  |
| new | `tests/content/security.test.mjs` |  |
| new | `tests/content/ui.test.mjs` |  |
| new | `tests/integration-helper/phase09-backuproot.test.mjs` |  |
| new | `tests/integration-helper/phase09-integrate.test.mjs` |  |
| new | `tests/integration-helper/phase09-package-contents.test.mjs` |  |
| new | `tests/integration-helper/phase09-rollback.test.mjs` |  |
| new | `tests/integration/content-db.test.mjs` |  |
| new | `tests/integration/content-migration-db.test.mjs` |  |
| modified | `tests/notifications/security.test.mjs` | one line: `guide-toggle` removed from the list of kept admin actions (superseded by Phase 09) |
| modified | `tests/phase06/pages-contract.test.mjs` | admin-guard regex extended with the Phase 09 admin page components, plus a guard-count assertion |
| new | `tests/support/stubs/content-actions.mjs` |  |
| new | `docs/phase-09-file-manifest.md` | this file |

`package.json` is not shipped: the integrator changes only `scripts.test` (adds `tests/content/*.test.mjs`).
Not shipped: `package-lock.json`, `.env*`, `node_modules`, `.next`, `.git`, backups.
Package-level files (not copied into your project): `phase09-manifest.json`, `SHA256SUMS.txt`, `PHASE09_MANIFEST.sha256`, `PHASE09_README.md`.
