# Phase 07 changelog
## Added
- Support for Worker and Advertiser: list (views, search, filters, pagination), create (6 categories, private image attachments), details (conversation, history, attachments, reply, close).
- Admin Support Tickets section (`/admin/support-tickets`): list, filters, unresolved/stale/urgent/unassigned views, detail, public reply, internal notes, status, priority, assignment, reopen, audit history.
- Database: statuses In Progress / Waiting for User / Resolved; ticket number, category, description, priority, assignment, idempotency keys; internal notes, attachments, events tables; 15 audited functions; 6 permissions; private bucket `support-attachments`.
- Protected download route `/support-download`.
- Tests: 92 database assertions, 12 core, 12 security/static, 6 UI, 8 concurrency/real-database, 18 integrator, 4 package-contents, 26 rollback regression tests.
## Changed (existing files)
- `src/lib/dashboard/core/nav.ts`, `src/components/dashboard/Icons.tsx`: Support entry for both modes.
- `src/lib/admin/core/sections.ts`: Support section is now operational (the "later phase" note is removed).
- `tests/dashboard/contract.test.mjs`, `tests/phase06/pages-contract.test.mjs`: Support routes recognised (the assertions are otherwise unchanged; the Admin gate check now also accepts the delegating Support pages and additionally checks that the delegate calls `requireAdmin`).
- `package.json`: only `scripts.test` (adds `tests/support/*.test.mjs`).
- Phase 02 behaviour: browsers can no longer write the support tables directly (replaced by the audited functions); the message trigger no longer forces `answered`/`open`.
## Fixed (integration script only)
- `scripts/phase07-integrate.mjs --rollback` could overwrite files and `package.json` that you changed after `--apply` (it restored them without comparing hashes) and could roll back only some of the files. Rollback now verifies every file, backup, path and the project identity against the hashes recorded by `--apply` and refuses the WHOLE rollback, changing nothing, if any file differs. Details: `docs/phase-07-integration.md`. New: `--rollback --check` (read-only), transaction format 2 (`rollback.json` with hashes and a checksum), an apply with nothing to change no longer creates an empty transaction, a new apply is refused while a transaction is unfinished, stricter Windows path rules (no `:` streams, reserved device names, trailing dot/space). `tests/integration-helper/phase07-integrate.test.mjs` test H11 was revised, because it had accepted the partial rollback that is now the defect (its comment explains this); all other existing tests are unchanged.
- No application file, migration or database test was changed.
