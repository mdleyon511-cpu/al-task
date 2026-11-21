-- Rollback of 20261117120000_phase05_network_account_management.sql (run manually, only if needed).
-- WARNING: drops the Phase 05 history table (its rows are lost). Phase 02 data is untouched.
drop function if exists public.admin_list_network_account_events(uuid);
drop function if exists public.admin_list_network_account_verifications(uuid);
drop function if exists public.admin_set_network_account_status(uuid, public.network_account_status, text);
alter table public.user_network_accounts
  drop constraint if exists una_username_length, drop constraint if exists una_url_length,
  drop constraint if exists una_url_scheme, drop constraint if exists una_username_clean;
drop trigger if exists una_record_event_ins on public.user_network_accounts;
drop trigger if exists una_record_event_upd on public.user_network_accounts;
drop table if exists public.network_account_events;
drop function if exists private.record_network_account_event();
grant select (review_note, reviewed_by) on public.network_account_verification_requests to authenticated;
-- Restore the Phase 02 definition of unlink_network_account (rejected -> raw trigger error again).
create or replace function public.unlink_network_account(p_account_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_acc public.user_network_accounts%rowtype;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  select * into v_acc from public.user_network_accounts a where a.id = p_account_id and a.user_id = v_uid for update;
  if not found then raise exception 'network_account_not_found' using errcode = 'no_data_found'; end if;
  if v_acc.status = 'unlinked' then return; end if;
  update public.network_account_verification_requests r set status = 'cancelled'
   where r.user_network_account_id = v_acc.id and r.status in ('pending', 'manual_review');
  update public.user_network_accounts a set status = 'unlinked', unlinked_at = now() where a.id = v_acc.id;
end; $$;
-- Restore the Phase 02 guard (manual_review -> pending allowed again).
create or replace function private.guard_network_account_update()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (new.id, new.user_id, new.network_id, new.normalized_identifier, new.account_username, new.account_url, new.created_at)
     is distinct from (old.id, old.user_id, old.network_id, old.normalized_identifier, old.account_username, old.account_url, old.created_at) then
    raise exception 'Network account owner, network, identifier, username and URL are immutable' using errcode = 'restrict_violation';
  end if;
  if new.status is distinct from old.status then
    if old.status in ('rejected', 'unlinked') then raise exception 'Network account status % is final', old.status using errcode = 'restrict_violation'; end if;
    if old.status = 'verified' and new.status <> 'unlinked' then raise exception 'A verified network account can only be unlinked' using errcode = 'restrict_violation'; end if;
    if new.status = 'verified' and not exists (select 1 from public.network_account_evidence e where e.user_network_account_id = new.id and e.meets_requirements) then
      raise exception 'verification_evidence_required' using errcode = 'check_violation'; end if;
  end if;
  return new;
end; $$;
