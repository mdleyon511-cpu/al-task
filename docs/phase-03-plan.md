# Phase 03 — Design notes (Authentication & Account Onboarding) — final audit revision

Scope: email/password sign-up, confirmation, login, logout, forgot/reset password, resend confirmation, arithmetic CAPTCHA, Proxy session refresh, route protection, profile onboarding, minimal `/account` landing. Nothing from Phase 04+.

## Starting conditions
The Phase 01 `src/` tree was not available. Auth helpers therefore live in `src/lib/auth/` and the patch ships no layout, CSS or home page. See `phase-03-integration.md` for merging, and `scripts/phase03-integrate.mjs` which merges config without overwriting. The npm registry was blocked in the build environment, so lint/typecheck/build were never run.

## Decisions
| Topic | Decision |
|---|---|
| Profile/role/wallet creation | Only by Phase 02 `private.handle_new_user()`. Sign-up sends email + password only (no metadata). |
| Email flow | `/auth/confirm` with `verifyOtp({token_hash,type})`; PKCE `code` exchange also accepted. Recovery always lands on `/reset-password`. |
| Redirects | `safeNextPath()` allow-list (`/account`, `/profile`), rejects `//`, `\`, dot/empty segments, control chars, encoded forms. |
| Session | `src/proxy.ts` refreshes tokens, uses `getClaims()`. **Every protected page and the profile Server Action use `getUser()`** (Auth-server confirmed) and require a confirmed email; RLS stays the final data boundary. |
| Login responses | Wrong password, unknown address and **unconfirmed address return the identical generic message** (see below). |
| Resend confirmation | `/resend-confirmation`; neutral response, 60 s per-address cooldown, IP limit when a trusted IP exists; Supabase errors hidden. |
| Password policy | 8–72 chars, ≥1 letter and ≥1 number locally; Supabase's own policy still applies (`weak_password` is mapped). |
| Terms checkbox | None: no approved legal text exists. |
| Avatar | No upload; initials placeholder (Storage policies are a later task). |
| Next.js 16 `cacheComponents` | Pages are static shells; request-bound reads sit inside `<Suspense>`. |

## Login enumeration
`loginFlow` returns one message for `invalid_credentials`, `email_not_confirmed`, `user_not_found` and any other error: *"Invalid email or password. If you have just registered, confirm your email first (you can request a new confirmation link)."* The login page links to `/resend-confirmation`. Only provider rate-limit (429) gets a distinct "too many attempts" text, which says nothing about the account. Sign-up and forgot-password keep their neutral responses. Caveat: response *timing* and Supabase's own behaviour are outside this layer's control.

## CAPTCHA
- `GET /api/captcha` returns only the question; `{answer, expiry, nonce}` is sealed with AES-256-GCM (key = SHA-256 of server-only `CAPTCHA_SECRET`) in a 5-minute **HttpOnly** cookie.
- Verification is server-side, constant-time, and **consumes the challenge on every attempt that reaches the answer check** (wrong, malformed or empty answers included), so one challenge allows one guess. The cookie is deleted after each attempt. Invalid forms do not consume it.
- The consumed-nonce store never evicts an unexpired nonce. When it is full of live entries it **fails closed**: verification returns `unavailable`, sign-up shows "temporarily unavailable", nothing is accepted. Expired entries are purged to make room.
- **Not globally strict one-use.** The store is process-local; other server instances do not share it, so a captured cookie could be replayed once per instance within 5 minutes. **A persistent shared store (database/Redis) is required before a multi-instance production deployment.** No public database-write endpoint was added to work around this. CAPTCHA remains supplementary to Supabase Auth's own rate limits and sign-up protections.

## Canonical email redirect URL
`resolveSiteUrl()` (pure, tested): in **production** the origin comes only from `NEXT_PUBLIC_SITE_URL`, parsed with `URL`, https only, no credentials/path/query/fragment; if missing or invalid the action fails closed with a generic error (server log names the missing setting). Request headers (`Host`, `X-Forwarded-*`) are never used in production. Development: configured URL, else a loopback `Host` (`localhost`/`127.0.0.1[:port]`), else `http://localhost:3000`. Supabase's redirect allow-list still applies.

## Rate-limit trust model
All limiters are **best-effort, in-memory, per server instance** — not distributed. `clientIp()` does not trust `X-Forwarded-For`. It returns an IP only if the operator sets `TRUSTED_IP_HEADER` to a header the hosting platform guarantees (and the value is a valid IP); otherwise it returns `null`.

**`null` never becomes a shared bucket.** Per-IP limits (login, sign-up, forgot/resend/reset password, **CAPTCHA issuance**) are applied **only when a trusted IP exists**. Without one they are skipped entirely — a single "unknown" bucket would let one visitor lock every other visitor out. In that mode only per-address limits apply (login 10/min, sign-up 3/10 min, resend/forgot 1/min + cooldown). Therefore **per-IP CAPTCHA limiting (30 challenges / 10 min / IP) requires a trusted hosting-platform header**; without it CAPTCHA issuance is unlimited at this layer. That is acceptable here because issuing a challenge is cheap and stores nothing on the server (the consumed-nonce store is written only when an answer is verified), and no instance-wide "emergency ceiling" was added because any shared ceiling can be exhausted by one client to deny service to everyone. If you need abuse protection without a trusted IP, put it at the platform/CDN edge (WAF/rate rules) and keep Supabase Auth's own rate limits enabled. Consequence worth knowing: an attacker can still burn a victim's per-address login allowance for up to a minute.

## Profile form behaviour
No remount. The Server Action returns `values` (what the form should display) and `saved` (baseline of what is stored), carried through `useActionState`'s previous state. Success → normalised stored values become both; validation/DB error → the user's typed values are kept and `saved` is unchanged; completion % is computed from `saved`. After success the action revalidates `/account` and `/profile`; a refresh reloads from the database. The browser-supplied baseline is display-only and sanitised to the 11 known keys; it is never written to the database.

## Profile email-verification guard
`requireVerifiedUser()` (uses `getUser()`) protects `/account`, `/profile`, `/profile/setup`; unverified sessions go to `/resend-confirmation` (not `/login`, which the proxy would bounce back — loop avoided). `saveProfileAction` uses `getUser()` and `updateProfileFlow` refuses unless `email_confirmed_at` is set. The database RLS policy itself does not check email confirmation (Phase 02 unchanged); with Supabase "Confirm email" ON an unconfirmed address has no session at all, so this is defence in depth in the app layer.

## UI review (code review only — not run in a browser)
CAPTCHA input is remounted empty for every fresh challenge (`key`). `Cooldown` no longer updates state during render: it is mounted with `key={response.stamp}` and counts down in an effect timer. Password show/hide, `useFormStatus` disabled/"loading" buttons, email preserved after errors, passwords cleared. No nested forms (logout is its own form on `/account`).
