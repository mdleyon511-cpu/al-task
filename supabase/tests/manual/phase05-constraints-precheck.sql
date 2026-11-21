-- Read-only pre-check before validating the Phase 05 NOT VALID constraints on a database that already has rows.
-- Every query must return 0 rows. Only then run (separately, on staging first):
--   alter table public.user_network_accounts validate constraint una_username_length;  -- and una_url_length, una_url_scheme, una_username_clean
-- VALIDATE takes a SHARE UPDATE EXCLUSIVE lock and does not block normal reads/writes.
select 'username too long' as problem, id from public.user_network_accounts where account_username is not null and char_length(account_username) > 100;
select 'url too long' as problem, id from public.user_network_accounts where account_url is not null and char_length(account_url) > 2048;
select 'url not http(s) or contains spaces/control chars' as problem, id from public.user_network_accounts where account_url is not null and account_url !~* '^https?://[^[:space:][:cntrl:]]+$';
select 'username contains control characters' as problem, id from public.user_network_accounts where account_username is not null and account_username ~ '[[:cntrl:]]';
