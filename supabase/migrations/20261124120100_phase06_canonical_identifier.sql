-- =============================================================================
-- AL Task - Phase 06 - canonical identifier decoding (YouTube / any non-Latin handle) + Facebook id links
-- Promoted from the Phase 05 PROPOSED migration (same tested logic, renamed helper objects).
-- Problem: Phase 02 private.normalize_network_identifier() did not percent-decode, so one non-Latin channel typed
-- literally and the same channel from a browser link got different identities and could be linked by two users.
-- Impact on existing rows: only rows whose normalized_identifier contains a %XX escape change. The migration ABORTS
-- (nothing changes) if two live rows of one network would collide after decoding. Every change is logged in
-- private.identifier_backfill_log so the rollback restores the exact old values.
-- DRY RUN (read-only, run first):
--   select id, network_id, status, normalized_identifier, private.normalize_network_identifier(normalized_identifier)
--     from public.user_network_accounts where normalized_identifier ~ '%[0-9a-f]{2}';
-- Known residual limit (documented): a handle and the numeric id / DID of the SAME account are different identities.
-- =============================================================================

create or replace function private.pct_decode(p_input text)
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
comment on function private.pct_decode(text) is 'Phase 06 helper: strict, UTF-8-only percent decoding; returns the input unchanged when it cannot be decoded safely.';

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
  -- Facebook numeric profile links keep their id: ".../profile.php?id=123" is the identity "profile.php?id=123"
  -- (without this every such link would collapse to "profile.php" and block all other users).
  if v ~ '^(https?://)?([a-z0-9-]+\.)*facebook\.com/profile\.php\?([^#]*&)?id=[0-9]+' then
    return 'profile.php?id=' || substring(v from '[?&]id=([0-9]+)');
  end if;
  v := regexp_replace(v, '[?#].*$', '');
  v := regexp_replace(v, '^[a-z][a-z0-9+.-]*://', '');
  v := regexp_replace(v, '^www\.', '');
  v := regexp_replace(v, '/+$', '');
  if position('/' in v) > 0 then
    v := substring(v from '([^/]+)$');
  end if;
  v := regexp_replace(v, '^@+', '');
  v := lower(private.pct_decode(v));    -- NEW: canonical form is the decoded one
  return nullif(v, '');
end;
$$;

-- Backfill with a restore log; abort on collisions.
create table private.identifier_backfill_log (
  account_id uuid primary key,
  old_value  text not null,
  new_value  text not null,
  changed_at timestamptz not null default now()
);
revoke all on private.identifier_backfill_log from public, anon, authenticated;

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
insert into private.identifier_backfill_log (account_id, old_value, new_value)
  select id, normalized_identifier, private.normalize_network_identifier(normalized_identifier)
    from public.user_network_accounts
   where normalized_identifier ~ '%[0-9a-f]{2}' and private.normalize_network_identifier(normalized_identifier) <> normalized_identifier;
update public.user_network_accounts a set normalized_identifier = b.new_value
  from private.identifier_backfill_log b where b.account_id = a.id;
alter table public.user_network_accounts enable trigger una_guard_update;


comment on function private.normalize_network_identifier(text) is 'Normalizes a network username/URL for duplicate detection: strips scheme/query, takes the last path segment, percent-decodes (strict UTF-8), keeps Facebook profile.php ids.';
