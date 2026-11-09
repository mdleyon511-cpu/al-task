-- Deposits (incl. TRX quote lock) and withdrawals (minimums, fee, $1 rejection penalty).
begin;
select plan(34);

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'alice@example.test'),
  ('aaaaaaaa-0000-0000-0000-000000000002', 'fin@example.test');
insert into public.admin_user_roles (user_id, role_id)
  select 'aaaaaaaa-0000-0000-0000-000000000002'::uuid, id from public.admin_roles where code = 'finance_admin';
-- TEST-ONLY placeholder addresses, set inside this rolled-back transaction
update public.payment_methods set deposit_address = 'TEST_ONLY_ADDRESS_NOT_REAL_0001', is_enabled = true where code in ('usdt_bep20','trx_tron','usdt_trc20');
update public.payment_methods set withdrawal_enabled = true, withdrawal_network_fee = 1 where code in ('usdt_bep20','usdt_trc20');

select is((select withdrawal_min_gross from public.payment_methods where code = 'usdt_bep20'), 3.00::numeric(12,2), 'BEP20 minimum gross withdrawal is $3');
select is((select withdrawal_min_gross from public.payment_methods where code = 'usdt_trc20'), 5.00::numeric(12,2), 'TRC20 minimum gross withdrawal is $5');
select is((select count(*) from public.payment_methods), 3::bigint, 'three distinct payment methods (native TRX and USDT-TRC20 are separate)');

-- Deposits ---------------------------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select lives_ok($$select public.create_deposit_request((select id from public.payment_methods where code='usdt_bep20'), 10, 'hash-aaaa-0001')$$, 'alice creates a pending deposit request');
select throws_ok($$select public.create_deposit_request((select id from public.payment_methods where code='usdt_bep20'), 10, 'HASH-AAAA-0001')$$, '23505', null, 'the same transaction hash cannot back two requests');
select throws_ok($$select public.create_deposit_request((select id from public.payment_methods where code='usdt_bep20'), 4.99, 'hash-aaaa-0002')$$, '23514', null, 'deposit below $5 is refused');
select throws_ok($$select public.create_deposit_request((select id from public.payment_methods where code='usdt_bep20'), 500.01, 'hash-aaaa-0003')$$, '23514', null, 'deposit above $500 is refused');
select throws_ok($$update public.deposit_requests set status = 'approved'$$, '42501', null, 'users cannot approve deposits directly');
select throws_ok($$select public.admin_review_deposit((select id from public.deposit_requests limit 1), true)$$, '42501', null, 'users cannot approve their own deposit');
select throws_ok($$select public.create_deposit_request((select id from public.payment_methods where code='trx_tron'), 20, 'hash-trx-0001')$$, '23514', null, 'TRX deposit requires a rate quote');
reset role;

insert into public.exchange_rate_quotes (id, user_id, payment_method_id, asset, rate_usd, rate_source, quoted_at, expires_at, usd_amount, required_asset_amount)
  select '00000000-0000-0000-0000-0000000000e1', '11111111-1111-1111-1111-111111111111', id, 'TRX', 0.25, 'test', now() - interval '15 minutes', now() - interval '5 minutes', 20, 80 from public.payment_methods where code = 'trx_tron';
insert into public.exchange_rate_quotes (id, user_id, payment_method_id, asset, rate_usd, rate_source, usd_amount, required_asset_amount, expires_at)
  select '00000000-0000-0000-0000-0000000000e2', '11111111-1111-1111-1111-111111111111', id, 'TRX', 0.25, 'test', 20, 80, now() + interval '10 minutes' from public.payment_methods where code = 'trx_tron';
select throws_ok($$insert into public.exchange_rate_quotes (user_id, payment_method_id, asset, rate_usd, rate_source, usd_amount, required_asset_amount, expires_at)
  select '11111111-1111-1111-1111-111111111111', id, 'TRX', 0.25, 'test', 20, 80, now() + interval '11 minutes' from public.payment_methods where code = 'trx_tron'$$,
  '23514', null, 'a quote cannot be locked for more than 10 minutes');
select throws_ok($$update public.exchange_rate_quotes set rate_usd = 1$$, '23001', null, 'saved quotes are immutable');

