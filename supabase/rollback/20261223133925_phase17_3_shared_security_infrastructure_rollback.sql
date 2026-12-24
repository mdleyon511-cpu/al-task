-- Phase 17.3 rollback: removes shared limiter, CAPTCHA nonce and error-event state.
-- Run only after reverting the application code that calls these RPCs.
begin;
drop function if exists public.service_record_platform_error(text, text, text, text, text, text);
drop function if exists private.platform_error_record(text, text, text, text, text, text);
drop table if exists private.platform_error_events;
drop function if exists public.service_consume_captcha_nonce(text, timestamptz);
drop function if exists private.captcha_nonce_consume(text, timestamptz);
drop table if exists private.captcha_consumed_nonces;
drop function if exists public.service_hit_rate_limit(text, integer, integer);
drop function if exists private.shared_rate_limit_hit(text, integer, integer);
drop table if exists private.rate_limit_buckets;
commit;
