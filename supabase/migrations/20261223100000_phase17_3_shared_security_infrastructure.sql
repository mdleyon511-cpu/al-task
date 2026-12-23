-- Phase 17.3: shared, atomic security infrastructure for multi-instance deployments.
-- Stores only keyed rate-limit digests and one-way CAPTCHA nonce digests.
-- Error events contain route templates and low-sensitivity metadata only.
begin;

create table private.rate_limit_buckets (
  bucket_hash text primary key,
  hit_times timestamptz[] not null default array[]::timestamptz[],
  updated_at timestamptz not null default statement_timestamp(),
  constraint rate_limit_buckets_hash_format check (bucket_hash ~ '^[0-9a-f]{64}$'),
  constraint rate_limit_buckets_hit_count check (cardinality(hit_times) <= 1000)
);

comment on table private.rate_limit_buckets is
  'Shared sliding-window rate-limit state. Keys are HMAC-SHA256 digests; raw emails, user IDs and IP addresses are never stored.';
alter table private.rate_limit_buckets enable row level security;
revoke all on table private.rate_limit_buckets from public, anon, authenticated, service_role;

create index rate_limit_buckets_updated_idx
  on private.rate_limit_buckets (updated_at);

create or replace function private.shared_rate_limit_hit(
  p_bucket_hash text,
  p_limit integer,
  p_window_ms integer
)
returns table (allowed boolean, retry_after_sec integer)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_now timestamptz := clock_timestamp();
  v_cutoff timestamptz;
  v_existing timestamptz[];
  v_active timestamptz[];
  v_allowed boolean;
  v_retry integer := 0;
begin
  if p_bucket_hash is null or p_bucket_hash !~ '^[0-9a-f]{64}$'
     or p_limit is null or p_limit not between 1 and 1000
     or p_window_ms is null or p_window_ms not between 1000 and 604800000 then
    raise exception 'invalid_shared_rate_limit_request' using errcode = '22023';
  end if;

  v_cutoff := v_now - pg_catalog.make_interval(secs => p_window_ms::double precision / 1000.0);

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('al-task-rate-limit:' || p_bucket_hash, 0)
  );

  insert into private.rate_limit_buckets (bucket_hash, hit_times, updated_at)
  values (p_bucket_hash, array[]::timestamptz[], v_now)
  on conflict (bucket_hash) do nothing;

  select b.hit_times into v_existing
    from private.rate_limit_buckets b
   where b.bucket_hash = p_bucket_hash
   for update;

  select coalesce(
           pg_catalog.array_agg(h.hit_at order by h.hit_at),
           array[]::timestamptz[]
         )
    into v_active
    from pg_catalog.unnest(v_existing) as h(hit_at)
   where h.hit_at > v_cutoff;

  if pg_catalog.cardinality(v_active) >= p_limit then
    v_allowed := false;
    v_retry := greatest(
      1,
      pg_catalog.ceil(
        pg_catalog.extract(
          epoch from (
            v_active[1]
            + pg_catalog.make_interval(secs => p_window_ms::double precision / 1000.0)
            - v_now
          )
        )
      )::integer
    );
  else
    v_allowed := true;
    v_active := pg_catalog.array_append(v_active, v_now);
  end if;

  update private.rate_limit_buckets
     set hit_times = v_active,
         updated_at = v_now
   where bucket_hash = p_bucket_hash;

  -- Bounded opportunistic cleanup. Eight days exceeds the maximum accepted window.
  if pg_catalog.mod(pg_catalog.hashtextextended(p_bucket_hash, 1), 128) = 0 then
    with stale as (
      select b.bucket_hash
        from private.rate_limit_buckets b
       where b.updated_at < v_now - interval '8 days'
       order by b.updated_at
       limit 100
       for update skip locked
    )
    delete from private.rate_limit_buckets b
     where b.bucket_hash in (select s.bucket_hash from stale s);
  end if;

  return query select v_allowed, v_retry;
end;
$function$;

comment on function private.shared_rate_limit_hit(text, integer, integer) is
  'Atomic per-key sliding-window limiter. Uses a transaction advisory lock to coordinate Vercel/server instances.';
revoke all on function private.shared_rate_limit_hit(text, integer, integer) from public, anon, authenticated, service_role;
grant usage on schema private to service_role;
grant execute on function private.shared_rate_limit_hit(text, integer, integer) to service_role;

