-- Review mode follows campaign type; every submission needs exactly one screenshot path.
-- Fixture: trusted-server style Pro/regular campaign helper (pg_temp.mk_campaign).
begin;
select plan(28);

insert into auth.users (id, email)
  select ('00000000-0000-0000-0000-0000000002' || lpad(g::text, 2, '0'))::uuid, 'w' || g || '@example.test' from generate_series(1, 5) g;
insert into auth.users (id, email) values ('11111111-1111-1111-1111-111111111111', 'adv@example.test'), ('aaaaaaaa-0000-0000-0000-000000000001', 'super@example.test'), ('aaaaaaaa-0000-0000-0000-000000000003', 'sup@example.test');
insert into public.admin_user_roles (user_id, role_id) select 'aaaaaaaa-0000-0000-0000-000000000001', id from public.admin_roles where code = 'super_admin';
insert into public.admin_user_roles (user_id, role_id) select 'aaaaaaaa-0000-0000-0000-000000000003', id from public.admin_roles where code = 'support_admin';
insert into public.networks (id, name, slug, sort_order) values ('00000000-0000-0000-0000-0000000000a1', 'ZZ One', 'zz-one', 901), ('00000000-0000-0000-0000-0000000000a2', 'ZZ Two', 'zz-two', 902);
insert into public.services (id, network_id, service_name, service_slug, service_category, advertiser_price_per_1000, worker_reward_per_1000, platform_commission_per_1000) values
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000a1', 'Auto', 'auto', 'c', 10, 7, 3);
insert into public.service_instruction_templates (service_id, title, instructions) values ('00000000-0000-0000-0000-0000000000b1', 'T1', 'Original instructions');
insert into public.user_network_accounts (user_id, network_id, account_username, normalized_identifier, status, declared_profile_photo, declared_profile_public)
  select id, '00000000-0000-0000-0000-0000000000a1', 'u', 'user' || id::text, 'pending', true, true from public.profiles where id::text like '00000000-0000-0000-0000-0000000002%';

-- Fixture: a verified account now needs trusted evidence first (accounts always start pending).
insert into public.network_account_evidence (user_network_account_id, user_id, source, profile_photo_present, profile_is_public, public_post_count, observed_identifier, identity_matches, required_public_posts)
  select a.id, a.user_id, 'automatic', true, true, 99, a.normalized_identifier, false, 0 from public.user_network_accounts a where a.status = 'pending';
update public.user_network_accounts set status = 'verified', verified_at = now() where status = 'pending';
select private.apply_wallet_transaction('11111111-1111-1111-1111-111111111111', 'deposit_credit', 100, 0, 'fund-adv', null, null, null, null, '{}');
create function pg_temp.mk_campaign(p_id uuid, p_type public.campaign_type, p_mode public.review_mode, p_service uuid,
                                      p_qty integer default 5, p_network uuid default null)
returns uuid language plpgsql as $f$
declare
  v_budget numeric(20,8) := p_qty * 20::numeric / 1000;
  v_tx uuid;
begin
  v_tx := private.apply_wallet_transaction('11111111-1111-1111-1111-111111111111', 'campaign_charge', -v_budget, 0, 'tc:' || p_id::text, 'campaign', p_id, 'test charge', null);
  insert into public.campaigns (id, advertiser_id, service_id, campaign_type, review_mode, target_url, quantity_total,
    budget_total, advertiser_price_snapshot, worker_reward_snapshot, platform_commission_snapshot, instructions_snapshot, charge_transaction_id)
  values (p_id, '11111111-1111-1111-1111-111111111111', p_service, p_type, p_mode, 'https://t.example/' || p_id::text, p_qty,
    v_budget, 20, 14, 6, 'test instructions', v_tx);
  if p_type = 'pro' then
    insert into public.pro_campaign_details (campaign_id, network_id, category, title, description, proof_requirements)
    values (p_id, p_network, 'survey', 'Pro', 'desc', 'screenshot');
  end if;
  return p_id;
