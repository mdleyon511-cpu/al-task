# Phase 08 file manifest

`new` = added by Phase 08; `modified` = existing Phase 07 file changed (replaced only when your copy still equals the Phase 07 original). SHA-256 values are in `phase08-manifest.json`, `SHA256SUMS.txt` and `PHASE08_MANIFEST.sha256`.

| Status | Path |
|---|---|
| new | `docs/phase-08-integration.md` |
| new | `docs/phase-08-vercel-cron.example.json` |
| new | `env.phase08.example` |
| new | `scripts/phase08-integrate.mjs` |
| new | `src/app/(protected)/account/notifications/page.tsx` |
| new | `src/app/(protected)/account/notifications/preferences/page.tsx` |
| modified | `src/app/(protected)/account/page.tsx` |
| new | `src/app/admin/announcements/[id]/page.tsx` |
| new | `src/app/admin/announcements/groups/[id]/page.tsx` |
| new | `src/app/admin/announcements/groups/page.tsx` |
| new | `src/app/admin/announcements/new/page.tsx` |
| new | `src/app/admin/announcements/page.tsx` |
| new | `src/app/api/cron/announcements/route.ts` |
| modified | `src/components/dashboard/DashboardShell.tsx` |
| modified | `src/components/dashboard/ModeShell.tsx` |
| new | `src/components/dashboard/NotificationBell.tsx` |
| new | `src/components/notifications/NotificationForms.tsx` |
| new | `src/components/notifications/pages.tsx` |
| modified | `src/lib/admin/core/actions.ts` |
| modified | `src/lib/admin/core/sections.ts` |
| new | `src/lib/notifications/actions.ts` |
| new | `src/lib/notifications/core/cron.ts` |
| new | `src/lib/notifications/core/flows.ts` |
| new | `src/lib/notifications/core/model.ts` |
| new | `src/lib/notifications/unread.ts` |
| new | `supabase/migrations/20261208120000_phase08_notification_enums.sql` |
| new | `supabase/migrations/20261208120100_phase08_notifications_announcements.sql` |
| new | `supabase/prechecks/phase08-precheck.sql` |
| new | `supabase/rollback/20261208120100_phase08_rollback.sql` |
| modified | `supabase/tests/database/11_service_role_and_capacity_protection.test.sql` |
| new | `supabase/tests/database/22_phase08_notifications_announcements.test.sql` |
| new | `tests/integration-helper/phase08-backuproot.test.mjs` |
| new | `tests/integration-helper/phase08-integrate.test.mjs` |
| new | `tests/integration-helper/phase08-package-contents.test.mjs` |
| new | `tests/integration-helper/phase08-rollback.test.mjs` |
| new | `tests/integration/notifications-db.test.mjs` |
| new | `tests/notifications/core.test.mjs` |
| new | `tests/notifications/loader.mjs` |
| new | `tests/notifications/security.test.mjs` |
| new | `tests/notifications/ui.test.mjs` |
| modified | `tests/phase06/pages-contract.test.mjs` |
| new | `tests/support/stubs/notification-actions.mjs` |
| new | `docs/phase-08-file-manifest.md` |

Not shipped: package.json / package-lock.json (the integrator edits only `scripts.test`), `.env*`, `node_modules`, `.next`, `.git`.
Package-level documents (not copied into your project): `README.md`, `PHASE08_README.md`, `PHASE08_TEST_REPORT.md`, `PHASE08_MIGRATION_GUIDE.md`, `PHASE08_MANIFEST.sha256`.
