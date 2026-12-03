# Phase 07 — security

## Authorization
- Identity comes from the Auth-server-verified session. Server actions read only an allow-list of form fields (`mode, category, subject, description, key, ticketId, body, kind, value, expected`); there is no user id, role, permission or sender field. The database re-derives the actor with `auth.uid()`.
- The owner functions return "ticket not found" for both a missing ticket and someone else's ticket (no enumeration).
- Admin functions call the existing `private.require_admin_permission(...)`. Internal notes need `support.notes`; the full audit trail needs `support.audit`; replies `support.reply`; status `support.manage_status`; priority `support.priority`; assignment `support.assign`; reopen `support.reopen`; viewing `support.view`.
- `/admin/support-tickets` uses the existing `requireAdmin` gate (server-side); the proxy only guards `/admin` additionally.

## Privacy
- Internal notes live in a separate table that no API role can read; the owner functions never select it; owner history contains only public events and never an admin's identity; owner views contain no priority, assignment or storage path (tested in the database tests and in the UI tests).
- Browsers have no table privileges on the five support tables.

## Attachments
- Private bucket `support-attachments`, never public. Only the server uploads (service role, never exposed to the browser). Object path `<owner id>/<ticket id>/<attachment id>.<ext>` is derived server-side from ids and **re-derived by the database** (the database never accepts a path).
- Content is validated by magic bytes, not extension or declared MIME; metadata is stripped; names are sanitised; executables, HTML, JS, SVG, archives, PDF and arbitrary binary are refused; ≤ 5 MB; ≤ 3 per message; duplicate content in one message refused.
- Objects are removed if the database step fails or answers "duplicate".
- Download only via `/support-download?ticket=…&attachment=…`: session → UUID check → `support_attachment_access` under the caller's own session (owner or `support.view`, and ticket↔attachment match) → bucket/path shape check → 60-second signed URL → redirect with `no-store`. A storage path is never taken from the request. Storage SELECT policies additionally restrict direct reads to the owner folder and `support.view`.

## Other
- Raw database errors, paths and stack traces are never shown (error map with a generic fallback).
- Rate limits: the existing limiter in the flows (per user: tickets 5/h, replies 20/10 min, admin actions 60/10 min) plus database caps. Forwarded IPs are not trusted.
- Text is rendered as escaped text only (no `dangerouslySetInnerHTML`).

## What was verified where
Verified locally on a scratch PostgreSQL 16 with a stub for Supabase Auth/Storage: SQL logic, RLS/privileges, concurrency. **Not verified:** hosted Supabase Auth, hosted Storage upload/signed URLs, a real browser session, Vercel. See `docs/phase-07-manual-checklist.md`.
