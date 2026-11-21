-- Phase 05 (audit fix): the actor foreign key must never make the append-only history rewritable.
-- Deleting a profile that appears as actor must FAIL (restrict) and leave every history row untouched.
begin;
select plan(8);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000007a1', 'fk-admin@example.test'),
  ('00000000-0000-0000-0000-0000000007a2', 'fk-worker@example.test');
insert into public.user_network_accounts (id, user_id, network_id, account_username, normalized_identifier, declared_profile_photo, declared_profile_public)
  select '00000000-0000-0000-0000-0000000007b1', '00000000-0000-0000-0000-0000000007a2', id, 'fk1', 'fk1', true, true from public.networks order by sort_order limit 1;
insert into public.network_account_events (id, user_network_account_id, user_id, network_id, action, previous_status, new_status, actor_type, actor_id)
  select '00000000-0000-0000-0000-0000000007c1', a.id, a.user_id, a.network_id, 'status_changed', 'pending', 'verified', 'admin', '00000000-0000-0000-0000-0000000007a1'
    from public.user_network_accounts a where a.id = '00000000-0000-0000-0000-0000000007b1';

select is((select confdeltype::text from pg_constraint where conrelid = 'public.network_account_events'::regclass and contype = 'f' and confrelid = 'public.profiles'::regclass and conkey = (select array_agg(attnum) from pg_attribute where attrelid = 'public.network_account_events'::regclass and attname = 'actor_id')),
          'r', 'actor_id FK is ON DELETE RESTRICT (not SET NULL, which would be an UPDATE of an immutable row)');

-- Isolate the actor FK: lift every OTHER restriction on profiles inside this (rolled-back) transaction, so that the result
-- cannot be explained by wallets / roles / logs already blocking the delete.
do $$ declare r record; begin
  for r in select conrelid::regclass as t, conname from pg_constraint
            where confrelid = 'public.profiles'::regclass and contype = 'f' and conrelid <> 'public.network_account_events'::regclass
  loop execute format('alter table %s drop constraint %I', r.t, r.conname); end loop;
end $$;

select throws_ok($$delete from public.profiles where id = '00000000-0000-0000-0000-0000000007a1'$$, '23503', null, 'deleting an admin profile that acted in the history is refused (foreign_key_violation / restrict)');
select is((select actor_id from public.network_account_events where id = '00000000-0000-0000-0000-0000000007c1'), '00000000-0000-0000-0000-0000000007a1'::uuid, 'the history row still names the actor (not nulled)');
select is((select count(*) from public.profiles where id = '00000000-0000-0000-0000-0000000007a1'), 1::bigint, 'the profile still exists');
select throws_ok($$update public.network_account_events set actor_id = null where id = '00000000-0000-0000-0000-0000000007c1'$$, '23001', null, 'append-only trigger still refuses UPDATE');
select throws_ok($$delete from public.network_account_events where id = '00000000-0000-0000-0000-0000000007c1'$$, '23001', null, 'append-only trigger still refuses DELETE');
select throws_ok($$truncate public.network_account_events$$, '23001', null, 'append-only trigger still refuses TRUNCATE');
select is((select count(*) from public.network_account_events where id = '00000000-0000-0000-0000-0000000007c1'), 1::bigint, 'audit history preserved');

select * from finish();
rollback;
