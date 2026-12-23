# Phase 15.2 — Authentication & Account Security Emails

## Scope

Builds on Phase 15.1's server-side email transport and existing Supabase Auth flows. Adds branded Auth templates, six-digit OTP entry for signup confirmation and password recovery, and account-change notification templates.

Supabase Auth remains authoritative for identity, OTP issuance, one-time use, session creation, password recovery and token expiry. AL Task does not create or store confirmation or recovery tokens.

## Application changes

- `/confirm-signup` accepts the account email and six-digit code from the confirmation message.
- `/recover-password` verifies the recovery code, then continues to the existing protected `/reset-password` flow.
- Verification runs in a server action with the request-bound Supabase client. The resulting session is stored through existing server-managed auth cookies.
- OTP attempts have per-IP and per-address throttling; Supabase Auth also enforces token-verification limits.
- Invalid and expired codes receive the same generic response. Codes are not returned in action state or logs.
- Existing CAPTCHA, signup/resend limits, safe redirects, PKCE callback support and password-update checks remain in place.

## Why use a code

Some email security scanners automatically open links before the account owner does. A direct one-time confirmation URL can be consumed by a scanner. These templates display Supabase's `{{ .Token }}` and link to an ordinary AL Task page. Opening the page does not verify an account or complete a recovery request; the user must enter the code.

## Repository templates

| Supabase Auth template | File |
| --- | --- |
| Confirm signup | `supabase/templates/confirmation.html` |
| Password recovery | `supabase/templates/recovery.html` |
| Password changed notification | `supabase/templates/password_changed_notification.html` |
| Email changed notification | `supabase/templates/email_changed_notification.html` |

Local Supabase config enables email confirmation, six-digit codes with ten-minute expiry and a 60-second resend interval, and loads all four templates.

## Hosted Supabase setup — owner action required

Hosted Auth settings and SMTP credentials are project-level settings; they are not changed by a database migration or a Next.js deployment. After the separate Supabase Auth SMTP is configured, an owner should:

1. Open **Authentication → Providers → Email**. Keep email signups enabled and turn **Confirm email** on. Set OTP length to 6 and expiry to 600 seconds.
2. Open **Authentication → Email Templates**. Apply `supabase/templates/confirmation.html` to **Confirm signup** and `supabase/templates/recovery.html` to **Reset password**.
3. Open **Authentication → URL Configuration**. Set Site URL to the exact production HTTPS origin. Allow the app's production callback and code-entry paths (`/auth/confirm`, `/confirm-signup`, `/recover-password`) on that same host. Do not allow arbitrary external redirect hosts.
4. In **Authentication → Email Templates / Security notifications**, enable password-changed and email-changed notifications and apply the matching repository templates.
5. Configure **Authentication → SMTP Settings** separately from the app-level `SMTP_*` variables in Phase 15.1. Never put SMTP credentials in Git or chat.
6. Redeploy after Auth settings and the redirect allow-list are saved. Test signup, resend, recovery and security notifications using a controlled test account.

Do not disable email confirmation to work around delivery problems. Use a verified sender domain and the provider's SPF, DKIM and DMARC records. Turn off provider-side click tracking for Auth messages because it can rewrite links.

## Database and verification

No SQL migration is required. Templates and delivery settings belong to Supabase Auth; this phase does not add or alter application tables.

The new `tests/auth/email-security.test.mjs` suite covers OTP types and destinations, input validation, generic provider failures, per-address throttling, template variables, non-consuming links, security notification variables and local Auth configuration. CI must also run the existing unit suite, integration-helper tests, ESLint, TypeScript and the production build.

A green CI run does not demonstrate hosted email delivery. That final check remains pending until the owner configures hosted Auth SMTP and completes live test messages.
