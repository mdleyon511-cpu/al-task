# Phase 15.3 — Support Ticket, Campaign Status & Notification Emails

## Purpose

Phase 15.3 connects the Phase 08 in-app notification events to the Phase 15.1 server-only SMTP transport. It adds transactional email for support and campaign updates, plus a reusable branded notification template and a bounded outbox dispatcher.

The in-app notification remains the canonical event. The database applies its existing category preference and idempotency rules first; only a newly inserted notification gets one private outbox row. The existing category preference therefore controls both in-app and email notifications.

## Included events

- New support ticket: receipt confirmation.
- Public Admin reply: existing Phase 08 `support_reply` notification.
- Public Support status changes to **Waiting for User** or **Resolved**.
- Campaign status changes: Completed, Cancelled or Removed. The Phase 08 campaign trigger is retained and repaired by adding its missing `campaign_status` enum value in a separate migration.
- Other existing notification categories use the same generic AL Task notification email.

Internal Admin notes are never emailed. Owner-initiated status changes are not emailed. The automatic Open → In Progress transition caused by an Admin reply is omitted from the separate status email because the reply email already covers it.

## Delivery and safety

- `private.email_outbox` is not exposed to the Data API and has RLS enabled. No API role can read or write its rows directly.
- The email worker accesses rows only through two SECURITY INVOKER RPC wrappers granted to `service_role`. The underlying private functions use an empty search path.
- Each outbox row refers to one canonical notification and is unique per notification. The existing `private.deliver_notification` function enqueues only when it inserts a new notification after category preferences are checked.
- Recipient email is fetched from Supabase Auth by the server-only service client. Missing, unverified or malformed addresses are skipped.
- User-controlled title/message values are HTML-escaped. Links are included only for the existing internal `/worker`, `/advertiser` or `/account` destination allow-list.
- SMTP credentials are read only on the server. The endpoint accepts no recipient or arbitrary email body from the browser.
- SMTP errors are stored as fixed non-sensitive reason codes. Provider response bodies, credentials and recipient addresses are never stored in logs or outbox rows.

## Delivery operation

The protected endpoint is `/api/cron/email-delivery` (GET/POST). It requires the server-only `CRON_SECRET` bearer token also used by the announcements scheduler. It checks SMTP configuration before claiming anything and handles at most three messages per call.

Each outbox row receives one delivery attempt in this phase. Sent, failed and skipped outcomes are recorded. Automatic retries, leases for abandoned processing rows, dead-letter review and delivery analytics belong to Phase 16; failed rows are not silently retried here.

A deployment schedule is intentionally not added to `vercel.json` because the current hosting plan and its cron allowance have not been confirmed. Configure a plan-compatible scheduler or call the protected endpoint through an approved scheduler after setting `CRON_SECRET`. Until then, queued emails remain pending. The existing announcements cron route is unchanged.

## Environment

Set `CRON_SECRET` as a long random server-side deployment secret. Keep all six Phase 15.1 `SMTP_*` variables server-side too. Do not commit actual values or share them in chat.

App SMTP and Supabase Auth SMTP are separate. Signup confirmation and password recovery continue to use the Supabase Auth mailer configured in Phase 15.2.

## Database migrations

1. `20261223041436_phase15_3_campaign_status_notification_enum.sql` adds `campaign_status` in its own transaction. PostgreSQL requires the enum addition to commit before another migration uses it.
2. `20261223041438_phase15_3_email_outbox_and_events.sql` creates the private outbox, service-only claim/finish functions, and Support ticket/status triggers.

The rollback removes only Phase 15.3 outbox objects and restores the Phase 08 notification writer. The additive enum label is intentionally retained; PostgreSQL enum-value removal is not safely reversible in this rollback.

## Verification

The Node regression suite covers HTML escaping, safe internal destinations, support/campaign template variants, header-injection protection, failure-code sanitisation, private outbox grants, enum migration separation, Support trigger filters, CRON_SECRET gating and server-side recipient lookup.

The SQL pgTAP suite covers live RLS/grants, SECURITY DEFINER/INVOKER and search-path settings, Support triggers and campaign enum installation. CI also runs all existing unit tests, integration-helper tests, ESLint, TypeScript and the production build.

SMTP delivery is not reported as complete until the owner configures app SMTP and `CRON_SECRET` in deployment, configures an approved scheduler, and verifies messages with a controlled account.
