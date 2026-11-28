-- =============================================================================
-- PROPOSED (NOT in the migration chain, NOT applied). OWNER ACTION: run the precheck first.
-- Phase 05 added four NOT VALID defence-in-depth constraints on public.user_network_accounts. NOT VALID means
-- they are enforced for new / changed rows but existing rows were never re-checked. VALIDATE CONSTRAINT scans the
-- table with a SHARE UPDATE EXCLUSIVE lock (reads and writes continue) and fails without changing data if a row violates.
--
-- STEP 1 (read-only, expect 0 rows in every query):
--   select id, 'username_length' from public.user_network_accounts where account_username is not null and char_length(account_username) > 100;
--   select id, 'url_length'      from public.user_network_accounts where account_url is not null and char_length(account_url) > 2048;
--   select id, 'url_scheme'      from public.user_network_accounts where account_url is not null and account_url !~* '^https?://[^[:space:][:cntrl:]]+$';
--   select id, 'username_ctrl'   from public.user_network_accounts where account_username is not null and account_username ~ '[[:cntrl:]]';
-- STEP 2: only when step 1 is clean, apply this file as a migration (or in the SQL editor).
-- If a row violates, fix THAT row deliberately (never bulk-delete accounts) and re-run the precheck.
-- =============================================================================
alter table public.user_network_accounts validate constraint una_username_length;
alter table public.user_network_accounts validate constraint una_url_length;
alter table public.user_network_accounts validate constraint una_url_scheme;
alter table public.user_network_accounts validate constraint una_username_clean;
