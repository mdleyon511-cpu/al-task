-- =============================================================================
-- PROPOSED (NOT part of the Phase 05 migration chain, NOT applied anywhere). OWNER DECISION REQUIRED.
-- Problem: Phase 02 private.normalize_network_identifier() lower-cases and takes the last path segment but does NOT
-- percent-decode. A non-Latin handle typed literally ("한글채널") and the same handle from a browser link
-- ("@%ED%95%9C%EA%B8%80%EC%B1%84%EB%84%90") therefore get different normalized_identifier values, so
-- una_live_identifier_key does not stop two users from linking the same channel.
-- Fix: decode valid UTF-8 percent-escapes after the last path segment is taken; anything malformed, containing a
-- path separator, whitespace or control character after decoding stays as typed (it is rejected by the app anyway).
-- Impact on EXISTING rows: only rows whose normalized_identifier contains a '%XX' escape change. The migration
-- aborts (nothing is changed) if two live rows of one network would collide after decoding; resolve those by hand.
-- Every change is logged to private.p05_normalizer_backfill so the rollback can restore the exact old values.
-- Apply to a scratch/staging copy first. Never apply to production without reviewing the dry-run query below.
--
-- DRY RUN (read-only):
--   select id, network_id, status, normalized_identifier, private.p05_pct_decode(normalized_identifier) as decoded
--     from public.user_network_accounts where normalized_identifier ~ '%[0-9a-f]{2}';
-- =============================================================================
begin;

create or replace function private.p05_pct_decode(p_input text)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  m text[];
  b bytea := ''::bytea;
  v text;
begin
  if p_input is null or p_input !~ '%[0-9A-Fa-f]{2}' then
    return p_input;
  end if;
  for m in select regexp_matches(p_input, '(%[0-9A-Fa-f]{2}|[^%]+|%)', 'g') loop
    if m[1] ~ '^%[0-9A-Fa-f]{2}$' then
      b := b || decode(substr(m[1], 2, 2), 'hex');
    else
      b := b || convert_to(m[1], 'UTF8');
    end if;
  end loop;
  begin
    v := convert_from(b, 'UTF8');         -- invalid UTF-8 -> error -> keep the input unchanged
  exception when others then
    return p_input;
  end;
  if v ~ '[[:cntrl:][:space:]/\\]' then    -- a decoded separator / whitespace / control char would change the meaning
    return p_input;
  end if;
  return v;
end;
$$;
comment on function private.p05_pct_decode(text) is 'PROPOSED Phase 05 helper: strict, UTF-8-only percent decoding; returns the input unchanged when it cannot be decoded safely.';

create or replace function private.normalize_network_identifier(p_input text)
returns text
language plpgsql
stable                                      -- convert_from() is STABLE; no index or generated column depends on this function
set search_path = ''
as $$
declare
  v text;
begin
  v := lower(btrim(coalesce(p_input, '')));
  v := regexp_replace(v, '[?#].*$', '');
  v := regexp_replace(v, '^[a-z][a-z0-9+.-]*://', '');
  v := regexp_replace(v, '^www\.', '');
  v := regexp_replace(v, '/+$', '');
  if position('/' in v) > 0 then
    v := substring(v from '([^/]+)$');
  end if;
  v := regexp_replace(v, '^@+', '');
  v := lower(private.p05_pct_decode(v));    -- NEW: canonical form is the decoded one
  return nullif(v, '');
end;
$$;

-- Backfill with a restore log; abort on collisions.
create table private.p05_normalizer_backfill (
  account_id uuid primary key,
  old_value  text not null,
  new_value  text not null,
  changed_at timestamptz not null default now()
);
revoke all on private.p05_normalizer_backfill from public, anon, authenticated;

do $$
declare
  n_collide int;
begin
  select count(*) into n_collide from (
    select network_id, private.normalize_network_identifier(normalized_identifier) as nv
      from public.user_network_accounts
     where status in ('pending', 'manual_review', 'verified')
     group by 1, 2 having count(*) > 1) c;
  if n_collide > 0 then
    raise exception 'PROPOSED migration aborted: % live identifier collision(s) would appear after decoding. Resolve them first (see dry-run query).', n_collide;
  end if;
end $$;

alter table public.user_network_accounts disable trigger una_guard_update;   -- the guard forbids changing normalized_identifier
insert into private.p05_normalizer_backfill (account_id, old_value, new_value)
  select id, normalized_identifier, private.normalize_network_identifier(normalized_identifier)
    from public.user_network_accounts
   where normalized_identifier ~ '%[0-9a-f]{2}' and private.normalize_network_identifier(normalized_identifier) <> normalized_identifier;
update public.user_network_accounts a set normalized_identifier = b.new_value
  from private.p05_normalizer_backfill b where b.account_id = a.id;
alter table public.user_network_accounts enable trigger una_guard_update;

commit;