end $f$;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select lives_ok($$select public.launch_campaign('00000000-0000-0000-0000-0000000000b1'::uuid, 'https://t.example/r1', 10, null, null, null, 'cccccccc-0000-0000-0000-000000000001'::uuid)$$, 'advertiser launches a regular campaign');
reset role;
select is((select review_mode::text from public.campaigns where id = 'cccccccc-0000-0000-0000-000000000001'), 'automatic', 'a regular campaign always uses automatic review');
select ok(not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'services' and column_name = 'review_mode'), 'a service has no review-mode setting that could override the campaign type');
select throws_ok($$select pg_temp.mk_campaign('cccccccc-0000-0000-0000-000000000002', 'regular', 'manual', '00000000-0000-0000-0000-0000000000b1')$$, '23514', null, 'invalid combination refused: regular + manual');
select throws_ok($$select pg_temp.mk_campaign('cccccccc-0000-0000-0000-000000000003', 'pro', 'automatic', null)$$, '23514', null, 'invalid combination refused: pro + automatic');
select lives_ok($$select pg_temp.mk_campaign('cccccccc-0000-0000-0000-000000000004', 'pro', 'manual', null)$$, 'valid combination: pro + manual (general Pro campaign)');
select lives_ok($$select pg_temp.mk_campaign('cccccccc-0000-0000-0000-000000000005', 'regular', 'automatic', '00000000-0000-0000-0000-0000000000b1')$$, 'valid combination: regular + automatic');
select throws_ok($$update public.campaigns set review_mode = 'manual' where id = 'cccccccc-0000-0000-0000-000000000001'$$, '23001', null, 'a launched campaign cannot switch review mode');
select throws_ok($$select pg_temp.mk_campaign('cccccccc-0000-0000-0000-000000000006', 'regular', 'automatic', null)$$, '23514', null, 'a regular campaign must reference a service');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000201","role":"authenticated"}';
select lives_ok($$select public.reserve_task('cccccccc-0000-0000-0000-000000000001')$$, 'worker w1 reserves the regular campaign');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000201","role":"authenticated"}';
select lives_ok($$select public.submit_task((select id from public.task_reservations where worker_id = '00000000-0000-0000-0000-000000000201' and status = 'active'), 'shots/w1.png', null)$$, 'screenshot only, no note: succeeds');
reset role;
select is((select status::text from public.task_submissions where worker_id = '00000000-0000-0000-0000-000000000201'), 'in_queue', 'a regular submission starts In Queue (automatic review)');
select is((select proof_note from public.task_submissions where worker_id = '00000000-0000-0000-0000-000000000201'), null, 'proof_note stays optional');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000202","role":"authenticated"}';
select lives_ok($$select public.reserve_task('cccccccc-0000-0000-0000-000000000004')$$, 'worker w2 reserves the general Pro campaign');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000202","role":"authenticated"}';
select lives_ok($$select public.submit_task((select id from public.task_reservations where worker_id = '00000000-0000-0000-0000-000000000202' and status = 'active'), 'shots/w2.png', 'my note')$$, 'screenshot + note: succeeds');
reset role;
select is((select status::text from public.task_submissions where worker_id = '00000000-0000-0000-0000-000000000202'), 'pending', 'a Pro submission starts Pending (manual review)');
select is((select proof_note from public.task_submissions where worker_id = '00000000-0000-0000-0000-000000000202'), 'my note', 'the optional note is stored when given');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000203","role":"authenticated"}';
select lives_ok($$select public.reserve_task('cccccccc-0000-0000-0000-000000000001')$$, 'worker w3 reserves for the screenshot-rule tests');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000203","role":"authenticated"}';
select throws_ok($$select public.submit_task((select id from public.task_reservations where worker_id = '00000000-0000-0000-0000-000000000203' and status = 'active'), null, 'only a note')$$, '23514', 'proof_screenshot_required', 'a submission without a screenshot fails (note only)');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000203","role":"authenticated"}';
select throws_ok($$select public.submit_task((select id from public.task_reservations where worker_id = '00000000-0000-0000-0000-000000000203' and status = 'active'), '   ', null)$$, '23514', 'proof_screenshot_required', 'a blank screenshot path fails');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000203","role":"authenticated"}';
select throws_ok($$select public.submit_task((select id from public.task_reservations where worker_id = '00000000-0000-0000-0000-000000000203' and status = 'active'), '../other/user.png', null)$$, '23514', null, 'a path with .. segments is refused');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000203","role":"authenticated"}';
select throws_ok($$select public.submit_task((select id from public.task_reservations where worker_id = '00000000-0000-0000-0000-000000000203' and status = 'active'), 'shots/w1.png', null)$$, '23505', 'proof_screenshot_already_used', 'one screenshot file cannot back two submissions');
reset role;
select is((select count(*) from public.task_submissions where worker_id = '00000000-0000-0000-0000-000000000203'), 0::bigint, 'failed submissions leave no row and consume no slot');
select is((select submitted_count from public.campaigns where id = 'cccccccc-0000-0000-0000-000000000001'), 1, 'only the one valid submission counted against the campaign');
select throws_ok($$insert into public.task_submissions (campaign_id, worker_id, reservation_id, proof_screenshot_path, proof_note, status, reward_amount) values ('cccccccc-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000203', (select id from public.task_reservations where worker_id = '00000000-0000-0000-0000-000000000203' and status = 'active'), null, 'note only', 'in_queue', 0.007)$$, '23502', null, 'the database itself refuses a note-only submission (NOT NULL)');
select throws_ok($$insert into public.task_submissions (campaign_id, worker_id, reservation_id, proof_screenshot_path, status, reward_amount) values ('cccccccc-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000203', (select id from public.task_reservations where worker_id = '00000000-0000-0000-0000-000000000203' and status = 'active'), '', 'in_queue', 0.007)$$, '23514', null, 'the database itself refuses an empty screenshot path (CHECK)');
select throws_ok($$insert into public.task_submissions (campaign_id, worker_id, reservation_id, proof_screenshot_path, status, reward_amount) values ('cccccccc-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000203', (select id from public.task_reservations where worker_id = '00000000-0000-0000-0000-000000000203' and status = 'active'), 'shots/x.png', 'pending', 0.007)$$, '23514', null, 'the database refuses a Pending (manual) submission on a regular campaign');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000203","role":"authenticated"}';
select lives_ok($$select public.submit_task((select id from public.task_reservations where worker_id = '00000000-0000-0000-0000-000000000203' and status = 'active'), 'shots/w3.png', null)$$, 'after the failed attempts the same reservation still submits with a valid screenshot');
reset role;

select * from finish();
rollback;
