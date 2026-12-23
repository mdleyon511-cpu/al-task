-- Read-only Phase 17.3 precheck. Every result should be true before applying the migration.
select
  to_regnamespace('private') is not null as private_schema_present,
  to_regclass('private.rate_limit_buckets') is null as rate_limit_table_absent,
  to_regclass('private.captcha_consumed_nonces') is null as captcha_nonce_table_absent,
  to_regclass('private.platform_error_events') is null as error_events_table_absent,
  to_regprocedure('private.shared_rate_limit_hit(text,integer,integer)') is null as rate_limit_rpc_absent,
  to_regprocedure('private.captcha_nonce_consume(text,timestamp with time zone)') is null as captcha_rpc_absent,
  to_regprocedure('private.platform_error_record(text,text,text,text,text,text)') is null as error_rpc_absent,
  exists (select 1 from pg_roles where rolname = 'service_role') as service_role_present,
  exists (select 1 from pg_roles where rolname = 'anon') as anon_role_present,
  exists (select 1 from pg_roles where rolname = 'authenticated') as authenticated_role_present;
