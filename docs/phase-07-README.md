# AL Task Phase 07 — Support Ticket & Help Desk (package overview)

What this package adds: the Support experience for Worker and Advertiser, the operational Support Tickets section of the Admin panel, the database layer behind it (3 migrations, rollback, precheck), a protected attachment download route, tests, and a conflict-safe integrator.

Start here: `docs/phase-07-integration.md` (dry run → apply → rollback). Then `docs/phase-07-plan.md` (decisions), `-database.md`, `-security.md`, `-manual-checklist.md`, `-test-report.md`, `-report.md`, `-changelog.md`, `-file-manifest.md`.

Package layout: payload files at their project-relative paths + `phase07-manifest.json` (path, SHA-256, new/modified, Phase 06 base hash) + `SHA256SUMS.txt`. Nothing here modifies your repository until you run the integrator with `--apply`.

Quick commands (CMD): `node <package>\scripts\phase07-integrate.mjs --root C:\al-task` (dry run) · add `--apply` · `--rollback`.
Status: implementation complete; locally verified on a scratch database; **not** applied to Production; lint, typecheck and build must still be run by you (NOT RUN in the build sandbox).
