# Phase A.3 — Database Security, RLS & Admin Authorization

**Audit date:** 26 December 2026  
**Repository:** `mdleyon511-cpu/al-task`  
**Staging project:** `al-task-staging` (`hxidwconbmcspqvjxhti`)  
**Scope:** Staging only. Production was not changed.  
**Status:** A.3.1 privilege hardening applied and verified; full RLS policy coverage remains in progress.

## 1. Executive summary

The initial A.3 audit found two concrete privilege problems in the partial Staging database:

1. All 19 existing public tables were protected by RLS, but had no row policies. Alongside that fail-closed state, `anon`, `authenticated`, and `service_role` still had table-level `TRUNCATE`, `REFERENCES`, and `TRIGGER` privileges on every current public table.
2. Every function in the private schema inherited PostgreSQL's default `PUBLIC EXECUTE` privilege. Because `authenticated` and `service_role` had `USAGE` on the private schema, they could execute internal helpers directly. This included security-sensitive internal helpers that should only be called by owner-controlled functions/triggers. The public `rls_auto_enable()` event-trigger function was also executable by API roles.

Two guarded Staging-only migrations, `20261226143850_phase_a3_privilege_hardening` and `20261226144301_phase_a3_global_function_default_acl`, have now:
- revoked all direct table and sequence privileges from `PUBLIC`, `anon`, `authenticated`, and `service_role` in the current `public` schema;
- revoked direct function execution across the current `public` and `private` schemas from API roles;
- re-granted only three identity-scoped Admin-check helpers to `authenticated`;
- hardened future default privileges for application tables, sequences, and functions created by the `postgres` migration role, including the global function EXECUTE default;
- included a postcondition block that aborts if the event-trigger or internal ledger helper remains executable by an API role.

These migrations create no row policies, assign no Admin users, seed no users, and grant no access to wallet/payment/deposit/withdrawal tables or functions.

## 2. Staging baseline before A.3.1

| Control | Pre-fix result |
|---|---:|
| Public tables | 19 |
| Tables with RLS enabled | 19 |
| Public RLS policies | 0 |
| Table privileges on each public table | `TRUNCATE`, `REFERENCES`, `TRIGGER` exposed to anon/authenticated/service_role |
| Private functions with default PUBLIC execute | 19 |
| SECURITY DEFINER internal functions | 9 |
| Public SECURITY DEFINER event-trigger function | 1 |
| Auth users | 0 |
| Admin role definitions | 4 |
| Admin permissions | 43 |
| Admin role-permission links | 77 |
| Admin user-role assignments | 0 |

The Admin role/permission catalogue contains system role definitions, including the Super Admin and Finance Admin role labels, but **no actual user is assigned any Admin role**. No Super Admin was created or assigned by A.3.

## 3. SECURITY DEFINER and private-schema review

All inspected SECURITY DEFINER functions had a pinned `search_path`:
- private helper functions use an empty `search_path` and fully-qualified object references;
- the `rls_auto_enable()` event-trigger function uses `pg_catalog, pg_temp`.

The problem was the function ACL, not an unpinned search path. The private-schema function ACLs were null (PostgreSQL default), which means EXECUTE was inherited by PUBLIC. The A.3.1 migration now revokes that implicit access and grants authenticated only:
- `private.is_admin()`
- `private.has_admin_permission(text)`
- `private.has_any_admin_permission(text[])`

Each of those helpers derives the current actor from `auth.uid()`; no arbitrary user-id parameter is exposed. Arbitrary-user status and Admin-role lookup helpers remain private. Trigger functions remain callable by PostgreSQL's trigger mechanism, not directly by API roles.

## 4. Applied remediation and verification

### Applied migration

`supabase/migrations/20261226143850_phase_a3_privilege_hardening.sql`
`supabase/migrations/20261226144301_phase_a3_global_function_default_acl.sql`

Staging migration history now includes:
- `20261226143850` — `phase_a3_privilege_hardening`
- `20261226144301` — `phase_a3_global_function_default_acl`

### Verified postconditions

