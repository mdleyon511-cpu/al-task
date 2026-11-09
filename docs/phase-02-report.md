# AL Task — Phase 02 Report (Database Architecture) — FINAL SIGN-OFF

Package: `al-task-phase02-final.zip`. Phase 02 has **not** been applied to Supabase; Phase 01, the GitHub repository and the live project were not touched. Every execution result below comes from a **disposable scratch PostgreSQL 16.15** (stubbed Supabase `auth` schema and roles), **never from Supabase**. Phase 03 has not been started.

## 1. What changed in this sign-off round

| # | Item | Change |
|---|---|---|
| 1 | Future function privileges | Migration `…120900`: `alter default privileges revoke execute on functions from public;` (global form — the in-schema form cannot remove the built-in PUBLIC EXECUTE) plus in-schema revokes for `public` and `private` from PUBLIC/anon/authenticated/service_role. Documented exception: schema `extensions` keeps a PUBLIC EXECUTE default so extension functions (pgTAP etc.) stay usable. Only explicit grants remain. |
| 2 | Defence in depth | `complete_automatic_review()` and `release_expired_reservations()` begin with `auth.role() is distinct from 'service_role'` → `42501 not_authorised`. EXECUTE grants unchanged. Consequence: pg_cron / postgres-role jobs must set the service_role claim first (architecture §14.2). |
| 3 | Docs | service_role "ALL" statement removed; `code_hash` readability stated (anon/authenticated: no SELECT; service_role: SELECT); both protection layers documented; matrices regenerated from the scratch catalog. |
| 4 | Concurrency script | Checks both psql exit codes, wait times, expected SQLSTATE/messages, final reservation counts and campaign states; exits 1 on any failure; requires `CONFIRM_DISPOSABLE_DB=yes`; refuses Supabase/pooler hosts. |
| 5 | Post defaults | Zero-post defaults for Discord, Telegram, Spotify, MAX kept; configurable by an Admin with `networks.manage`; documented as a business rule. Profile photo, public profile and identity match stay mandatory. |

Files changed: migrations `…120800`, `…120900` (and, earlier in the audit, `…120300/400/600`); `seed.sql`; tests 04, 08 (service_role claim), new test 12; `two-session-concurrency.sh` + README; all docs.

## 2. Object counts (scratch DB built from these files)
39 tables · 1 view · 26 enums · 26 public + 46 private functions (55 SECURITY DEFINER, all with empty `search_path`) · 99 RLS policies (RLS on all 39 tables) · 160 indexes · 71 foreign keys · 74 triggers · 10 migrations.

## 3. Results by category (kept separate)

**A. Static checks.** Migration file names sorted and unique (10); no `grant all` in migrations; secret/credential pattern scan, `.env`, logs and dumps: none found. Catalog: 0 SECURITY DEFINER functions without pinned `search_path` (55/55 pinned); 0 functions executable by PUBLIC in `public`/`private`; `anon` executes 0 functions; `service_role` executes exactly `complete_automatic_review`, `release_expired_reservations`, `record_network_account_evidence`; `authenticated` can execute 5 `private` helpers (`is_admin`, `has_admin_permission`, `has_any_admin_permission`, `is_super_admin`, `generate_code`) — intentional, needed by RLS/defaults. Default ACL (functions): `postgres`/global = owner only; `postgres`/`extensions` = PUBLIC execute (documented exception).

**B. Compatibility shim.** Old 456/456 run; superseded, transparency only. Not pgTAP.

**C. Scratch PostgreSQL migration apply.** All 10 migrations + seed applied in order into empty databases: 0 errors.

**D. Real pgTAP 1.3.5** (scratch PG 16.15, `psql -f` per file; not `supabase test db`). **12 files, 478 / 478 passed, 0 `not ok`, 0 SQL errors, every plan matches** (32, 26, 21, 70, 34, 27, 28, 70, 41, 39, 68, 22). Runner counts `not ok`, `ERROR` and `# Looks like`. Negative controls executed: reverting the default ACL made test 12 fail 6 assertions; an earlier deliberately false assertion was reported `not ok`. No separate negative control was run for the in-function role check itself; test 12 proves it by granting EXECUTE to anon/authenticated and observing `42501` (and that a service_role claim succeeds).

**E. Two-session concurrency** (separate `psql` processes, scratch PG; script executed after the final migrations, exit 0, 36 checks passed, no deadlock/timeout): 
1. last slot race — B waited 3.0 s, then `23514 campaign_capacity_exhausted`; 1 active reservation; 
2. one worker, two accounts — `23505 network_slot_already_used`; 1 live account; 
3. same external account — `23505 network_account_already_linked`; 1 holder; 
4. `submit_task` vs `reserve_task` with an expired unswept reservation — `23514 campaign_not_available`; campaign `completed`, 0 active reservations, leftover row `cancelled`. 
Negative control: `MIN_WAIT=20` → 4 FAIL, exit 1. Limits: timing-based, two sessions, one run.

**F. Not executed.** Anything on hosted Supabase, `supabase start`, `supabase test db`; real Supabase default-privilege and `auth.role()` behaviour (mimicked, not observed); lint/typecheck/build/`npm audit`; Git; Storage policies; load/deadlock stress; migration over a database with existing data; README §4 table-owner procedure.

## 4. Remaining risks
1. Real Supabase behaviour is mimicked; run `supabase test db` in a disposable Supabase environment before deployment.
2. The `extensions`-schema PUBLIC default is a deliberate exception.
3. Scheduled jobs calling the two trusted functions must set the service_role claim.
4. Post count / photo / public-profile are observations from trusted logic or Admins; no crawler exists in Phase 02.
5. Screenshot ownership still needs Storage policies; seed is not run by `db push`.
