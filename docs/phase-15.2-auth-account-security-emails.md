# Phase 15.2 — Authentication & Account Security Emails

## Scope

Phase 15.2 provides branded Supabase Auth email templates for AL Task signup confirmation, password recovery and email changes, plus the seven native Supabase account-security notifications. It preserves the existing app-side Server Actions and server-side confirmation callback.

No database migration is required: Auth templates and notification switches are project Auth configuration, not application tables.

## What is included

| Auth event | Template file |
| --- | --- |
| Signup confirmation and resend confirmation | **supabase/templates/confirmation.html** |
| Password reset | **supabase/templates/recovery.html** |
| New email confirmation | **supabase/templates/email_change.html** |
| Password changed notification | **supabase/templates/password_changed_notification.html** |
| Email address changed notification | **supabase/templates/email_changed_notification.html** |
| Phone number changed notification | **supabase/templates/phone_changed_notification.html** |
| Sign-in method linked | **supabase/templates/identity_linked_notification.html** |
| Sign-in method removed | **supabase/templates/identity_unlinked_notification.html** |
| Verification method added | **supabase/templates/mfa_factor_enrolled_notification.html** |
| Verification method removed | **supabase/templates/mfa_factor_unenrolled_notification.html** |

The templates use table-based HTML, inline styles, a compact AL monogram, and the AL Task slate/indigo palette. They do not load remote fonts, images, scripts or tracking pixels.

## Secure link handling

- Authentication action links use Supabase's generated **{{ .ConfirmationURL }}**. The templates do not create their own token URLs or display OTP/token values.
- Signup and resend confirmation redirect to the fixed **/auth/confirm?next=/profile/setup** callback.
- Password recovery redirects to **/auth/confirm?next=/reset-password**.
- The existing server callback verifies the Supabase PKCE code or token hash and writes the session through the server client.
- Recovery always goes to **/reset-password**; other post-auth paths pass the existing **safeNextPath** allow-list.
- Existing neutral responses for signup/resend/recovery and their app-side rate limits are unchanged. Supabase Auth rate limits remain enabled.

## Local Supabase development

The repository's **supabase/config.toml** now:
- requires email confirmation for local Auth tests;
- adds explicit localhost redirect patterns;
- applies a one-minute minimum Auth email frequency;
- loads the three authentication templates; and
- enables the seven security notification templates.

After pulling the branch, restart the local Supabase stack so the Auth service reloads the config:

    supabase stop
    supabase start
    supabase status

Local Supabase email is captured by its local mail testing service. Use the URL shown by the status command to inspect confirmation and reset messages; local testing does not send messages to real inboxes.

## Hosted Supabase project setup — required separately

A checked-in local config controls local development. It does **not** automatically patch the hosted project's Auth dashboard configuration. Apply these steps in the hosted project's Dashboard:

1. Open **Authentication → URL Configuration**.
2. Set **Site URL** to the exact production origin used by **NEXT_PUBLIC_SITE_URL** (HTTPS, with no path or query).
3. Add the exact production callback URL **https://YOUR-PRODUCTION-DOMAIN/auth/confirm** to the Redirect URLs allow-list. Replace the placeholder with the real production domain. Add a separate exact callback for any intentional staging environment; do not allow arbitrary preview subdomains.
4. Open **Authentication → Sign In / Providers → Email** and enable email confirmation.
5. Open **Authentication → Email Templates**. Copy the matching HTML file above into Confirm signup, Reset password and Change email address. Keep the subject lines in the local config as the reference subjects.
6. Enable the seven account-security notification types and copy the corresponding notification HTML files into their matching templates.
7. Under **Authentication → SMTP Settings**, configure Supabase Auth's own SMTP sender. The Phase 15.1 app-side variables — **SMTP_HOST**, **SMTP_PORT**, **SMTP_USER**, **SMTP_PASSWORD**, **SMTP_FROM_EMAIL** and **SMTP_FROM_NAME** — configure AL Task's app-side mail transport only; they do not configure Supabase Auth SMTP.
8. Disable provider click/open tracking for these transactional emails so confirmation links are not rewritten. Verify the sender domain and publish the provider's SPF, DKIM and DMARC records.

The hosted Dashboard configuration is not reported as complete until the steps above have been applied and real confirmation, recovery and security-notification emails have been checked.

## Verification

The new Node regression suite checks template files, allowed Supabase template variables, notification enablement, config paths, fixed callback destinations and the existing server-side code/token exchange. The existing Auth flow tests continue to verify neutral responses, rate limits, expired tokens and open-redirect rejection.

## Not included in Phase 15.2

Email event queues, delivery webhooks, retry/backoff, bounce handling and delivery analytics remain in Phase 15.4. Support-ticket, campaign and general in-app notification emails remain in Phase 15.3.
