# Phase 07 — manual test checklist (after integrating and applying the migrations to YOUR test/preview Supabase project)

Prepare: two normal accounts (A holds Worker and Advertiser; B is another user) and an admin with the `support_admin` role (the owner's own Super Admin works too). Do not use Production data.

## Worker / Advertiser
- [ ] Sidebar shows **Support** in both Worker and Advertiser mode; `/worker/support` and `/advertiser/support` open.
- [ ] New ticket: the six categories appear exactly (Account & Verification, Task Related, Campaign Related, Wallet & Account Issues, Technical Problems, Other); empty/short subject or description shows a friendly error.
- [ ] Create a ticket with 1 screenshot (PNG/JPEG/WebP). It opens with number `T-00xxxx`, status **Open**, "Created from Worker mode" (and "Advertiser mode" when created there).
- [ ] Try: 4 files; a file over 5 MB; a renamed `.exe`/`.html`/`.svg`/`.pdf` as `.png` → each refused with a clear message.
- [ ] Double-click Create → one ticket only.
- [ ] Views Open / Waiting for User / Resolved / Closed, search by subject and by number, category + status filters, pagination, empty states.
- [ ] Send two replies in a row; both appear in order.
- [ ] The attachment link opens the image (a redirect to a 60-second link). Copy that address, wait > 60 s → it no longer works. Log in as B and open `/support-download?ticket=<A's ticket>&attachment=<id>` → "Not found".
- [ ] B cannot open A's ticket page (404).
- [ ] Close ticket needs the confirmation tick; afterwards no reply form, no reopen button.
## Admin (`/admin/support-tickets`)
- [ ] A user without support permissions is refused; the admin sees the list with all columns; filters (category, status, priority, assignee), search by number/subject/username/user id, views (unresolved, open, in progress, waiting, urgent, unassigned, stale, mine, everything), pagination.
- [ ] Public reply → user sees it; an Open ticket becomes In Progress; the reply never closes it.
- [ ] Internal note → visible to the admin only; check as the user (page, history) that it never appears.
- [ ] Status: In Progress → Waiting for User → user replies → back to In Progress (history shows it) → Resolved. Closed is not offered to admins.
- [ ] Priority Low/Normal/High/Urgent and assignment (only active admins with support.view are offered); both appear in the admin history with actor and time, not in the user's history.
- [ ] Reopen a Resolved and a Closed ticket → In Progress, same ticket number, audited.
- [ ] Two browser tabs: change the status in both → the second shows "changed by someone else".
- [ ] Admin without `support.notes` / `support.audit` sees no notes / only public history.
## Production safety
- [ ] Nothing was applied to Production until you decided to; `support-attachments` shows as private in Storage.