set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select throws_ok($$select public.create_deposit_request((select id from public.payment_methods where code='trx_tron'), 20, 'hash-trx-0002', '00000000-0000-0000-0000-0000000000e1')$$, '23514', null, 'an expired quote is refused (fresh rate required)');
select lives_ok($$select public.create_deposit_request((select id from public.payment_methods where code='trx_tron'), 20, 'hash-trx-0003', '00000000-0000-0000-0000-0000000000e2')$$, 'a valid locked quote is accepted');
select throws_ok($$select public.create_deposit_request((select id from public.payment_methods where code='trx_tron'), 20, 'hash-trx-0004', '00000000-0000-0000-0000-0000000000e2')$$, '23505', null, 'a quote cannot be reused');
reset role;

-- Finance admin cannot approve his own deposit ----------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$select public.create_deposit_request((select id from public.payment_methods where code='usdt_bep20'), 5, 'hash-fin-0001')$$, 'finance admin creates his own deposit');
select throws_ok($$select public.admin_review_deposit((select id from public.deposit_requests where user_id = 'aaaaaaaa-0000-0000-0000-000000000002'), true)$$, '42501', null, 'an admin cannot approve his own deposit');
select lives_ok($$select public.admin_review_deposit((select id from public.deposit_requests where tx_hash = 'hash-aaaa-0001'), true)$$, 'finance admin approves alice''s deposit');
select throws_ok($$select public.admin_review_deposit((select id from public.deposit_requests where tx_hash = 'hash-aaaa-0001'), true)$$, '23514', null, 'a deposit cannot be approved twice');
reset role;
select is((select available_balance from public.wallets where user_id = '11111111-1111-1111-1111-111111111111'), 10::numeric(20,8), 'approved deposit credited the wallet exactly once');

-- Withdrawals ------------------------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select throws_ok($$select public.request_withdrawal((select id from public.payment_methods where code='usdt_bep20'), 2.99, '0x1111111111111111111111111111111111111111')$$, '23514', null, 'below the $3 BEP20 minimum');
select throws_ok($$select public.request_withdrawal((select id from public.payment_methods where code='usdt_trc20'), 4.99, 'T1111111111111111111111111111111111')$$, '23514', null, 'below the $5 TRC20 minimum');
select lives_ok($$select public.request_withdrawal((select id from public.payment_methods where code='usdt_bep20'), 10, '0x1111111111111111111111111111111111111111', '00000000-0000-0000-0000-0000000000f1')$$, 'alice requests a $10 withdrawal');
select throws_ok($$select public.admin_reject_withdrawal('00000000-0000-0000-0000-0000000000f1', 'self')$$, '42501', null, 'alice cannot process withdrawals');
reset role;
select is((select (available_balance, reserved_balance)::text from public.wallets where user_id = '11111111-1111-1111-1111-111111111111'), '(0.00000000,10.00000000)', 'gross amount moved from Available to Reserved');
select is((select (amount_gross, network_fee, net_amount)::text from public.withdrawal_requests where id = '00000000-0000-0000-0000-0000000000f1'), '(10.00,1.0000,9.0000)', 'fee is deducted from the requested amount (net = gross - fee)');

set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$select public.admin_reject_withdrawal('00000000-0000-0000-0000-0000000000f1', 'address mismatch')$$, 'finance admin rejects the withdrawal');
reset role;
select is((select (available_balance, reserved_balance)::text from public.wallets where user_id = '11111111-1111-1111-1111-111111111111'), '(9.00000000,0.00000000)', '$10 rejected: $1 penalty kept, $9 returned to Available');
select is((select count(*) from public.wallet_transactions where related_entity_id = '00000000-0000-0000-0000-0000000000f1' and transaction_type in ('withdrawal_release','withdrawal_penalty')), 2::bigint, 'release and penalty are separate auditable ledger entries');
select is((select rejection_penalty from public.withdrawal_requests where id = '00000000-0000-0000-0000-0000000000f1'), 1.00::numeric(12,2), 'penalty is stored on the request');

set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select lives_ok($$select public.request_withdrawal((select id from public.payment_methods where code='usdt_bep20'), 3, '0x1111111111111111111111111111111111111111', '00000000-0000-0000-0000-0000000000f2')$$, 'exactly the $3 minimum is accepted');
select throws_ok($$select public.request_withdrawal((select id from public.payment_methods where code='usdt_bep20'), 50, '0x1111111111111111111111111111111111111111')$$, '23514', null, 'withdrawal above the available balance is refused');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$select public.admin_complete_withdrawal('00000000-0000-0000-0000-0000000000f2', '0xabcdef1234567890')$$, 'finance admin completes with a payout hash');
reset role;
select is((select (reserved_balance, total_withdrawn)::text from public.wallets where user_id = '11111111-1111-1111-1111-111111111111'), '(0.00000000,3.00000000)', 'completed payout clears the hold and counts as withdrawn');

select * from finish();
rollback;
