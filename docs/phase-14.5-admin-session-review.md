# Phase 14.5 — Admin Session Review & Activity Audit

## Scope
- Add a read-only Admin session review panel to the existing Admin Security section.
- Grant the dedicated `admin_security.sessions_view` permission only to the already-existing `super_admin` role. No Admin/Super Admin account or role assignment is created.
- Review sessions for users who currently hold at least one Admin role.
- Show sign-in time, latest refresh, configured time limit, auth assurance level, masked network prefix, short browser/platform summary, Admin role codes and whether the row matches the current session.
- Keep session review read-only. There is no revoke-session action.

## Privacy boundaries
- No access token, refresh token, refresh-token counter, HMAC key, cookie, email, or full session identifier is returned.
- IPv4 addresses are reduced to a /24 network prefix and IPv6 addresses to /64.
- User-agent strings are capped in the database and reduced to a browser/platform summary in the UI.
- Session data is queried from `auth.sessions` only inside a fixed-search-path SECURITY DEFINER implementation in the non-exposed `private` schema.
- The public PostgREST entry point is a SECURITY INVOKER wrapper. The private implementation checks both the dedicated permission and current Super Admin membership on every call.
- Authenticated users cannot SELECT from `auth.sessions` directly.
- The role audit view uses `security_invoker=true`, so its rows remain governed by the existing `admin_activity_logs` RLS policy. It returns only selected before/after fields and the reason; it does not expose full snapshots or raw request metadata.

## Operational notes
- A session that is past its configured time limit may remain in Auth until a subsequent refresh check. The UI labels this accurately rather than claiming immediate revocation.
- Session review pagination is bounded by the RPC to 100 rows per page and a 100,000 maximum offset.
- The activity panel displays role membership and permission-map changes, including reason and concise before/after summaries.

## Database
- Migration: `supabase/migrations/20261222150328_phase14_5_admin_session_review.sql`
- Rollback: `supabase/rollback/20261222150328_phase14_5_admin_session_review_rollback.sql`
- Precheck: `supabase/prechecks/phase14_5_admin_session_review_precheck.sql`
- Database contract: `supabase/tests/database/36_phase14_5_admin_session_review.test.sql`

The migration was applied to the linked Supabase project and recorded as `20261222150328_phase14_5_admin_session_review`.
