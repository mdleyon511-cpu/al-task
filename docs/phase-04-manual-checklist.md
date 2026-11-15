# Phase 04 — Manual verification checklist

Prerequisite: integration applied (see `phase-04-integration.md`), `npm run dev`, and the real logo copied to `public/logos/al-task-logo.png`.
Use **two** test accounts (A and B) that both confirmed their e-mail. Tick each line only after seeing it yourself.

## Access
- [ ] Signed out, open `/worker` → redirected to `/login?next=/worker`; after login you land on `/worker`.
- [ ] Signed out, open `/advertiser` → same.
- [ ] Signed in but e-mail unconfirmed → `/resend-confirmation`.
- [ ] Login with no `next` still goes to `/account`; `/account` shows links to both panels.
- [ ] `/login?next=//evil.com` and `/login?next=https://evil.com` still land on `/account`.

## Worker dashboard
- [ ] Welcome shows your **username** (not your e-mail); without a username it says "there" and the profile card offers "Complete your profile".
- [ ] Wallet card: new account shows `$0.00` + "No funds yet".
- [ ] Today's earnings / Pending review / Paid out show `$0.00`, "Nothing waiting for review", "No withdrawals yet".
- [ ] Weekly chart shows "No earnings in the last 7 days yet." and 7 day labels.
- [ ] Recent activity shows "No wallet activity yet."
- [ ] Find Tasks and Withdraw are visibly disabled ("Soon"), cannot be clicked or focused as links.
- [ ] Profile card link goes to `/profile/setup` (incomplete) or `/profile` (complete).

## Real data (Supabase Dashboard → SQL editor, **test project/rows only**, never real user money)
- [ ] Insert a `worker_reward_credit` ledger row for account A through the Phase 02 functions/test tooling → A's wallet, today's earnings, chart and activity change; **B's dashboard does not change**.
- [ ] A submission in `pending`/`in_queue` for A → A's "Pending review" count and amount change; B's do not.
- [ ] After a withdrawal is completed for A (admin function), "Paid out" equals the completed total.
- [ ] Compare each figure against the SQL result for A. UTC day boundaries explain any difference near midnight.

## Mode switch
- [ ] Account with both roles shows a Worker | Advertiser switch; switching keeps you signed in (no login prompt) and the URL changes between `/worker` and `/advertiser`.
- [ ] Advertiser page shows the shared wallet, a disabled "Add Funds", and "Coming soon" cards; no campaign creation anywhere.
- [ ] In a **test** project, delete A's `advertiser` row from `user_roles` (SQL editor) → switch disappears, `/advertiser` redirects to `/worker`. Restore the row afterwards.
- [ ] No "Admin" option appears for any account, including one that has an admin role.

## Responsive / accessibility
- [ ] ≥ 1024 px: sidebar visible, no top bar. < 1024 px: top bar with menu button; the menu opens, Escape closes it, the dark backdrop closes it, tapping a link closes it.
- [ ] Mobile menu, keyboard only (narrow window): open it with Enter; focus is on "Close menu"; Tab / Shift+Tab cycle only through the menu's controls (switch, Dashboard, Profile, Sign out, Close) and never reach the page behind; Escape closes it and focus is back on the menu button; the same after tapping the dark backdrop or a menu link.
- [ ] Keyboard only: Tab reaches skip link, switch, nav, sign out; focus ring always visible; active item has a highlight.
- [ ] 320 px wide: no horizontal scrolling.
- [ ] Screen reader (or browser accessibility tree): chart exposes a data table; errors use `role="alert"`.

## States
- [ ] Throttle to "Offline" after load and use the browser's "Try again" on the error page; error page shows no technical text.
- [ ] Slow 3G: skeleton appears first.

## Regression (Phase 03)
- [ ] Sign up, confirm e-mail, profile setup, login, wrong-password message, resend confirmation, forgot/reset password, logout, edit profile — unchanged.

## Logo
- [ ] The sidebar and mobile bar show the original logo image exactly (shield/ribbon/monogram, text **SOCIAL MEDIA EXCHANGE**), not stretched.
