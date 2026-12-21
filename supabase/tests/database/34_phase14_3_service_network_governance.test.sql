
begin;
select plan(31);
insert into auth.users(id,email) values
 ('aaaaaaaa-1000-4000-8000-000000000141','phase143-super@example.test'),
 ('bbbbbbbb-1000-4000-8000-000000000142','phase143-finance@example.test');
insert into public.admin_user_roles(user_id,role_id)
select 'aaaaaaaa-1000-4000-8000-000000000141',id from public.admin_roles where code='super_admin';
insert into public.admin_user_roles(user_id,role_id)
select 'bbbbbbbb-1000-4000-8000-000000000142',id from public.admin_roles where code='finance_admin';
insert into public.networks(id,name,slug,sort_order,is_enabled,min_public_posts)
values('11111111-1000-4000-8000-000000000143','Phase 14.3 Test Network','phase143-test',900,true,3);
create temp table phase143_fixture(network_id uuid primary key,service_id uuid);
insert into phase143_fixture(network_id) values('11111111-1000-4000-8000-000000000143');

select ok(not has_table_privilege('authenticated','public.networks','INSERT'),'authenticated cannot directly insert networks');
select ok(not has_table_privilege('authenticated','public.networks','UPDATE'),'authenticated cannot directly update networks');
select ok(not has_table_privilege('authenticated','public.services','INSERT'),'authenticated cannot directly insert services');
select ok(not has_table_privilege('authenticated','public.services','UPDATE'),'authenticated cannot directly update services');
select ok(has_table_privilege('authenticated','public.service_instruction_templates','SELECT'),'authenticated can read instruction history subject to RLS');
select ok(has_function_privilege('authenticated','public.admin_save_network_configuration(uuid,boolean,integer,smallint,text)','EXECUTE'),'authenticated can invoke network RPC');
select ok(not has_function_privilege('anon','public.admin_save_network_configuration(uuid,boolean,integer,smallint,text)','EXECUTE'),'anonymous cannot invoke network RPC');
select ok(exists(select 1 from public.admin_role_permissions rp join public.admin_roles r on r.id=rp.role_id join public.admin_permissions p on p.id=rp.permission_id where r.code='finance_admin' and p.code='services.view'),'Finance Admin has catalogue read access');
select ok(exists(select 1 from public.admin_role_permissions rp join public.admin_roles r on r.id=rp.role_id join public.admin_permissions p on p.id=rp.permission_id where r.code='finance_admin' and p.code='rewards.manage'),'Finance Admin has price-only permission');
select ok(not exists(select 1 from public.admin_role_permissions rp join public.admin_roles r on r.id=rp.role_id join public.admin_permissions p on p.id=rp.permission_id where r.code='finance_admin' and p.code='services.manage'),'Finance Admin does not receive services.manage');

set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-1000-4000-8000-000000000141","role":"authenticated"}';
select lives_ok($$select public.admin_save_network_configuration('11111111-1000-4000-8000-000000000143',true,21,5,'Adjusting the test network visibility and threshold')$$,'Super Admin changes network order and threshold');
select is((select sort_order from public.networks where id='11111111-1000-4000-8000-000000000143'),21,'network order is updated');
select is((select min_public_posts from public.networks where id='11111111-1000-4000-8000-000000000143'),5::smallint,'verification threshold is stored');
select is((select request_metadata->>'changeReason' from public.admin_activity_logs where action='update_networks' and target_entity_id='11111111-1000-4000-8000-000000000143' order by created_at desc limit 1),'Adjusting the test network visibility and threshold','network audit stores the change reason');

insert into phase143_fixture(network_id,service_id)
values('11111111-1000-4000-8000-000000000143',
 public.admin_create_service('phase143-test','Phase 14.3 Example Service','example-service','engagement',2.0000,1.0000,'Creating the test service for governance validation'));
select ok((select service_id is not null from phase143_fixture),'service creation RPC returns an id');
select is((select is_enabled from public.services where id=(select service_id from phase143_fixture)),false,'new services start disabled');
select is((select advertiser_price_per_1000 from public.services where id=(select service_id from phase143_fixture)),3.0000::numeric,'advertiser price equals worker plus platform commission');
select lives_ok($$select public.admin_save_instruction_template((select service_id from phase143_fixture),'First revision','Complete the requested task and submit the required proof.','Adding the initial service instruction revision')$$,'Super Admin creates initial instruction revision');
select is((select version from public.service_instruction_templates where service_id=(select service_id from phase143_fixture) and is_active),1,'initial instruction revision is version one');
select lives_ok($$select public.admin_save_service_settings((select service_id from phase143_fixture),'Phase 14.3 Example Service','engagement',true,'Enabling the service after its instructions are ready')$$,'service may be enabled after network and instructions are ready');
select ok((select is_enabled from public.services where id=(select service_id from phase143_fixture)),'service is now enabled');

reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"bbbbbbbb-1000-4000-8000-000000000142","role":"authenticated"}';
select lives_ok($$select public.admin_update_service_prices((select service_id from phase143_fixture),2.5000,1.5000,'Updating the approved worker and platform split')$$,'Finance Admin may use the price-only RPC');
select is((select advertiser_price_per_1000 from public.services where id=(select service_id from phase143_fixture)),4.0000::numeric,'price RPC keeps advertiser price equal to the split sum');
select throws_ok($$select public.admin_save_service_settings((select service_id from phase143_fixture),'Finance changed metadata','engagement',true,'Trying to change service metadata')$$,'42501',null,'Finance Admin cannot edit service metadata');
select throws_ok($$update public.services set service_name='Direct table write' where id=(select service_id from phase143_fixture)$$,'42501',null,'Finance Admin cannot bypass price-only RPC with direct DML');
select is((select count(*) from public.service_instruction_templates where service_id=(select service_id from phase143_fixture)),1::bigint,'Finance Admin can view revisions under RLS');

reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-1000-4000-8000-000000000141","role":"authenticated"}';
select lives_ok($$select public.admin_save_instruction_template((select service_id from phase143_fixture),'Second revision','Complete the task carefully, use an original action, and submit clear proof.','Refreshing worker instructions after review')$$,'new instructions create a new immutable revision');
select ok((select count(*)=2 and count(*) filter(where is_active)=1 and min(version)=1 and max(version)=2 from public.service_instruction_templates where service_id=(select service_id from phase143_fixture)),'two revisions remain and only the latest is active');
select is((select request_metadata->>'changeReason' from public.admin_activity_logs where action='insert_service_instruction_templates' and target_entity_id=(select id::text from public.service_instruction_templates where service_id=(select service_id from phase143_fixture) and version=2) order by created_at desc limit 1),'Refreshing worker instructions after review','instruction audit stores the change reason');
select lives_ok($$select public.admin_save_network_configuration('11111111-1000-4000-8000-000000000143',false,21,5,'Temporarily disabling the test network')$$,'network can be disabled without deleting it');
select throws_ok($$select public.admin_save_service_settings((select service_id from phase143_fixture),'Phase 14.3 Example Service','engagement',true,'Attempting to enable a service on a disabled network')$$,'23001','service_network_is_disabled','service cannot be enabled while its network is disabled');

reset role;
select * from finish();
rollback;
