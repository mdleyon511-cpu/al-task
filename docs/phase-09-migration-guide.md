# Phase 09 — database migration guide

Migration: `supabase/migrations/20261215120000_phase09_guides_rules.sql`. It is later than every Phase 02–08 migration and changes none of them.

**Never run this first on Production.** Use a scratch database, a Supabase branch, or a restored backup. Nothing in this package applies it for you, and nothing in it contains a password or key.

## What it does

* Adds the tables `guide_versions` and `rule_acknowledgements` (both append-only).
* Adds columns to `guides` (`current_version`, `last_published_at`, …), `platform_rule_versions` (`status`, `change_summary`, `is_important`, `effective_at`, `revision`, …) and `announcements` (`link_destination`, `source_rule_version_id`, unique).
* Revokes direct writes to the four Phase 02 content tables; all writes go through 26 audited functions with an empty `search_path`. Read functions for users are `SECURITY INVOKER`, so row-level security still applies.
* Adds nine permissions (`guides.create`, `guides.edit`, `guides.publish`, `guides.archive`, `guides.categories`, `rules.create`, `rules.edit`, `rules.publish`, `rules.acknowledgements`) and grants them **only** to roles that already hold `guides.manage` / `rules.manage`.
* Replaces the Phase 08 announcement batch function so a rule announcement can carry its `/account/rules/<versionId>` destination.

### Legacy rule versions (the one exception to immutability)

Phase 02 makes a published rule version immutable with a trigger. Phase 09 must give already-published rows a `status` and an `effective_at`. It does this **without disabling the trigger**: the migration replaces the trigger *function* with one that has exactly one extra allowance — a published row whose `status` is still NULL may become `status = 'published'`, `effective_at = published_at`, provided every other column (id, rule, version number, title, content, published flag/time, creator, created time) is unchanged. After the backfill `status` is `NOT NULL`, so that branch cannot be reached again. Updating a published version's content, status or effective date, or deleting it, is rejected afterwards. This was tested on a database with legacy published rules (content hash identical before, after migration, after rollback and after re-apply). The rollback restores the original Phase 02 function exactly.

## Order

1. **Back up** (Supabase dashboard backup, or `pg_dump` of your own choosing). The package contains no backup command with credentials.
2. Run `supabase/prechecks/phase09-precheck.sql` (read-only). Every `blocking` row must show `ok = true`. A failing check names the problem (for example a legacy guide whose text contains a raw HTML tag, which the new safety rule would reject — fix the text first).
3. Apply the migration with the Supabase CLI against the **scratch/branch** project, or with `psql -1 -f …` against a scratch database. The file has no `BEGIN/COMMIT` (project convention); the CLI wraps each file in a transaction, and `psql -1` does the same. Plain `psql -f` without `-1` is **not** atomic — do not use it.
4. Run the precheck again: checks 3 and 11 (“Phase 09 not yet applied”, “announcement link columns absent”) now correctly report applied.
5. Run `supabase/tests/database/23_phase09_guides_rules.test.sql` on the scratch database with your pgTAP/runner setup. (The author ran it with a small custom runner, not real pgTAP — see the test report.)
6. Only after step 5 passes and you are satisfied, repeat on the real project using your normal, reviewed procedure.

## Optional seed

`supabase/seed/phase09_initial_content.sql` is **not** part of the migration and not a root `seed.sql`. It adds 6 categories, 8 guides, 9 FAQ entries (published) and one rule set `al-task-rules` containing a **draft** version marked “DRAFT for owner review”. It publishes no rule, announcement or notification, and re-running it changes nothing (`on conflict do nothing`). Review the wording before publishing; two statements are marked as proposed (see the admin guide).

## Rollback

`supabase/rollback/20261215120000_phase09_rollback.sql` — one transaction, no force option, run by hand only.

* **Removed (data loss):** guide version history, all rule acknowledgements, the Phase 09 columns, the 26 functions, the nine permissions.
* **Kept:** every category, guide, rule set and rule version row; every announcement and notification; audit logs. A rule-change announcement remains as an ordinary announcement; delivered notifications keep their text, and a stored `/account/rules/<id>` destination stays as plain text (the page will no longer exist after the code is removed).
* Restores the Phase 02 trigger function, policies and grants, and the Phase 08 batch function.
* Does not touch Phase 02–08 data beyond those objects. After rollback also run the integrator’s `--rollback` (or `git restore`) so the application code matches the schema.
* A rollback → re-apply cycle was tested; published rule content is byte-identical.
