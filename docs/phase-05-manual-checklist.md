# Phase 05 — Manual checklist (owner, local, after integration)

Setup: dry run → apply → apply migration to LOCAL/STAGING Supabase → add logos → `npm test`, `npm run lint`, `npm run typecheck`, `npm run build` (report any failure honestly) → `npm run dev`.

- [ ] Worker sidebar/mobile nav shows "Add Account"; it opens `/worker/accounts` inside the existing dashboard layout (no duplicate header/sidebar). Logged out → redirected to login. Advertiser mode behaves as Phase 04 requires.
- [ ] Header text, five stats (Total 20, Linked, Available, Pending Verification, Verified) match what you linked.
- [ ] Exactly 20 cards in the specified order; linked ones first, order preserved.
- [ ] Search is case-insensitive; "zzz" shows the empty state.
- [ ] Logos: all 20 present (run `node scripts\phase05-check-logos.mjs`); no emoji; placeholders where missing.
- [ ] Link dialog: empty submit errors; non-http(s) URL, wrong domain, username/URL mismatch, over-long input are rejected; no password field anywhere; confirmations required; Cancel/Escape closes and focus returns.
- [ ] Linking Instagram → card shows Pending; try again → refused (one active per network). Open two tabs and submit simultaneously → one wins.
- [ ] Details dialog: no admin notes or other users' data. Unlink asks confirmation; afterwards the slot is free and you can submit a replacement.
- [ ] In Supabase (staging), mark an account rejected via `admin_set_network_account_status` as an admin: worker sees Rejected and may relink. Confirm a worker cannot call it and cannot set Verified (try from the browser console / REST).
- [ ] History: `network_account_events` rows appear for submit / status change / unlink; a worker can read only their own and cannot insert/update/delete.
- [ ] Keyboard: Tab cycles inside a dialog; Shift+Tab; Escape; focus restored to the opener; screen-reader names on dialogs.
- [ ] 360 px and tablet widths: no horizontal scroll.
- [ ] Loading skeleton and error boundary render (throttle network / stop Supabase).
- [ ] Staging DB: `phase05-privileges.sql` → 24 PASS; real pgTAP on files 14 and 15; concurrency script → 1/11; `phase05-constraints-precheck.sql` → 0 rows.
- [ ] As admin (SQL/RPC): `admin_set_network_account_status(..., 'manual_review')` makes the verification request `manual_review` too; `admin_list_network_account_verifications()` returns `review_note`; the same call as a worker fails (42501).
- [ ] Link a YouTube handle with non-Latin letters (link only) and a Facebook `profile.php?id=` link (clear refusal). Confirm networks marked unverified in `phase-05-network-rules.md` accept your real profile links; report any false rejection.
- [ ] Link forms: Bluesky `…/profile/-bad.bsky.social`, `good-.bsky.social`, `good.123abc` refused; YouTube `/@ab`, `/@.handle`, `/@handle.` refused, `/channel/UC…` accepted; LinkedIn/Quora/Spotify `…%ZZ` refused with the percent-encoding message; GitHub `/settings`, `/login`, `/signup` refused.
- [ ] Staging: real pgTAP on file 16 (actor FK / append-only); decide on `supabase/proposed/` (Unicode duplicate identity) — OWNER DECISION REQUIRED.
- [ ] OWNER ACTION REQUIRED: add the 20 official logo SVGs.
- [ ] `git status`: only expected files; no `.env.local`; then commit and push yourself.
