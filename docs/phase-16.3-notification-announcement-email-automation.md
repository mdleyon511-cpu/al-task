# Phase 16.3 — Notification, Announcement & Email Automation

## Scope

This phase connects the Phase 16.2 worker to the existing Phase 08 notification and announcement records and the Phase 15.3 private email outbox. It does not create a second notification table, email outbox, or announcement delivery store.

The three enabled handlers are:

- `notifications.delivery`: confirms the existing notification still permits delivery, then ensures its existing outbox row has a durable email job.
- `announcements.publish`: publishes a due scheduled announcement and advances its existing audience snapshot and delivery rows in bounded batches.
- `email.outbox`: claims one existing outbox row, resolves the recipient from a confirmed Supabase Auth account, sends the transactional template and finalizes the row with a fencing token.

The in-app notification itself remains synchronous and immediately visible. It is not moved to a background queue.

## Idempotency and data ownership

- `public.notifications` remains the canonical in-app event.
- `private.email_outbox` remains the only canonical transactional email queue and remains unique by `notification_id`.
- `public.announcements` and `public.announcement_deliveries` remain the canonical announcement state and per-user delivery ledger.
- New notification inserts enqueue a job keyed by the notification UUID. The worker rechecks the current category preference and uses the existing unique outbox row.
- Announcement enqueue keys include the announcement identity, schedule instant and revision. The handler reads current state and processes only the existing delivery ledger. Published announcements with an expiry date receive a bounded expiry job; long-dated expiry windows are chained within the database queue's 30-day scheduling limit. It creates one continuation key per current job run so a large audience proceeds in bounded slices. Once an announcement becomes published, the same queue also schedules its expiry transition, including long-dated expiry windows.
- Email claims use `FOR UPDATE SKIP LOCKED`, a UUID lease token and a 60-second lease. Only the matching, unexpired token may finish a send. Retry state and the next background job are written atomically.
- SMTP is an external delivery protocol. The application provides bounded at-least-once attempts: a process that loses its lease after an SMTP server accepted a message but before the database records success may cause a later retry. SMTP cannot provide a transactional exactly-once guarantee with the database.

## Retry and preference behavior

- Email retryable reasons are a fixed allow-list: SMTP timeout, connection failure, provider error and verified-recipient lookup failure.
- Authentication rejection, recipient rejection, invalid addresses and template errors are terminal for that outbox attempt.
- Retry uses exponential backoff starting at 15 seconds and caps at 300 seconds. The outbox default is three attempts; the value is bounded to five. Exhausted work becomes failed, and no infinite retry loop is possible.
- Current category preferences are checked again before claiming an email. Pending work that has become opted out is marked skipped. A send already accepted by an external SMTP server cannot be recalled.
- Recipient email is read only from a confirmed Supabase Auth user. App SMTP does not send signup confirmation or password-reset messages; Supabase Auth continues to own those messages.

## Existing cron compatibility

The existing protected `/api/cron/email-delivery` route continues to drain a bounded batch through the same fenced outbox functions. The existing protected `/api/cron/announcements` route remains available and processes the same announcement rows with existing row locks. Concurrent legacy and background workers therefore contend on the canonical records rather than delivering from separate stores.

The protected `/api/cron/background-jobs` endpoint remains the unified entry point. No external schedule is added in this phase: deployment cron allowance and the user's scheduling preference are not assumed. All three handlers are registered and enabled in the database, but jobs only execute when the protected endpoint is called. The other four Phase 16 job definitions remain disabled for Phase 16.4.

## Security

- All job records and the email outbox remain in the non-exposed `private` schema with RLS enabled and no direct API-role table privileges.
- Database worker RPCs exposed through `public` are SECURITY INVOKER wrappers and are executable only by `service_role`.
- Elevated implementations are in `private`, SECURITY DEFINER, and pin an empty `search_path`.
- The cron endpoint continues to require the existing constant-time `CRON_SECRET` check. No request body or caller-supplied recipient, job key or email content is accepted.
- Error values are fixed, non-sensitive codes. Recipient addresses, SMTP credentials, provider response bodies and stack traces are not copied into background attempt records.
- The migration is additive. It does not create users, assign Admin roles, change permissions, or alter Auth mail configuration.

## Verification

- Node regression coverage checks the three handlers, bounded queue operations, lease fencing, retries, preferences, announcements, endpoint authentication, and separation from Supabase Auth email.
- The pgTAP SQL suite checks live function signatures, RLS, privileges, enabled job definitions and trigger registration in a rollback-only transaction.
- The normal CI pipeline runs the complete Node test suite, integration helpers, ESLint, TypeScript and the production build.
- Live verification checks migration ledger, RLS, grants, function security configuration, the three enabled job definitions, and rollback-only smoke calls.
- A real end-to-end message still requires valid deployment SMTP credentials and a controlled confirmed recipient. No SMTP message is claimed to have been delivered by a database-only smoke test.
