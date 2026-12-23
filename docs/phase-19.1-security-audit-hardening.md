# Phase 19.1 — Security Audit & Hardening

**Audit snapshot:** 23 December 2026  
**Repository:** mdleyon511-cpu/al-task  
**Supabase project:** al-task (PostgreSQL 17.12, ap-southeast-1)  
**Scope:** application source, live Supabase security/performance/health advisor, read-only grants/RLS/function/storage inspection, and CI security regression coverage.

## Executive result

- Supabase Advisor returned **zero critical findings** in the audit snapshot.
- All **60/60 public base tables** have RLS enabled and at least one policy. The read-only grant check found no direct anon SELECT/INSERT/UPDATE/DELETE/TRUNCATE grant on those 60 public tables.
- All **117 public SECURITY DEFINER functions** had an empty, pinned search path. None was executable by anon.
- The Advisor still reports 112 SECURITY DEFINER functions executable by authenticated and 27 tables with multiple permissive policies. These are recorded as review warnings, not automatically treated as exploitable vulnerabilities.
- Four application Storage buckets are private; evidence upload validation and owner-scoped storage paths are enforced in application code.
- Local Supabase Auth configuration is now aligned with the application's eight-character, letters-and-digits password rule and requires a recent Auth session for password changes.
- A new security regression suite is included in npm test. GitHub Actions now runs npm audit --audit-level=high before the rest of the validation pipeline.
- **No database migration or live production SQL change was made by Phase 19.1.**

## 1. Authentication and account security

### Existing controls confirmed in source

- Protected routes confirm the user with supabase.auth.getUser() and check email_confirmed_at.
- Admin page access is loaded from database role/permission relationships for the authenticated user. The Admin guard does not rely on client-provided role claims, URL parameters, or user metadata.
- Signup and password-reset validation requires at least eight characters, including a letter and a number; login does not retroactively reject older passwords for not meeting the current strength policy.
- Password changes verify the current password through Supabase Auth before calling updateUser.
- Signup email confirmation is enabled; anonymous sign-ins are disabled; Auth refresh-token rotation is enabled; OTP length is six digits with a 600-second expiry; resend frequency is 60 seconds.

### Changes in this branch

supabase/config.toml now sets:

- minimum_password_length = 8
- password_requirements = "letters_digits"
- secure_password_change = true

This keeps local Supabase Auth policy aligned with the application validation and requires a recent Auth session for password updates. The existing account-security flow re-verifies the current password before attempting a password update.

**Hosted-project boundary:** supabase/config.toml controls the local Supabase stack; it does not silently change hosted Auth settings. The hosted project still needs the equivalent settings checked in Authentication → Sign In / Providers. Do not treat this repository change as proof that hosted settings were updated or a live email/password change was tested.

### Leaked-password protection

The live Advisor reported leaked-password protection disabled. The project's Supabase organization is on the **Free** plan. Supabase documents the Have I Been Pwned leaked-password check as a Pro-and-higher Auth feature, so this setting cannot be enabled on the current plan. This remains an explicitly recorded platform limitation, not a source-code setting that can be fixed with a migration.

Reference: https://supabase.com/docs/guides/auth/password-security

## 2. Authorization, RLS and database functions

### Public-table audit

Read-only SQL inspection of the live database found:

| Check | Result |
| --- | ---: |
| Public base tables | 60 |
| RLS enabled | 60 |
| RLS disabled | 0 |
| RLS-enabled tables without a policy | 0 |
| Public tables with direct anon DML grants | 0 |

The one anon policy in the public schema is the intentionally public site_settings read path and is constrained by is_public. The notification_categories table has an unconditional SELECT policy for authenticated; it is a static category catalogue, not a user-owned or financial table.

### SECURITY DEFINER review

| Check | Result |
| --- | ---: |
| Public SECURITY DEFINER functions | 117 |
| Empty pinned search path | 117 |
| Executable by anon | 0 |
| Executable by authenticated | 112 |

A metadata and function-definition scan found that all 112 authenticated-executable functions include one of the existing server-side authorization patterns: private.require_admin_permission, private.require_active_user, private.require_user, or a direct auth.uid() identity check. This is a static guard-presence check, not a proof that every function's complete business logic is correct.

The Advisor's 112-function warning therefore remains visible. **No blanket EXECUTE revoke was applied.** These functions are active RPC interfaces for Admin, Worker, Advertiser, Wallet, Campaign and support workflows. Removing grants indiscriminately could break legitimate paths. The correct follow-up is a per-function review of guard semantics, ownership predicates, returned columns and the exact client that invokes it.

Supabase's function-security guidance specifically calls for a pinned search path and ownership/authorization checks when a SECURITY DEFINER function is callable by an authenticated role:
https://supabase.com/docs/guides/database/functions

### Multiple permissive policies

The Advisor reports 27 tables with multiple permissive policies. The sampled policies demonstrate intentional owner/admin access combinations, for example:

- a Worker's or Advertiser's own row, or an Admin with the matching view permission;
- a profile owner, or an Admin with users.view / advertisers.view;
- a wallet owner, or an Admin with wallets.view.

PostgreSQL permissive policies combine as OR. These warnings are not silently removed because merging policies without preserving the exact owner and permission conditions risks data exposure or breaking legitimate access. A table-by-table policy consolidation/performance review remains in the Phase 19.2 database audit where the exact semantics can be preserved and tested.

Supabase requires both appropriate table grants and correct RLS policies; policy presence alone is not a substitute for grants:
https://supabase.com/docs/guides/database/postgres/row-level-security

