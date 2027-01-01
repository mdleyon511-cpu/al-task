# Phase A.3.4 — Storage & Screenshot Ownership Security

**Date:** 26 December 2026  
**Repository:** mdleyon511-cpu/al-task  
**Staging project:** al-task-staging (hxidwconbmcspqvjxhti)  
**Scope:** Supabase Staging Storage only. Production was not changed.  
**Status:** Three finance-excluded private evidence buckets and read-only ownership policies are applied and verified.

## 1. Initial Staging audit

Before A.3.4:
- storage.objects and storage.buckets already had RLS enabled.
- No Storage RLS policies existed.
- No buckets and no objects existed.
- Supabase-managed Storage table grants were present for the Data API roles. Because RLS had no policies, anon/authenticated had no effective row access.
- service_role retained the Storage privileges managed by Supabase and bypasses RLS.

The A.3.4 migration deliberately does not change Supabase-managed Storage schema/table/function grants, Storage function ACLs, or Storage default privileges. Those platform-managed controls are separate from the application object-read policies.

## 2. Finance-excluded bucket set

Applied migration:

- Repository file: supabase/migrations/20261226153000_phase_a3_storage_ownership_policies.sql
- Staging migration version: 20261226153000
- Staging migration name: phase_a3_storage_ownership_policies

Only three non-financial buckets are configured:

| Bucket | Public | File limit | MIME allow-list |
|---|---|---:|---|
| network-evidence | false | 5 MiB | PNG, JPEG, WebP |
| task-proofs | false | 5 MiB | PNG, JPEG, WebP |
| support-attachments | false | 5 MiB | PNG, JPEG, WebP |

The legacy Phase 06 storage migration also defines deposit-proofs. A.3.4 does not create, alter, or grant access to that finance-related bucket. The current partial Staging schema has no deposit-proofs bucket. The legacy Phase 06 source migration was not replayed unchanged.

## 3. Storage RLS policy matrix

Exactly one authenticated SELECT policy is created per non-financial bucket. The owner is derived from the first path segment and compared with auth.uid(); Admin access uses the active-account-aware permission helper.

| Bucket | Owner read rule | Additional Admin read permission | Browser write |
|---|---|---|---|
| network-evidence | first path segment = auth.uid() | verification.view | Denied |
| task-proofs | first path segment = auth.uid() | task_reviews.view | Denied |
| support-attachments | first path segment = auth.uid() | support.view | Denied |

The policies use one owner OR Admin predicate per bucket, rather than multiple permissive policies. Only known legacy policy names for these same three buckets were replaced. The finance deposit proof policy names and all unrelated Supabase Storage policies were not changed.

There is no INSERT, UPDATE, DELETE or ALL policy for anon or authenticated on these three buckets. Browser-side file uploads remain prohibited. Application upload flows continue to use server-only service-role upload helpers after server-side validation. The service-role key is not moved to client code.

## 4. Upload and download ownership audit

The existing application source was reviewed:

- Verification screenshots: the server derives the object path from the verified session user and verification request; file bytes are validated as PNG/JPEG/WebP before the server-side upload. The trusted database recorder checks the path prefix matches the request owner.
- Task proofs: the server derives the first path segment from the verified session user and the second from the reservation id. The submit_task RPC validates the reservation and stored proof path. A failed RPC causes best-effort removal of the uploaded object.
- Support attachments: the path is derived as owner/ticket/attachment-id. The database stores an attachment row linked to the ticket/message. The support_attachment_access RPC checks ticket ownership or support.view, confirms the attachment belongs to the ticket, and returns the stored path. The download route never accepts a bucket/path from the browser.
- Admin evidence links: the route confirms the signed-in session, checks the matching permission, validates bucket/path shape, confirms the path is registered through the caller's RLS-scoped DB session, and only then issues a 60-second signed URL. Responses are no-store.

The live Staging database is intentionally still a partial base schema: network_account_screenshots, task_submissions and support_attachments application tables are not deployed there. Therefore A.3.4 validates the Storage RLS layer and existing source contracts; it does not claim end-to-end signed-file retrieval for those later application tables. Their full non-financial database/RPC integration remains a separate gate.

## 5. Synthetic RLS regression

Added:

- supabase/tests/phase_a3_storage_ownership_test.sql

The test runs inside one transaction and ends with ROLLBACK. It creates synthetic Auth identities and temporary role assignments for:
- two ordinary file owners;
- a Moderator with verification.view and task_reviews.view;
- a Support Admin with support.view;
- a Finance Admin without any of those three permissions.

It inserts synthetic Storage object metadata rows only; no bytes are uploaded and no physical object is created. It verifies:
- each owner sees exactly their own network evidence, task proof and support attachment rows;
- one owner cannot read the other owner's objects;
- Moderator reads network-evidence and task-proofs but not support-attachments;
- Support Admin reads support-attachments but not network-evidence or task-proofs;
- Finance Admin sees none of the three non-financial buckets;
- anon sees no rows and cannot upload;
- authenticated cannot upload;
- the target policies are SELECT-only and the three target buckets remain private.

After the test, no synthetic Auth user, profile, Admin assignment, Storage object, or wallet row was retained.

## 6. Final observed Staging state

| Check | Result |
|---|---:|
| Public tables / RLS enabled | 19 / 19 |
| Public application RLS policies | 14 |
| Policies on six financial tables | 0 |
| Private non-financial Storage buckets | 3 |
| Public Storage buckets | 0 |
| Storage SELECT policies for the three buckets | 3 |
| Storage INSERT/UPDATE/DELETE policies for the three buckets | 0 |
| Storage objects after regression | 0 |
| deposit-proofs bucket on partial Staging | 0 |
| Auth users / profiles after test | 0 / 0 |
| Persistent Admin assignments after test | 0 |
| Wallets / wallet transactions | 0 / 0 |

The Storage policy expressions call the A.3.3 active-account-aware private.has_admin_permission() helper. A suspended account cannot gain reviewer access from a stale Admin-role assignment.

The migration history row is aligned to repository version 20261226153000. Its stored SQL was compared byte-for-byte with the GitHub migration file (6,666 characters, exact match); its name and SQL statement were preserved.

## 7. Deliberate exclusions / remaining work

- No deposit-proofs bucket was created or modified by A.3.4; no financial Storage object was tested or uploaded.
- No browser upload policy was created.
- No service_role Storage grant, schema default, Storage function or platform-managed ACL was changed.
- No real file was uploaded, downloaded, signed, or deleted in this validation.
- Actual signed-URL expiry, physical object lifecycle and end-to-end route retrieval against the later screenshot/task/support database tables remain to be verified when the full non-financial application schema is deployed through a finance-excluded plan.
- A separate disposable PostgreSQL 17.12 scratch replay, independent human review and remaining A.1/A.2 owner-controlled release gates remain open.

**A.3.4 status:** Staging Storage bucket privacy, owner/Admin read scope and browser-write denial are applied and verified with rollback-only synthetic tests. Full A.3 and application file-flow integration remain open. Production/public launch remains NO-GO.
