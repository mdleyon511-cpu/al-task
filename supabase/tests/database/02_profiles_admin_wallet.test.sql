-- Profile isolation, admin privilege separation, wallet/ledger protection.
begin;
select plan(26);

-- fresh database: no default Super Admin exists (run BEFORE fixtures below)
select is((select count(*) from public.admin_user_roles), 0::bigint, 'no default Super Admin is seeded');

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'alice@example.test'),
  ('22222222-2222-2222-2222-222222222222', 'bob@example.test'),
  ('aaaaaaaa-0000-0000-0000-000000000001', 'super@example.test'),
  ('aaaaaaaa-0000-0000-0000-000000000002', 'finance@example.test'),
  ('aaaaaaaa-0000-0000-0000-000000000003', 'support@example.test');
insert into public.admin_user_roles (user_id, role_id)
  select 'aaaaaaaa-0000-0000-0000-000000000001', id from public.admin_roles where code = 'super_admin';
insert into public.admin_user_roles (user_id, role_id)
  select 'aaaaaaaa-0000-0000-0000-000000000002', id from public.admin_roles where code = 'finance_admin';
insert into public.admin_user_roles (user_id, role_id)
  select 'aaaaaaaa-0000-0000-0000-000000000003', id from public.admin_roles where code = 'support_admin';

select is((select count(*) from public.wallets where user_id in
  ('11111111-1111-1111-1111-111111111111','22222222-2222-2222-2222-222222222222')), 2::bigint,
  'signup trigger creates one wallet per user');
select is((select count(*) from public.user_roles where user_id = '11111111-1111-1111-1111-111111111111'), 2::bigint,
  'one account gets both worker and advertiser roles');

-- Alice ------------------------------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';

select is((select count(*) from public.profiles), 1::bigint, 'alice sees only her own profile');
select lives_ok($$update public.profiles set city = 'Dhaka' where id = '11111111-1111-1111-1111-111111111111'$$, 'alice can edit her profile');
select throws_ok($$update public.profiles set account_status = 'active' where id = '11111111-1111-1111-1111-111111111111'$$,
  '42501', null, 'alice cannot touch account_status');
select lives_ok($$update public.profiles set city = 'Hacked' where id = '22222222-2222-2222-2222-222222222222'$$,
  'updating another profile is a silent no-op under RLS');
select throws_ok($$insert into public.admin_user_roles (user_id, role_id) select '11111111-1111-1111-1111-111111111111', id from public.admin_roles where code='super_admin'$$,
  '42501', null, 'alice cannot insert herself into admin roles');
select throws_ok($$select public.admin_assign_role('11111111-1111-1111-1111-111111111111', 'super_admin')$$,
  '42501', null, 'alice cannot call admin_assign_role');
select is((select count(*) from public.wallets), 1::bigint, 'alice sees only her own wallet');
select throws_ok($$update public.wallets set available_balance = 1000000 where user_id = '11111111-1111-1111-1111-111111111111'$$,
  '42501', null, 'alice cannot credit her own wallet');
select throws_ok($$insert into public.wallet_transactions (wallet_id, user_id, transaction_type, available_delta, available_balance_after, reserved_balance_after, idempotency_key)
  select id, user_id, 'deposit_credit', 100, 100, 0, 'x' from public.wallets limit 1$$, '42501', null, 'alice cannot write ledger rows');
select throws_ok($$select public.admin_adjust_wallet('22222222-2222-2222-2222-222222222222', 50, 'gift', 'k1')$$,
  '42501', null, 'alice cannot call admin_adjust_wallet');
select throws_ok($$select private.apply_wallet_transaction('11111111-1111-1111-1111-111111111111','deposit_credit',100,0,'k',null,null,null,null,'{}')$$,
  '42501', null, 'alice cannot call the private ledger writer');
reset role;

-- postgres: bob city untouched
select is((select city from public.profiles where id = '22222222-2222-2222-2222-222222222222'), null,
  'bob profile was not modified by alice');

-- Support admin lacks wallets.adjust ---------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok($$select public.admin_adjust_wallet('11111111-1111-1111-1111-111111111111', 50, 'x', 'k2')$$,
  '42501', null, 'support admin cannot adjust wallets (missing permission)');
select is((select count(*) from public.wallets where user_id = '11111111-1111-1111-1111-111111111111'), 0::bigint,
  'support admin cannot read another user''s wallet');
reset role;

-- Finance admin ----------------------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$select public.admin_adjust_wallet('11111111-1111-1111-1111-111111111111', 50, 'test funding', 'k3')$$,
  'finance admin can adjust a wallet');
select lives_ok($$select public.admin_adjust_wallet('11111111-1111-1111-1111-111111111111', 50, 'test funding', 'k3')$$,
  'same idempotency key replays safely');
select throws_ok($$select public.admin_adjust_wallet('11111111-1111-1111-1111-111111111111', -500, 'too much', 'k4')$$,
  '23514', null, 'negative balance is refused');
select throws_ok($$select public.admin_assign_role('22222222-2222-2222-2222-222222222222', 'moderator')$$,
  '42501', null, 'finance admin cannot assign admin roles');
reset role;

select is((select available_balance from public.wallets where user_id = '11111111-1111-1111-1111-111111111111'),
  50::numeric(20,8), 'wallet holds 50 once despite the replayed key');
select throws_ok($$update public.wallet_transactions set description = 'edited'$$, '23001', null, 'ledger rows cannot be updated');
select throws_ok($$update public.wallets set available_balance = 1 where user_id = '11111111-1111-1111-1111-111111111111'$$,
  '23001', null, 'balances cannot be changed outside the ledger, even by the owner role');
select is((select count(*) from public.admin_activity_logs where action = 'adjust_wallet'), 2::bigint,
  'every admin adjustment CALL is audited (the idempotent replay is logged too, but moves no money)');
select throws_ok($$delete from public.admin_activity_logs$$, '23001', null, 'audit log cannot be deleted');

select * from finish();
rollback;
