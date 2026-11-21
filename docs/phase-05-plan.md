# Phase 05 — Network Account Management: Plan

Scope: the Add Account page inside the Phase 04 worker dashboard (`/worker/accounts`), the 20-network catalog, link / details / unlink flows, one-active-account-per-network enforcement, account history. Out of scope (not built): Find Tasks, reservations, submissions, review, campaigns, wallet/payments/withdrawals, admin UI (Phase 15), notifications, analytics.

## Layers
1. **Database** (`supabase/migrations/20261117120000_phase05_network_account_management.sql`, rollback beside it). Builds on Phase 02 (partial unique index `una_one_live_per_user_network`, guard triggers, `submit_network_account`, `unlink_network_account`). Adds the append-only history table `network_account_events`, DB input checks, the admin RPC `admin_set_network_account_status`, a column revoke hiding admin notes from workers, and one tightened guard rule.
2. **Core (framework-free, `src/lib/networks/core`)**: catalog (20 networks, fixed order), validation, status rules, view model, data loaders, link/unlink flows.
3. **Server Actions** (`src/lib/networks/actions.ts`): user comes from `supabase.auth.getUser()`; only allow-listed form keys are read; only the two RPCs are called.
4. **UI** (`src/components/networks`, `src/app/(dashboard)/worker/accounts`): reuses the Phase 04 layout; accessible modal (focus trap, Escape, focus restore).

## Business rules (unchanged from the spec / Phase 02)
Pending, Manual Review and Verified reserve the slot; Rejected and Unlinked release it; history is kept, rows are never physically deleted. Workers can only unlink their own account; only an admin/trusted server path changes verification. A URL is never proof of ownership. No passwords, recovery/2FA codes or cookies are ever requested.

## Decisions to review
- Catalog name for network 4 is **"X (Twitter)"** (matches the Phase 02 seed) while the spec writes "X/Twitter".
- Phase 05 tightens the Phase 02 guard: `manual_review -> pending` is now refused.
- `review_note` / `reviewed_by` on `network_account_verification_requests` are no longer SELECT-able by `authenticated` (workers must not read admin notes). Phase 15 admin screens must read them via a server/admin path or a dedicated RPC.
- New CHECK constraints are `NOT VALID` (existing rows are not re-checked; new/updated rows are). Validate later after reviewing old data.
- Per-network username/link rules: 7 networks verified against official pages, 2 partially, 11 **unverified** (see `phase-05-network-rules.md`; unverified rules only guard against typos and look-alike hosts).
- **Logos: OWNER ACTION REQUIRED.** None of the 20 official logo files is included (trademarks; official unmodified assets could not be obtained and documented here). Neutral placeholders are shown. See `public/logos/networks/README.md`.
- **Display name of network 4:** the catalog shows `X (Twitter)` (the Phase 02 seed name; slug `x-twitter` unchanged, no seed or data change). The specification's `X/Twitter` is a search alias, so typing it finds the network. Changing the visible label later is a one-line catalog edit plus the seed.
- **NOT VALID constraints:** `una_username_length`, `una_url_length`, `una_url_scheme`, `una_username_clean` are `NOT VALID`: enforced for new/changed rows, existing rows were NOT checked against production (none available to me). Run `supabase/tests/manual/phase05-constraints-precheck.sql` on staging/production (read-only); if it returns 0 rows, `VALIDATE CONSTRAINT` is safe — a later owner step.
- New admin read RPCs `admin_list_network_account_verifications` / `admin_list_network_account_events` (permission `verification.view`) are the only way to read `review_note`, `reviewed_by`, `actor_id`; no Admin UI is built (Phase 15).

## Audit pass 3 decisions
- **History actor FK = `ON DELETE RESTRICT`.** A referential `SET NULL` is an UPDATE and the append-only trigger (kept) refuses it, so a profile that acted in the history cannot be hard-deleted. Chosen over "no FK" because it keeps referential integrity and matches Phase 02 (profiles are never hard-deleted; wallets and admin logs already restrict). An account-deletion/anonymisation process, if ever required, must be a separate, explicit, audited design — Phase 05 provides no history-mutation path.
- **Unicode identity limitation:** OWNER DECISION REQUIRED (see `phase-05-network-rules.md`); proposal in `supabase/proposed/`, not part of the migration chain.
- **URL-only validation** applies the same network rules as typed usernames (`phase-05-network-rules.md`).
- **GitHub reserved routes** are a curated list (not official).
