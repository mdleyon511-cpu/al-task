# Phase 07 — Support Ticket & Help Desk: plan and decisions

Scope: Support for Worker and Advertiser, and the Support Tickets section of the existing Phase 06 Admin panel. Nothing from Phase 08 or later (notification centre, announcements, guides, appeals, settings, analytics, background jobs) is included.

## Starting point (audit result)
Phase 02 already had `support_tickets`, `support_messages`, the permissions `support.view` / `support.reply`, the `support_admin` role, a guard trigger (original ticket content immutable), append-only messages, and direct-write RLS policies. Phase 07 **extends** these; no second ticket system, no second admin panel, no second permission system.

## Decisions and assumptions (every one is intentional and documented)
1. **Baseline.** The package is built on the Phase 06 source that was delivered earlier. The owner's repository (`C:\al-task`, commit `ccd2761`) was not available to the builder. The integrator therefore compares each modified file with the Phase 06 hash and reports a CONFLICT (nothing overwritten) if the owner's copy differs.
2. **Statuses** are exactly Open, In Progress, Waiting for User, Resolved, Closed. The retired Phase 02 value `answered` stays in the enum (PostgreSQL cannot drop enum values); existing `answered` rows become In Progress; a constraint forbids it from now on.
3. **Transition matrix** (enforced by a database trigger, a database function and mirrored in `src/lib/support/core/transitions.ts`; a test compares both for all 125 combinations) — see below.
4. **No automatic closure** of any kind: no timer, no job, and an Admin reply never closes a ticket. An Admin reply to an *Open* ticket moves it to In Progress (the ticket is being handled); in every other state it leaves the status unchanged.
5. A **user reply to Waiting for User** moves the ticket to In Progress (recorded as a system status event).
6. **Resolved / Closed tickets accept no replies.** The owner may close a Resolved ticket, or create a new one. Only an authorised Admin may reopen; the owner can never reopen.
7. **Reopen** moves Resolved or Closed to In Progress, clears the closure fields, increments `reopened_count`, keeps the same ticket (no duplicate) and is audited.
8. **Admins cannot set Closed** (only the owner closes). Admins set In Progress, Waiting for User, Resolved, or reopen.
9. **Attachments**: PNG, JPEG, WebP only (reusing the project image validator: real signature check, ≤ 5 MB, metadata stripped), at most 3 per message. PDF, SVG, HTML, scripts, executables, archives and other binaries are refused because their content is not one of those images. This follows the existing Phase 06 evidence rules.
10. **Priority** and **assignment** changes and **internal notes** are admin-only events; the owner's history shows only safe public events and never names an admin.
11. **Stale** = an unresolved ticket with no change for 72 hours (`updated_at`), computed from real timestamps.
12. **Direct table access removed.** Phase 02 let browsers insert/update the ticket tables through RLS. Phase 07 revokes that and uses audited SECURITY DEFINER functions only (browsers hold no table privilege on any support table). RLS stays enabled on all five tables.
13. The existing Phase 02 trigger that creates a `support_reply` in-app notification row for an Admin reply is kept as-is (existing behaviour, not a Phase 08 feature).
14. The analytics counter `open_support_tickets` (Phase 02) is unchanged and counts every non-closed ticket, so Resolved tickets are included. Not changed to keep Phase 02 untouched.

## Transition matrix
| Operation | From → To |
|---|---|
| Owner closes | Open, In Progress, Waiting for User, Resolved → Closed |
| User reply (automatic) | Waiting for User → In Progress |
| Admin reply (automatic) | Open → In Progress |
| Admin changes status | Open → In Progress / Waiting for User / Resolved; In Progress → Waiting for User / Resolved; Waiting for User → In Progress / Resolved |
| Admin reopens | Resolved, Closed → In Progress |
Everything else is refused (`invalid_ticket_transition`), including same-status changes and anything from Closed except reopen.

## Permissions
Existing: `support.view`, `support.reply`. New: `support.manage_status`, `support.assign`, `support.priority`, `support.notes`, `support.audit`, `support.reopen`. `super_admin` keeps all (also implicitly); `support_admin` receives all eight. No Super Admin is created or changed by any migration; the owner's admin assignment is untouched. Assignment grants no permission; the assignee must be an existing admin who holds `support.view` and an active account.