create or replace function public.service_hit_rate_limit(
  p_bucket_hash text,
  p_limit integer,
  p_window_ms integer
)
returns table (allowed boolean, retry_after_sec integer)
language sql
security invoker
set search_path = ''
as $function$
  select r.allowed, r.retry_after_sec
    from private.shared_rate_limit_hit(p_bucket_hash, p_limit, p_window_ms) r;
$function$;

comment on function public.service_hit_rate_limit(text, integer, integer) is
  'Service-role-only wrapper for the shared atomic rate limiter.';
revoke all on function public.service_hit_rate_limit(text, integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.service_hit_rate_limit(text, integer, integer) to service_role;

create table private.captcha_consumed_nonces (
  nonce_hash text primary key,
  expires_at timestamptz not null,
  consumed_at timestamptz not null default statement_timestamp(),
  constraint captcha_consumed_nonces_hash_format check (nonce_hash ~ '^[0-9a-f]{64}$')
);

comment on table private.captcha_consumed_nonces is
  'One-use CAPTCHA nonces shared by all application instances. Only SHA-256 nonce digests are stored.';
alter table private.captcha_consumed_nonces enable row level security;
revoke all on table private.captcha_consumed_nonces from public, anon, authenticated, service_role;
create index captcha_consumed_nonces_expiry_idx
  on private.captcha_consumed_nonces (expires_at);

create or replace function private.captcha_nonce_consume(
  p_nonce_hash text,
  p_expires_at timestamptz
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_now timestamptz := clock_timestamp();
  v_inserted text;
begin
  if p_nonce_hash is null or p_nonce_hash !~ '^[0-9a-f]{64}$'
     or p_expires_at is null
     or p_expires_at <= v_now
     or p_expires_at > v_now + interval '10 minutes' then
    raise exception 'invalid_captcha_nonce_request' using errcode = '22023';
  end if;

  insert into private.captcha_consumed_nonces (nonce_hash, expires_at, consumed_at)
  values (p_nonce_hash, p_expires_at, v_now)
  on conflict (nonce_hash) do nothing
  returning nonce_hash into v_inserted;

  with expired as (
    select n.nonce_hash
      from private.captcha_consumed_nonces n
     where n.expires_at <= v_now
     order by n.expires_at
     limit 100
     for update skip locked
  )
  delete from private.captcha_consumed_nonces n
   where n.nonce_hash in (select e.nonce_hash from expired e);

  return v_inserted is not null;
end;
$function$;

comment on function private.captcha_nonce_consume(text, timestamptz) is
  'Atomically records a one-use CAPTCHA nonce. Unique-key insert prevents simultaneous replay across instances.';
revoke all on function private.captcha_nonce_consume(text, timestamptz) from public, anon, authenticated, service_role;
grant execute on function private.captcha_nonce_consume(text, timestamptz) to service_role;

create or replace function public.service_consume_captcha_nonce(
  p_nonce_hash text,
  p_expires_at timestamptz
)
returns boolean
language sql
security invoker
set search_path = ''
as $function$
  select private.captcha_nonce_consume(p_nonce_hash, p_expires_at);
$function$;

comment on function public.service_consume_captcha_nonce(text, timestamptz) is
  'Service-role-only wrapper for atomic shared CAPTCHA nonce consumption.';
revoke all on function public.service_consume_captcha_nonce(text, timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.service_consume_captcha_nonce(text, timestamptz) to service_role;

create table private.platform_error_events (
  event_key text primary key,
  route_path text not null,
  route_type text not null,
  http_method text not null,
  error_name text not null,
  error_digest text,
  occurrences integer not null default 1,
  first_seen_at timestamptz not null default statement_timestamp(),
  last_seen_at timestamptz not null default statement_timestamp(),
  constraint platform_error_events_key_format check (event_key ~ '^[0-9a-f]{64}$'),
  constraint platform_error_events_route check (
    char_length(route_path) between 1 and 180
    and route_path ~ '^/([A-Za-z0-9_./]|\\[|\\])+
  ),
  constraint platform_error_events_route_type check (route_type in ('render', 'route', 'action', 'proxy')),
  constraint platform_error_events_method check (http_method in ('GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'OTHER')),
  constraint platform_error_events_error_name check (error_name ~ '^[A-Za-z][A-Za-z0-9_.-]{0,59}$'),
  constraint platform_error_events_digest check (error_digest is null or error_digest ~ '^[A-Za-z0-9_.:-]{1,120}$'),
  constraint platform_error_events_occurrences check (occurrences >= 1)
);

comment on table private.platform_error_events is
  'Aggregated server error metadata only. No raw messages, stack traces, headers, cookies, request query strings, IPs or user identifiers.';
alter table private.platform_error_events enable row level security;
revoke all on table private.platform_error_events from public, anon, authenticated, service_role;
create index platform_error_events_last_seen_idx
  on private.platform_error_events (last_seen_at desc);

create or replace function private.platform_error_record(
  p_event_key text,
  p_route_path text,
  p_route_type text,
  p_method text,
  p_error_name text,
  p_error_digest text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_now timestamptz := clock_timestamp();
begin
  if p_event_key is null or p_event_key !~ '^[0-9a-f]{64}$'
     or p_route_path is null or char_length(p_route_path) not between 1 and 180
     or p_route_path !~ '^/([A-Za-z0-9_./]|\\[|\\])+
     or p_route_type not in ('render', 'route', 'action', 'proxy')
     or p_method not in ('GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'OTHER')
     or p_error_name is null or p_error_name !~ '^[A-Za-z][A-Za-z0-9_.-]{0,59}$'
     or (p_error_digest is not null and p_error_digest !~ '^[A-Za-z0-9_.:-]{1,120}$') then
    raise exception 'invalid_platform_error_event' using errcode = '22023';
  end if;

  insert into private.platform_error_events (
    event_key, route_path, route_type, http_method, error_name, error_digest,
    occurrences, first_seen_at, last_seen_at
  )
  values (
    p_event_key, p_route_path, p_route_type, p_method, p_error_name, p_error_digest,
    1, v_now, v_now
  )
  on conflict (event_key) do update
    set occurrences = least(private.platform_error_events.occurrences + 1, 2147483647),
        last_seen_at = excluded.last_seen_at;

  with expired as (
    select e.event_key
      from private.platform_error_events e
     where e.last_seen_at < v_now - interval '30 days'
     order by e.last_seen_at
     limit 100
     for update skip locked
  )
  delete from private.platform_error_events e
   where e.event_key in (select x.event_key from expired x);

  return true;
end;
$function$;

comment on function private.platform_error_record(text, text, text, text, text, text) is
  'Service-role-only, metadata-only error event recorder with 30-day retention and duplicate aggregation.';
revoke all on function private.platform_error_record(text, text, text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function private.platform_error_record(text, text, text, text, text, text) to service_role;

create or replace function public.service_record_platform_error(
  p_event_key text,
  p_route_path text,
  p_route_type text,
  p_method text,
  p_error_name text,
  p_error_digest text default null
)
returns boolean
language sql
security invoker
set search_path = ''
as $function$
  select private.platform_error_record(
    p_event_key, p_route_path, p_route_type, p_method, p_error_name, p_error_digest
  );
$function$;

comment on function public.service_record_platform_error(text, text, text, text, text, text) is
  'Service-role-only wrapper for safe Next.js request-error aggregation.';
revoke all on function public.service_record_platform_error(text, text, text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.service_record_platform_error(text, text, text, text, text, text) to service_role;

commit;

  ),
  constraint platform_error_events_route_type check (route_type in ('render', 'route', 'action', 'proxy')),
  constraint platform_error_events_method check (http_method in ('GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'OTHER')),
  constraint platform_error_events_error_name check (error_name ~ '^[A-Za-z][A-Za-z0-9_.-]{0,59}$'),
  constraint platform_error_events_digest check (error_digest is null or error_digest ~ '^[A-Za-z0-9_.:-]{1,120}$'),
  constraint platform_error_events_occurrences check (occurrences >= 1)
);

comment on table private.platform_error_events is
  'Aggregated server error metadata only. No raw messages, stack traces, headers, cookies, request query strings, IPs or user identifiers.';
alter table private.platform_error_events enable row level security;
revoke all on table private.platform_error_events from public, anon, authenticated, service_role;
create index platform_error_events_last_seen_idx
  on private.platform_error_events (last_seen_at desc);

create or replace function private.platform_error_record(
  p_event_key text,
  p_route_path text,
  p_route_type text,
  p_method text,
  p_error_name text,
  p_error_digest text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_now timestamptz := clock_timestamp();
begin
  if p_event_key is null or p_event_key !~ '^[0-9a-f]{64}$'
     or p_route_path is null or char_length(p_route_path) not between 1 and 180
     or p_route_path !~ '^/[A-Za-z0-9_./[]-]+$'
     or p_route_type not in ('render', 'route', 'action', 'proxy')
     or p_method not in ('GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'OTHER')
     or p_error_name is null or p_error_name !~ '^[A-Za-z][A-Za-z0-9_.-]{0,59}$'
     or (p_error_digest is not null and p_error_digest !~ '^[A-Za-z0-9_.:-]{1,120}$') then
    raise exception 'invalid_platform_error_event' using errcode = '22023';
  end if;

  insert into private.platform_error_events (
    event_key, route_path, route_type, http_method, error_name, error_digest,
    occurrences, first_seen_at, last_seen_at
  )
  values (
    p_event_key, p_route_path, p_route_type, p_method, p_error_name, p_error_digest,
    1, v_now, v_now
  )
  on conflict (event_key) do update
    set occurrences = least(private.platform_error_events.occurrences + 1, 2147483647),
        last_seen_at = excluded.last_seen_at;

  with expired as (
    select e.event_key
      from private.platform_error_events e
     where e.last_seen_at < v_now - interval '30 days'
     order by e.last_seen_at
     limit 100
     for update skip locked
  )
  delete from private.platform_error_events e
   where e.event_key in (select x.event_key from expired x);

  return true;
end;
$function$;

comment on function private.platform_error_record(text, text, text, text, text, text) is
  'Service-role-only, metadata-only error event recorder with 30-day retention and duplicate aggregation.';
revoke all on function private.platform_error_record(text, text, text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function private.platform_error_record(text, text, text, text, text, text) to service_role;

create or replace function public.service_record_platform_error(
  p_event_key text,
  p_route_path text,
  p_route_type text,
  p_method text,
  p_error_name text,
  p_error_digest text default null
)
returns boolean
language sql
security invoker
set search_path = ''
as $function$
  select private.platform_error_record(
    p_event_key, p_route_path, p_route_type, p_method, p_error_name, p_error_digest
  );
$function$;

comment on function public.service_record_platform_error(text, text, text, text, text, text) is
  'Service-role-only wrapper for safe Next.js request-error aggregation.';
revoke all on function public.service_record_platform_error(text, text, text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.service_record_platform_error(text, text, text, text, text, text) to service_role;

commit;

     or p_route_type not in ('render', 'route', 'action', 'proxy')
     or p_method not in ('GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'OTHER')
     or p_error_name is null or p_error_name !~ '^[A-Za-z][A-Za-z0-9_.-]{0,59}$'
     or (p_error_digest is not null and p_error_digest !~ '^[A-Za-z0-9_.:-]{1,120}$') then
    raise exception 'invalid_platform_error_event' using errcode = '22023';
  end if;

  insert into private.platform_error_events (
    event_key, route_path, route_type, http_method, error_name, error_digest,
    occurrences, first_seen_at, last_seen_at
  )
  values (
    p_event_key, p_route_path, p_route_type, p_method, p_error_name, p_error_digest,
    1, v_now, v_now
  )
  on conflict (event_key) do update
    set occurrences = least(private.platform_error_events.occurrences + 1, 2147483647),
        last_seen_at = excluded.last_seen_at;

  with expired as (
    select e.event_key
      from private.platform_error_events e
     where e.last_seen_at < v_now - interval '30 days'
     order by e.last_seen_at
     limit 100
     for update skip locked
  )
  delete from private.platform_error_events e
   where e.event_key in (select x.event_key from expired x);

  return true;
end;
$function$;

comment on function private.platform_error_record(text, text, text, text, text, text) is
  'Service-role-only, metadata-only error event recorder with 30-day retention and duplicate aggregation.';
revoke all on function private.platform_error_record(text, text, text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function private.platform_error_record(text, text, text, text, text, text) to service_role;

create or replace function public.service_record_platform_error(
  p_event_key text,
  p_route_path text,
  p_route_type text,
  p_method text,
  p_error_name text,
  p_error_digest text default null
)
returns boolean
language sql
security invoker
set search_path = ''
as $function$
  select private.platform_error_record(
    p_event_key, p_route_path, p_route_type, p_method, p_error_name, p_error_digest
  );
$function$;

comment on function public.service_record_platform_error(text, text, text, text, text, text) is
  'Service-role-only wrapper for safe Next.js request-error aggregation.';
revoke all on function public.service_record_platform_error(text, text, text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.service_record_platform_error(text, text, text, text, text, text) to service_role;

commit;

  ),
  constraint platform_error_events_route_type check (route_type in ('render', 'route', 'action', 'proxy')),
  constraint platform_error_events_method check (http_method in ('GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'OTHER')),
  constraint platform_error_events_error_name check (error_name ~ '^[A-Za-z][A-Za-z0-9_.-]{0,59}$'),
  constraint platform_error_events_digest check (error_digest is null or error_digest ~ '^[A-Za-z0-9_.:-]{1,120}$'),
  constraint platform_error_events_occurrences check (occurrences >= 1)
);

comment on table private.platform_error_events is
  'Aggregated server error metadata only. No raw messages, stack traces, headers, cookies, request query strings, IPs or user identifiers.';
alter table private.platform_error_events enable row level security;
revoke all on table private.platform_error_events from public, anon, authenticated, service_role;
create index platform_error_events_last_seen_idx
  on private.platform_error_events (last_seen_at desc);

create or replace function private.platform_error_record(
  p_event_key text,
  p_route_path text,
  p_route_type text,
  p_method text,
  p_error_name text,
  p_error_digest text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_now timestamptz := clock_timestamp();
begin
  if p_event_key is null or p_event_key !~ '^[0-9a-f]{64}$'
     or p_route_path is null or char_length(p_route_path) not between 1 and 180
     or p_route_path !~ '^/[A-Za-z0-9_./[]-]+$'
     or p_route_type not in ('render', 'route', 'action', 'proxy')
     or p_method not in ('GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'OTHER')
     or p_error_name is null or p_error_name !~ '^[A-Za-z][A-Za-z0-9_.-]{0,59}$'
     or (p_error_digest is not null and p_error_digest !~ '^[A-Za-z0-9_.:-]{1,120}$') then
    raise exception 'invalid_platform_error_event' using errcode = '22023';
  end if;

  insert into private.platform_error_events (
    event_key, route_path, route_type, http_method, error_name, error_digest,
    occurrences, first_seen_at, last_seen_at
  )
  values (
    p_event_key, p_route_path, p_route_type, p_method, p_error_name, p_error_digest,
    1, v_now, v_now
  )
  on conflict (event_key) do update
    set occurrences = least(private.platform_error_events.occurrences + 1, 2147483647),
        last_seen_at = excluded.last_seen_at;

  with expired as (
    select e.event_key
      from private.platform_error_events e
     where e.last_seen_at < v_now - interval '30 days'
     order by e.last_seen_at
     limit 100
     for update skip locked
  )
  delete from private.platform_error_events e
   where e.event_key in (select x.event_key from expired x);

  return true;
end;
$function$;

comment on function private.platform_error_record(text, text, text, text, text, text) is
  'Service-role-only, metadata-only error event recorder with 30-day retention and duplicate aggregation.';
revoke all on function private.platform_error_record(text, text, text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function private.platform_error_record(text, text, text, text, text, text) to service_role;

create or replace function public.service_record_platform_error(
  p_event_key text,
  p_route_path text,
  p_route_type text,
  p_method text,
  p_error_name text,
  p_error_digest text default null
)
returns boolean
language sql
security invoker
set search_path = ''
as $function$
  select private.platform_error_record(
    p_event_key, p_route_path, p_route_type, p_method, p_error_name, p_error_digest
  );
$function$;

comment on function public.service_record_platform_error(text, text, text, text, text, text) is
  'Service-role-only wrapper for safe Next.js request-error aggregation.';
revoke all on function public.service_record_platform_error(text, text, text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.service_record_platform_error(text, text, text, text, text, text) to service_role;

commit;
