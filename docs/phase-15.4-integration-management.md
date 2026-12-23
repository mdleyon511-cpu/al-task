# Phase 15.4 — Integration Management & Reliability

## Continuation point

Phase 15.1 established server-only SMTP configuration. Phase 15.2 connected signup, recovery and account-security mail flows. Phase 15.3 queued support, campaign and notification emails through the private outbox.

This part continues the integration already present in src/lib/phase06/server.ts: the TRX/USD quote adapter used CoinGecko's public simple/price endpoint. It does not add a second quote provider or introduce a new provider credential.

## Approved integration inventory

| Integration | Purpose | Secret handling | Live check |
|---|---|---|---|
| Supabase Auth | Verify the signed-in Admin session | Existing request session only | auth.getUser() |
| Supabase Database | Session-scoped read of the Admin's own profile | Existing request session only | Read-only profile query |
| Supabase Storage | Confirm private profile-avatar bucket access | Server-only SUPABASE_SERVICE_ROLE_KEY | List at most one item in the Admin's own folder |
| Application SMTP | Transactional platform email | Server-only SMTP_* values | TLS/authentication verification; no message sent |
| CoinGecko | Public TRX/USD quote | No API key configured or sent | Fixed read-only HTTPS price request |

No arbitrary URL, base URL, HTTP method, header, key, body or callback can be supplied by a browser request. No social-network password, OTP, cookie, session token or private account credential is collected.

## API timeout, retry and logging policy

The TRX/USD adapter is bound to https://api.coingecko.com/api/v3/simple/price?ids=tron&vs_currencies=usd. It uses GET only, rejects redirects, does not cache responses and does not accept caller-provided destinations or authorization headers.

Each attempt has a six-second timeout. The initial request may be followed by one retry (two attempts maximum), and only for network/timeout failures or temporary HTTP statuses (408, 425, 429, 500, 502, 503, 504). Invalid responses and other 4xx responses are not retried. Non-positive, non-finite and implausible values are rejected before a quote is created.

Failures produce structured server logs containing only a fixed provider ID, operation ID, bounded failure code and attempt count. Raw provider messages, URLs with query strings, request headers, response bodies, recipients and secrets are not logged or returned to the browser.

The Admin health endpoint is same-origin, POST-only, requires a verified account and the existing Super Admin-only email.smtp_manage permission, and is rate-limited to three checks per Admin per five minutes (plus a trusted-IP limit when configured). It accepts no JSON body and cannot change an integration's configuration.

## Credential rotation runbook

1. Identify the affected credential by environment-variable name in the deployment dashboard; never copy the value into a ticket, chat, terminal transcript or GitHub issue.
2. Create or rotate the credential at its provider. Prefer overlap (new credential active before the old one is revoked) when the provider supports it.
3. Update the relevant server-only variable in the hosting platform, for example SMTP_PASSWORD or SUPABASE_SERVICE_ROLE_KEY. Keep the variable name unchanged and never prefix it with NEXT_PUBLIC_.
4. Redeploy the application so all server instances use the new value. If the scheduler authenticates with CRON_SECRET, update the scheduler's configured header at the same time.
5. Run the Integration Health checks. For SMTP, the panel verifies TLS and authentication without sending mail; use the separate Email Infrastructure test-send only when an actual controlled message is needed.
6. Confirm normal application operations and platform logs show no new safe failure codes. Revoke the old credential after successful verification and after any overlap window.
7. If verification fails, restore the last known working credential through the hosting dashboard (not source control), redeploy, and investigate the fixed failure code. Do not weaken TLS validation or disable certificate checks as a workaround.

CAPTCHA_SECRET rotation invalidates existing CAPTCHA challenge cookies; users can simply request a new challenge. Rotate the cron secret as a coordinated change between the application environment and the scheduler configuration.

CoinGecko is currently used without an API key. If AL Task later adopts a keyed tier or another provider, register a reviewed fixed adapter and secret-variable name in source control (never the secret value), apply the same HTTPS/timeout/retry/logging policy, and document the provider's rate limits and Terms of Service first.

## Boundaries and follow-up

- No database migration is required: the Admin health view reuses the existing email.smtp_manage permission, which is reserved to the existing Super Admin role by Phase 15.1.
- Health checks are read-only and never send email, modify profiles, create quotes or write provider configuration.
- The Storage health check reads only the signed-in Admin's own private avatar folder and returns no object names.
- SMTP health means TLS/authentication verification, not inbox delivery. Auth SMTP remains a separate Supabase project setting.
- The health endpoint's in-memory rate limit is per server instance, consistent with the existing application limiter. A globally coordinated limiter belongs to the later scalability work.
- Future retries, stale queue recovery, dead-letter operations and delivery analytics for the email outbox remain in Phase 16.