## 3. Storage, upload and file access

The live project contains these four buckets, all configured as private:

| Bucket | Limit | Allowed MIME types |
| --- | ---: | --- |
| account-appeals | 5 MiB | PNG, JPEG, WebP |
| profile-avatars | 2 MiB | PNG, JPEG |
| support-attachments | 5 MiB | PNG, JPEG, WebP |
| temporary-files | 10 MiB | PNG, JPEG, WebP, PDF |

The existing evidence path reviewed in source:

- caps uploaded screenshot input at 5 MiB;
- sniffs file content instead of trusting the browser MIME declaration;
- accepts PNG/JPEG/WebP only for verification screenshots;
- checks image structure and dimensions, strips supported metadata before storing sanitized bytes;
- places the object under the authenticated user's ID and verification request ID;
- uploads with upsert disabled;
- uses a server-only service client for the narrowly-scoped storage/RPC work.

The live storage.objects support attachment policies restrict reads to either the authenticated owner folder or an Admin with support.view. Supabase's default Storage table grants exist, but the inspected anon role has no policy path to read or write the private application objects. No Storage policy was modified in this phase.

## 4. API, server-action and rate-limit review

Source review confirmed:

- route-level Admin integration health and SMTP test endpoints compare the Origin with the request origin, call auth.getUser(), require a confirmed account, load the user's database permissions, and check email.smtp_manage;
- integration health is rate-limited per account and, when a trusted IP header is configured, per IP;
- the SMTP test sends only to the signed-in Admin's verified address and uses a database cooldown;
- cron endpoints require Authorization: Bearer plus CRON_SECRET, fail closed when the secret is missing/too short, accept no caller-supplied job payload or provider URL, and process fixed bounded batches;
- production rate limiting stores only HMAC-SHA256 bucket digests, uses an atomic database RPC, and fails closed when the shared store is unavailable;
- IP-based limits accept only an explicitly configured, syntactically valid trusted header. Raw X-Forwarded-For is not trusted by default.

## 5. Secrets and repository exposure boundary

- The service-role client imports server-only and reads SUPABASE_SERVICE_ROLE_KEY only in a server module.
- Browser Supabase clients use the publishable key, not the service-role credential.
- .gitignore excludes .env* and the production /backups/ folder while allowing the empty .env.example template.
- .env.example now documents SUPABASE_SERVICE_ROLE_KEY as server-only with an empty value and explicitly prohibits NEXT_PUBLIC_ exposure.
- The regression suite walks current source files and checks that client components do not refer to known server-only secret environment names.

This is a current-source and configuration review. It is **not** a forensic scan of every historical Git object, GitHub organization secret, Vercel environment value, or Supabase dashboard setting. GitHub's branch-protection and secret-scanning configuration could not be confirmed with the available repository integration permissions; the owner must review those settings directly before release.

Never paste production credentials, SMTP passwords, service-role keys, database passwords or cron secrets into GitHub issues, source files or chat.

## 6. Dependency and CI hardening

The existing workflow now:

1. installs the locked dependency tree with npm ci;
2. runs npm audit --audit-level=high;
3. runs unit/regression tests;
4. runs integration-helper tests;
5. runs ESLint;
6. runs TypeScript;
7. builds the production application.

The final Phase 19.1 GitHub Actions run **#51392248188** completed successfully:
- `npm ci` — passed.
- `npm audit --audit-level=high` — passed after the lockfile security overrides below.
- Unit/regression suite — **900 total, 826 passed, 0 failed, 74 skipped**.
- Integration-helper suite — **211 total, 172 passed, 0 failed, 39 skipped**.
- ESLint — **0 errors, 28 warnings** (existing warning baseline).
- TypeScript — passed.
- Production build — passed.

The merged `main` push validation **#51392684950** also completed successfully.

The audit initially identified a critical `cross-spawn` advisory and moderate `minimatch` advisories. The committed package overrides and lockfile now resolve `cross-spawn@7.1.2` and the TypeScript ESLint parser's nested `minimatch@11.0.21`. The root `minimatch@3.1.5` copy remains unchanged. A regression test asserts the patched package and lockfile versions.

No new runtime dependency was added by Phase 19.1; only safe transitive dependency overrides were added.

## 7. Residual risks and owner actions

| Finding / action | Status |
| --- | --- |
| Critical Supabase Advisor findings | **0 in this snapshot** |
| Leaked-password protection | Warning remains; unavailable on current Free plan |
| Authenticated-executable SECURITY DEFINER warnings | 112 remain; per-function review required; no blanket revoke |
| Multiple permissive policy warnings | 27 remain; exact OR semantics require careful consolidation review |
| Hosted Auth password settings | Must be mirrored in Supabase Dashboard; repo config alone does not update hosted settings |
| Trusted client-IP header | Configure only after the hosting platform guarantees it overwrites the selected header |
| GitHub branch protection / required status checks | Not verified with current integration permissions |
| Historical repository / hosting-secret scan | Not completed by this source audit; review GitHub/Vercel secret controls directly |
| Staging and live browser tests | Deferred to Phases 19.3–19.4 / post-launch as appropriate |

## Phase 19.1 exit boundary

The code and configuration hardening, live read-only database review, storage/access inspection, and automated security regression coverage are included in this part. The implementation, regression coverage, dependency audit, full CI validation and main-branch post-push validation are complete. Remaining Advisor warnings and owner-controlled hosted settings stay visible and must not be represented as resolved.
