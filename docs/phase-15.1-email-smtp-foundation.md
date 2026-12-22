# Phase 15.1 — Email Infrastructure & SMTP Foundation

## Scope

This phase introduces a server-side SMTP transport for AL Task application messages, a Super Admin-only configuration overview, and a controlled test-send operation. It does not replace or modify the Supabase Auth mailer.

## Runtime configuration

Set the following values in the deployment platform's **server-side environment settings**:

| Variable | Purpose |
| --- | --- |
| SMTP_HOST | SMTP provider host |
| SMTP_PORT | 465 (implicit TLS) or 587 (STARTTLS required) |
| SMTP_USER | Provider SMTP username |
| SMTP_PASSWORD | Provider-generated SMTP password |
| SMTP_FROM_EMAIL | Verified sender email address |
| SMTP_FROM_NAME | Sender display name, usually AL Task |

Never use a NEXT_PUBLIC_ prefix for credentials. Do not commit real values to GitHub, store them in site_settings, or paste them into the Admin UI. After adding or rotating secrets, redeploy the application.

The Admin page shows only safe connection metadata and the names of missing or malformed variables. It never returns SMTP username or password values to the browser.

## Connection test

The test endpoint is available only to a signed-in, email-verified user holding the dedicated email.smtp_manage permission. The migration grants that permission only to the existing super_admin role.

A test sends one short branded message to the current verified Admin email address. The recipient is not accepted from the request body. A private database function atomically enforces one test attempt per Admin every five minutes. The transport verifies TLS and SMTP authentication before sending; only TLS ports 465 and 587 are accepted, certificate validation remains enabled, and network timeouts are bounded.

A successful response means the SMTP server accepted the message. It does not guarantee inbox placement.

## Supabase Auth SMTP is separate

Signup confirmation, resend confirmation, password reset and other Supabase Auth messages use the project's Auth SMTP configuration. The AL Task application environment variables above do not update that project-level configuration.

Configure the hosted project separately under **Supabase Dashboard → Authentication → Emails → SMTP Settings**, or follow the official [Supabase custom SMTP guide](https://supabase.com/docs/guides/auth/auth-smtp). Do not turn off email confirmation as a workaround. Review the project's Auth email rate limits after configuring custom SMTP.

Use a verified sender domain and publish the SPF, DKIM and DMARC records recommended by the email provider.

## Carry-forward checks

- Perform the remaining real-browser Phase 14 Admin smoke test, including Admin Activity Log and read-only Session Review.
- Review the seven approved Phase 06 service mappings and run the owner-approved seed only after the project owner explicitly approves it. No unapproved service mappings are added by this phase.

## Not included in 15.1

Authentication templates and custom Auth email delivery, support/campaign/notification event emails, queueing/retries/bounce management, and other external API integrations are assigned to later Phase 15 parts.
