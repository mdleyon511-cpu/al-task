-- Rollback of the Phase 06 canonical identifier change (20261124120100) (restores the Phase 02 function and the old identifiers).
begin;
alter table public.user_network_accounts disable trigger una_guard_update;
update public.user_network_accounts a set normalized_identifier = b.old_value
  from private.identifier_backfill_log b where b.account_id = a.id and a.normalized_identifier = b.new_value;
alter table public.user_network_accounts enable trigger una_guard_update;
drop table if exists private.identifier_backfill_log;

create or replace function private.normalize_network_identifier(p_input text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text;
begin
  v := lower(btrim(coalesce(p_input, '')));
  v := regexp_replace(v, '[?#].*$', '');            -- drop query string / fragment
  v := regexp_replace(v, '^[a-z][a-z0-9+.-]*://', ''); -- drop scheme
  v := regexp_replace(v, '^www\.', '');
  v := regexp_replace(v, '/+$', '');                 -- drop trailing slashes
  if position('/' in v) > 0 then
    v := substring(v from '([^/]+)$');               -- keep last path segment
  end if;
  v := regexp_replace(v, '^@+', '');
  return nullif(v, '');
end;
$$;
drop function if exists private.pct_decode(text);
commit;
