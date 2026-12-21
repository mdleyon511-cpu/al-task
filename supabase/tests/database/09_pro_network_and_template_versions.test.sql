-- Optional Pro campaign network association and immutable instruction-template revisions.
begin;
select plan(41);

insert into auth.users (id, email)
  select ('00000000-0000-0000-0000-0000000002' || lpad(g::text, 2, '0'))::uuid, 'w' || g || '@example.test' from generate_series(1, 4) g;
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
select lives_ok($$select pg_temp.mk_campaign('cccccccc-0000-0000-0000-000000000001', 'pro', 'manual', null)$$, 'a general Pro campaign (no network) is valid');
select lives_ok($$select pg_temp.mk_campaign('cccccccc-0000-0000-0000-000000000002', 'pro', 'manual', null, 5, '00000000-0000-0000-0000-0000000000a1')$$, 'a network-specific Pro campaign is valid');
select is((select network_id from public.pro_campaign_details where campaign_id = 'cccccccc-0000-0000-0000-000000000001'), null::uuid, 'a general Pro campaign stores no network');
select throws_ok($$select pg_temp.mk_campaign('cccccccc-0000-0000-0000-000000000003', 'pro', 'manual', '00000000-0000-0000-0000-0000000000b1', 5, '00000000-0000-0000-0000-0000000000a2')$$, '23514', 'pro_network_service_mismatch', 'a Pro campaign cannot name a network different from its service');
select lives_ok($$select pg_temp.mk_campaign('cccccccc-0000-0000-0000-000000000004', 'regular', 'automatic', '00000000-0000-0000-0000-0000000000b1')$$, 'a regular campaign is created for the next check');
select throws_ok($$insert into public.pro_campaign_details (campaign_id, category, title, description, proof_requirements) values ('cccccccc-0000-0000-0000-000000000004', 'survey', 't', 'd', 'p')$$, '23514', 'pro_details_require_pro_campaign', 'Pro details cannot be attached to a regular campaign');
select throws_ok($$update public.pro_campaign_details set network_id = null where campaign_id = 'cccccccc-0000-0000-0000-000000000002'$$, '23001', 'pro_campaign_network_is_immutable', 'the network association never changes after launch');
update public.user_network_accounts set status = 'unlinked', unlinked_at = now() where user_id = '00000000-0000-0000-0000-000000000202';
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000201","role":"authenticated"}';
select is((select network_id from public.get_available_tasks() where campaign_id = 'cccccccc-0000-0000-0000-000000000002'), '00000000-0000-0000-0000-0000000000a1'::uuid, 'a network-specific Pro task returns the correct network');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000201","role":"authenticated"}';
select is((select network_slug from public.get_available_tasks() where campaign_id = 'cccccccc-0000-0000-0000-000000000002'), 'zz-one', 'the network slug is returned too');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000201","role":"authenticated"}';
select is((select network_id from public.get_available_tasks() where campaign_id = 'cccccccc-0000-0000-0000-000000000001'), null::uuid, 'a general Pro task returns no network (and is still listed)');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000202","role":"authenticated"}';
select is((select count(*) from public.get_available_tasks() where campaign_id = 'cccccccc-0000-0000-0000-000000000002'), 0::bigint, 'without a verified account on the network, the network-specific Pro task is hidden');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000202","role":"authenticated"}';
select is((select count(*) from public.get_available_tasks() where campaign_id = 'cccccccc-0000-0000-0000-000000000001'), 1::bigint, 'the general Pro task is visible to every active worker');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000202","role":"authenticated"}';
select throws_ok($$select public.reserve_task('cccccccc-0000-0000-0000-000000000002')$$, '42501', 'verified_network_account_required', 'a network-specific Pro task needs a verified account on that network');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000201","role":"authenticated"}';
select lives_ok($$select public.reserve_task('cccccccc-0000-0000-0000-000000000002')$$, 'a worker with the verified account reserves the network-specific Pro task');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000201","role":"authenticated"}';
select is((select network_name from public.get_my_tasks() where task_status = 'in_progress'), 'ZZ One', 'My Tasks shows the Pro task network');
reset role;
-- Effective Pro network = coalesce(pro_campaign_details.network_id, services.network_id):
--   explicit network wins; NULL + service = the service's network is INHERITED; NULL + no service = no network.
select lives_ok($$select pg_temp.mk_campaign('cccccccc-0000-0000-0000-000000000007', 'pro', 'manual', '00000000-0000-0000-0000-0000000000b1')$$, 'a Pro campaign with a service and NO explicit network is valid');
select is((select network_id from public.pro_campaign_details where campaign_id = 'cccccccc-0000-0000-0000-000000000007'), null::uuid, 'its explicit network_id stays NULL');
select is((select coalesce(pcd.network_id, s.network_id) from public.campaigns c left join public.services s on s.id = c.service_id left join public.pro_campaign_details pcd on pcd.campaign_id = c.id where c.id = 'cccccccc-0000-0000-0000-000000000001'), null::uuid, 'a general Pro campaign (no explicit network, no service) has no effective network');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000201","role":"authenticated"}';
select is((select network_id from public.get_available_tasks() where campaign_id = 'cccccccc-0000-0000-0000-000000000007'), '00000000-0000-0000-0000-0000000000a1'::uuid, 'the Pro campaign INHERITS the network of its service');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000202","role":"authenticated"}';
select is((select count(*) from public.get_available_tasks() where campaign_id = 'cccccccc-0000-0000-0000-000000000007'), 0::bigint, 'the inherited network is enforced: hidden from a worker without a verified account on it');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000202","role":"authenticated"}';
select throws_ok($$select public.reserve_task('cccccccc-0000-0000-0000-000000000007')$$, '42501', 'verified_network_account_required', 'reserving it needs a verified account on the inherited network');
reset role;
select throws_ok($$update public.pro_campaign_details set network_id = '00000000-0000-0000-0000-0000000000a1' where campaign_id = 'cccccccc-0000-0000-0000-000000000007'$$, '23001', 'pro_campaign_network_is_immutable', 'NULL -> value is refused too: the stored column never changes');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$select public.admin_save_instruction_template('00000000-0000-0000-0000-0000000000b1', 'T2', 'Second revision', 'Updating the instruction revision in the phase test')$$, 'an admin saves an edited template as a new revision');
reset role;
select is((select string_agg(version::text || ':' || is_active::text, ',' order by version) from public.service_instruction_templates where service_id = '00000000-0000-0000-0000-0000000000b1'), '1:false,2:true', 'old revision is kept (retired); the new revision is the one current version');
select is((select instructions from public.service_instruction_templates where service_id = '00000000-0000-0000-0000-0000000000b1' and version = 1), 'Original instructions', 'the historical revision content is unchanged');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-0000-0000-000000000001","role":"authenticated"}';
select is(public.admin_save_instruction_template('00000000-0000-0000-0000-0000000000b1', 'T2', 'Second revision', 'Updating the instruction revision in the phase test'), (select id from public.service_instruction_templates where service_id = '00000000-0000-0000-0000-0000000000b1' and version = 2), 'saving identical content creates no new revision');
reset role;
select is((select count(*) from public.service_instruction_templates where service_id = '00000000-0000-0000-0000-0000000000b1'), 2::bigint, 'still exactly two revisions');
select throws_ok($$update public.service_instruction_templates set instructions = 'tampered' where service_id = '00000000-0000-0000-0000-0000000000b1' and version = 1$$, '23001', null, 'revision content is immutable (even for the table owner)');
select throws_ok($$update public.service_instruction_templates set is_active = true where service_id = '00000000-0000-0000-0000-0000000000b1' and version = 1$$, '23001', null, 'a retired revision cannot be re-activated');
select throws_ok($$delete from public.service_instruction_templates where service_id = '00000000-0000-0000-0000-0000000000b1' and version = 1$$, '23001', null, 'revisions cannot be deleted');
select throws_ok($$insert into public.service_instruction_templates (service_id, title, instructions, is_active) values ('00000000-0000-0000-0000-0000000000b1', 'x', 'y', true)$$, '23505', null, 'at most one current revision per service (unique index)');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok($$select public.admin_save_instruction_template('00000000-0000-0000-0000-0000000000b1', 'x', 'y', 'Attempting to change template without services permission')$$, '42501', null, 'an admin without services.manage cannot save templates');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000201","role":"authenticated"}';
select throws_ok($$select public.admin_save_instruction_template('00000000-0000-0000-0000-0000000000b1', 'x', 'y', 'Attempting to change template without services permission')$$, '42501', null, 'a worker cannot save templates');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000201","role":"authenticated"}';
select throws_ok($$insert into public.service_instruction_templates (service_id, title, instructions, is_active) values ('00000000-0000-0000-0000-0000000000b1', 'x', 'y', false)$$, '42501', null, 'the API has no direct insert path for templates');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select lives_ok($$select public.launch_campaign('00000000-0000-0000-0000-0000000000b1'::uuid, 'https://t.example/snap1', 5, null, null, null, 'cccccccc-0000-0000-0000-000000000005'::uuid)$$, 'campaign launched on revision 2');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$select public.admin_save_instruction_template('00000000-0000-0000-0000-0000000000b1', 'T3', 'Third revision', 'Saving a new instruction revision after campaign launch')$$, 'a third revision is saved after the launch');
reset role;
select is((select instructions_snapshot || '|v' || instructions_version::text from public.campaigns where id = 'cccccccc-0000-0000-0000-000000000005'), 'Second revision|v2', 'the launched campaign keeps its original instruction snapshot');
select is((select t.version from public.campaigns c join public.service_instruction_templates t on t.id = c.instruction_template_id where c.id = 'cccccccc-0000-0000-0000-000000000005'), 2, 'the campaign still points at the exact revision it used');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select lives_ok($$select public.launch_campaign('00000000-0000-0000-0000-0000000000b1'::uuid, 'https://t.example/snap2', 5, null, null, null, 'cccccccc-0000-0000-0000-000000000006'::uuid)$$, 'a new campaign launched after the edit');
reset role;
select is((select instructions_snapshot || '|v' || instructions_version::text from public.campaigns where id = 'cccccccc-0000-0000-0000-000000000006'), 'Third revision|v3', 'new campaigns use the current revision');
select is((select instructions_snapshot from public.campaigns where id = 'cccccccc-0000-0000-0000-000000000005'), 'Second revision', 'later edits never changed the existing campaign');

select * from finish();
rollback;
