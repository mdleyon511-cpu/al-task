# Phase 03 changelog

## Final two fixes (`al-task-phase03-auth-final-v2.zip`)
- **CAPTCHA null-IP bucket:** `/api/captcha` no longer builds `captcha:null`. New pure `limitCaptchaIssue()` (`core/captcha-limit.ts`) applies the 30/10 min per-IP limit only for a trusted, valid IP; with no trusted IP there is no per-IP limit and no shared bucket. No instance-wide ceiling was added (it would let one client block everybody). Documented that per-IP CAPTCHA limiting needs a trusted platform header. Checked that no other flow can create a null/unknown key.
- **Integration script:** rewritten as Phase A (read-only plan incl. all conflicts) then Phase B (apply only if zero blocking conflicts). With any conflict nothing is copied or edited and no `.bak` is created (the old script copied files before it finished detecting conflicts). Missing dependencies, invalid/unsuitable `package.json`/`tsconfig.json` and any other `proxy.ts` location are now blocking; CRLF/BOM preserved; Windows-style paths (spaces) tested.
- **Tests:** Node tests 65 → 83 (6 CAPTCHA-limit, 1 null-IP-across-all-flows regression, 11 integration-script regression tests).
- Unchanged: ProfileForm, login handling, email verification, password reset, CAPTCHA encryption and replay store (still process-local), redirect validation, RLS, Supabase flows.

## Final audit fix (`al-task-phase03-auth-final.zip`)
- **Profile form:** removed the success-time `key` remount; server returns `values` + `saved` baseline; completion uses `saved`; revalidation on success. Regression tests added (flow level).
- **Login enumeration:** `email_not_confirmed` (and every other credential failure) now returns one generic message; tests updated; new `/resend-confirmation` flow (neutral, cooldown, rate-limited).
- **CAPTCHA store:** never evicts an unexpired nonce; fails closed (`unavailable`) when full; expired entries purged; consumption on every attempt tested; docs no longer imply global strictness.
- **Canonical site URL:** new pure `resolveSiteUrl()`; production requires a clean https `NEXT_PUBLIC_SITE_URL`; headers never trusted in production; fail-closed.
- **Verified-email guard:** profile pages and `saveProfileAction` use `getUser()` and require a confirmed email; unverified users go to `/resend-confirmation` (avoids a redirect loop with the proxy).
- **Rate limiting:** `X-Forwarded-For` no longer trusted; `TRUSTED_IP_HEADER` opt-in; per-address limits added; documented as best-effort and per instance.
- **UI:** CAPTCHA field resets per challenge; Cooldown has no render-time state updates.
- **Integration:** `scripts/phase03-integrate.mjs` (dry-run/apply, never overwrites, merges `test` script, `allowImportingTsExtensions`, env docs); the ZIP no longer contains `package.json`, `tsconfig.json` or `.env.example`; `docs/phase-03-integration.md`.
- **Tests:** Node tests 44 → 65 (stable over 60 consecutive runs); a flaky assertion in my earlier CAPTCHA test was found and fixed. pgTAP unchanged (test 13, 24 assertions).

## Initial Phase 03 patch
Sign up/confirm/login/logout/forgot/reset, CAPTCHA, `src/proxy.ts`, profile onboarding, `/account`, tests, docs. One real open-redirect bypass (`/account/../..//evil`) was found by tests and fixed.

## Not changed
Phase 01 files, Phase 02 migrations/policies, Supabase project settings, dependencies, `package-lock.json`, `.env.local`.
