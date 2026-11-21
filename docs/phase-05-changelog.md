# Phase 05 — Changelog

## Added
- `/worker/accounts` page (+ loading and error boundaries), stats (Total / Linked / Available / Pending Verification / Verified, from real data), case-insensitive search with empty state, linked-before-unlinked ordering that preserves catalog order.
- Link dialog (username, profile URL where supported, photo/public-profile confirmations), details dialog (no admin notes), unlink dialog with confirmation.
- Centralised 20-network catalog; client + server validation (required, format, http/https only, per-network domain, length, duplicates).
- DB: `network_account_events` history (append-only, actor derived from `auth.uid()`), `admin_set_network_account_status`, constraints `una_username_length`, `una_url_length`, `una_url_scheme`, `una_username_clean` (NOT VALID), column revoke of `review_note`/`reviewed_by`.
- Tests: core, render, contract, DB-parity, browser, integrator, 57 DB checks, 12-session concurrency script.
- `scripts/phase05-integrate.mjs`, `scripts/phase05-check-logos.mjs`.

## Changed in existing files (applied by the integrator)
- `src/lib/dashboard/core/nav.ts`: one worker nav item "Add Account" (`/worker/accounts`).
- `package.json`: the `test` script also runs `tests/networks/*.test.mjs`.

## Changed in the database (migration, not executed by anything here)
- `unlink_network_account` now rejects a rejected account (`network_account_not_active`).
- `guard_network_account_update` additionally refuses `manual_review -> pending`.

## Audit pass 3 (2026-11-21)
- **URL-only validation (real defect):** link identifiers were only matched by a loose path pattern. Now: (1) strict percent-decoding (`%ZZ`, lone `%`, invalid UTF-8, or decoded control/space/`/`/`\` are REJECTED, never passed through), (2) the identity the database derives must equal the decoded identifier, (3) a network-specific identifier rule: Bluesky handles, YouTube **per path type** (`/@handle` = verified handle rule, `/channel/UC…` = channel-id shape, legacy `/c/` `/user/` = sane character set only), every other "verified" network must satisfy its username rule; unverified networks keep their permissive path shape (no invented rules). Manual usernames are checked for malformed `%` too, and username/link agreement compares decoded forms.
- **GitHub application routes:** 39 known routes (`settings`, `login`, `signup`, …; curated, **not an official list**) are refused as link and as username; compatibility for older account names is unchanged.
- **Append-only history vs actor FK (real defect, latent):** `actor_id … ON DELETE SET NULL` would run an UPDATE on an immutable row; changed to `ON DELETE RESTRICT` (a profile that appears as an actor in the history cannot be hard-deleted; consistent with Phase 02, where profiles are not hard-deleted). The append-only trigger is untouched. Test file 16. The rollback drops the table, so it needs no change.
- **Unicode duplicate identity:** audited; limitation **not** fixed in Phase 05 (needs a Phase 02 function change). Separate, unapplied proposal with rollback and tests in `supabase/proposed/`. OWNER DECISION REQUIRED.
- Contract test: actor FK must be RESTRICT; the out-of-scope word check no longer trips on GitHub's own "notifications" route name in the catalog.

## Audit pass 2 (2026-11-20)
- **Manual-review synchronization (real defect):** `admin_set_network_account_status` moved only the account to `manual_review`; the open verification request stayed `pending`, so Phase 02's `admin_review_verification` (which needs `manual_review`) would refuse it. Now the request moves in the same transaction; `reviewed_by`/`reviewed_at`/`review_note` are set only on a decision (verified/rejected), as in Phase 02. Tests: file 15.
- **Authorized Admin read RPCs:** `admin_list_network_account_verifications`, `admin_list_network_account_events` (`verification.view`, SECURITY DEFINER, `search_path=''`, never return `code_hash`); execute revoked from public/anon.
- **Privileges:** verified on real PostgreSQL (Phase 02 grants are column-level, so the revoke already worked); made independent of default privileges (table-level revoke, then the Phase 02 safe columns re-granted; events table: `revoke all` first). Real-PG script `phase05-privileges.sql`.
- **Account loading:** live accounts (pending/manual_review/verified, max 20 by the DB) are always loaded completely; only released history (rejected/unlinked, newest 200) and recent events (300, plus all events of live accounts) are bounded. Old 500-newest-rows loader could show a taken slot as free. Regression tests D8–D11 (650 rows).
- **Network rules:** each network carries `rules` (verified / partial / unverified + sources). YouTube now accepts Unicode handles (incl. percent-encoded links); Discord, Snapchat, Pinterest, Telegram, GitHub, SoundCloud, Bluesky adjusted to the official rules (removed an invented Telegram first-letter rule and unsourced minimum lengths); Bluesky links without a dot-handle were wrongly accepted (fixed); Facebook `profile.php?id=` gets a clear message. Tests N1–N15; `phase-05-network-rules.md`.
- **Integrator:** pre-existing backups are never overwritten (new original saved as `<file>.2`); `SHA256SUMS.txt` is not copied into the project; tests I12–I13 (`.env.local` never opened, script never executes SQL).
- **Logos:** OWNER ACTION REQUIRED (none included).
- Contract test updated for the new grant layout; DB-parity test also runs the real-PG privilege script.

## Defects found and fixed in earlier passes
- Focus trap counted hidden inputs as focusable (found by a real-Chromium test).
- Dialog backdrop was offset by a layout margin.
- Server Actions file had to live outside `src/app` (Phase 04 contract).
- Error mapper matched `account_not_active` inside `network_account_not_active`.
- Phase 02 guard allowed `manual_review -> pending` (found by DB-parity test).
- Integrator: a pre-existing backup could make rollback restore the wrong file (found by its own test; now saved as `<file>.2`).