| Check | Result |
|---|---:|
| anon can execute `public.rls_auto_enable()` | No |
| authenticated can execute `public.rls_auto_enable()` | No |
| service_role can execute `public.rls_auto_enable()` | No |
| authenticated can execute internal ledger helper | No |
| service_role can execute internal ledger helper | No |
| authenticated can execute arbitrary-user role/status lookups | No |
| authenticated can execute the 3 auth.uid()-scoped Admin helpers | Yes |
| Private functions executable by authenticated | 3 only |
| Public tables with any direct API-role privileges | 0 |
| RLS-enabled public tables | 19 |
| Public RLS policies | 0 |

Rollback-only dry-runs were run before both migrations. The migrations include server-side postconditions that raise an exception if the sensitive execute/table access or global function default remains.

Supabase Security Advisor no longer reports the two `rls_auto_enable()` SECURITY DEFINER execution warnings. Its remaining A.3 security finding is the 19 RLS-enabled tables without policies. The current function inventory contains 10 SECURITY DEFINER functions across `public`/`private`; none lacks a pinned `search_path`.


### Global default-function ACL follow-up

A rollback-only probe after the first hardening migration exposed a PostgreSQL behaviour that needed a second, explicit fix: schema-specific default-privilege REVOKEs do not cancel the inherited global `PUBLIC EXECUTE` default for newly created functions.

A follow-up Staging migration was therefore applied:
- `20261226144301` — `phase_a3_global_function_default_acl`
- Executes `ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated, service_role`.
- Uses a postcondition that fails if the global default ACL still gives EXECUTE to PUBLIC or an API role.
- Does not change the separate Supabase-managed `storage` schema defaults.

After applying it, rollback-only probes created test functions in `public` and `private`: all three API roles were denied EXECUTE on both new functions. The three explicitly granted, identity-scoped Admin helpers remain executable by `authenticated`. This test transaction was rolled back and left no probe functions behind.


### Further verification

- All 19 public tables retain RLS after hardening; the public policy count remains 0.
- A rollback-only event-trigger probe created `public.__a3_event_trigger_probe`. The event trigger automatically enabled RLS on it, and anon/authenticated/service_role had no table privileges. The transaction rolled back; a separate check confirmed the probe table was not left behind.
- The A.3 privilege regression SQL file was run against Staging and returned no errors.
- Post-fix Supabase Security Advisor: only 19 RLS-enabled/no-policy findings remain; the two `rls_auto_enable()` EXECUTE warnings are gone.
- Performance Advisor: one unindexed FK (`admin_user_roles.assigned_by_fkey`) and 39 unused-index informational findings. No index was removed; the low-use signals are expected on the near-empty Staging DB.
- Health Advisor: no findings.
- `pg_default_acl` now shows the global and public function defaults owned by postgres as owner-only. The separate `storage` default ACL still contains its platform-level grants; it was not modified.

## 5. What deliberately remains closed

- No direct table read/write grant to anon, authenticated, or service_role.
- No direct execution of private helper functions other than the three auth.uid()-scoped Admin checks.
- No access to wallet/payment/deposit/withdrawal tables or internal helpers.
- No user/Admin role assignment.
- No Super Admin bootstrap.
- No campaign billing, wallet adjustment, deposit, withdrawal, payout, or other financial action.
- No seed data, email send, SMTP, cron, or background-job activation.

This Staging database is intentionally still not a usable application database. RLS without policies and no table grants is fail-closed, not a completed application access model.

## 6. A.3 remaining work

1. Build a finance-excluded RLS/grant matrix for non-financial tables only (profiles, user_roles, networks, service instruction content, network-account metadata/evidence, and Admin read-only catalogue).
2. Keep sensitive Admin writes behind permission-checked RPCs; review every SECURITY DEFINER RPC body and exact EXECUTE grants before any later migration is accepted.
3. Ensure role membership writes remain impossible directly from user sessions. The current `admin_user_roles` table has no direct API privileges and no assignments.
4. Complete negative/positive RLS tests with synthetic users on a disposable PostgreSQL 17.12/Supabase scratch database.
5. Review every remaining public function and view after the later application migrations are applied through a finance-excluded plan. Do not apply the existing all-in-one Phase 02 RLS/grants migration unchanged because it includes financial RPCs and grants.

## 7. Operational note

Custom SMTP and sender-email configuration are intentionally deferred until the project has a domain and sender address. A.3 does not require SMTP. No secrets are included in this report.

**A.3 status:** privilege hardening is applied to Staging and verified. Full non-financial RLS policy coverage and end-to-end Admin authorization testing remain open.  
**Production:** untouched. **Launch:** NO-GO.
