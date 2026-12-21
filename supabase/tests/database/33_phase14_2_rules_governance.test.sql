-- Phase 14.2: required reasons, database-enforced scoped audit, and unchanged Phase 09 immutability/Phase 08 notices.
begin;
select plan(18);

create temporary table p14_super_admin_baseline as
select count(*)::bigint as role_assignments
from public.admin_user_roles ur
join public.admin_roles r on r.id=ur.role_id
where r.code='super_admin';

insert into auth.users (id,email,encrypted_password) values
 ('94000000-0000-0000-0000-000000000001','p14ruleadmin@example.test','hash0'),
 ('94000000-0000-0000-0000-000000000002','p14ruleviewer@example.test','hash0');
update public.profiles set username='p14_rule_admin' where id='94000000-0000-0000-0000-000000000001';
update public.profiles set username='p14_rule_viewer' where id='94000000-0000-0000-0000-000000000002';

insert into public.admin_roles(code,name) values
 ('p14_rule_governance_admin','Phase 14.2 rules governance admin'),
 ('p14_rule_governance_viewer','Phase 14.2 rules governance viewer');
insert into public.admin_role_permissions(role_id,permission_id)
select r.id,p.id from public.admin_roles r cross join public.admin_permissions p
where (r.code='p14_rule_governance_admin' and p.code in ('rules.view','rules.create','rules.edit','rules.publish','rules.audit','admin_security.view'))
   or (r.code='p14_rule_governance_viewer' and p.code='rules.view');
insert into public.admin_user_roles(user_id,role_id)
select u.id,r.id from (values
 ('94000000-0000-0000-0000-000000000001','p14_rule_governance_admin'),
 ('94000000-0000-0000-0000-000000000002','p14_rule_governance_viewer')) u(id,code)
join public.admin_roles r on r.code=u.code;

select ok(exists(select 1 from public.admin_permissions where code='rules.audit'),'G1. the dedicated rules.audit permission exists');
select is((select count(*)::bigint from public.admin_user_roles ur join public.admin_roles r on r.id=ur.role_id where r.code='super_admin'),
          (select role_assignments from p14_super_admin_baseline),'G2. Phase 14.2 does not change Super Admin assignments');
select ok(has_table_privilege('authenticated','public.admin_activity_logs','SELECT') and
          (select relrowsecurity from pg_class where oid='public.admin_activity_logs'::regclass),
          'G3. existing activity-log SELECT grant remains protected by RLS');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"94000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
select throws_ok($$select public.admin_rule_save(null,'p14-governance-rules','Governance Rules','A sufficiently long rule content body for governance testing.','First issue',true,null,null,'')$$,'23514','invalid_change_reason','G4. an empty change reason is refused by the database');
select lives_ok($$select set_config('p14.rule_id', public.admin_rule_save(null,'p14-governance-rules','Governance Rules','A sufficiently long rule content body for governance testing.','First issue',true,null,null,'Owner-approved initial policy record') ->> 'ruleId',true)$$,'G5. a draft is created with an internal reason');
select lives_ok($$select set_config('p14.version_id',(select id::text from public.platform_rule_versions where rule_id=current_setting('p14.rule_id')::uuid and version_number=1),true)$$,'G6. the first draft version is available');
select ok(exists(select 1 from public.admin_activity_logs where target_entity_type='platform_rule_versions' and target_entity_id=current_setting('p14.version_id') and request_metadata->>'changeReason'='Owner-approved initial policy record'),'G7. the trigger audit captures the reason for version insert');
select ok((public.admin_rule_audit_history(current_setting('p14.rule_id')::uuid,20,0)->>'total')::int >= 2,'G8. the authorized audit RPC returns scoped rule and version events');
select ok(exists(select 1 from jsonb_array_elements(public.admin_rule_audit_history(current_setting('p14.rule_id')::uuid,20,0)->'items') e where e->>'reason'='Owner-approved initial policy record'),'G9. the audit RPC returns the sanitized reason');
select lives_ok($$select public.admin_rule_publish(current_setting('p14.version_id')::uuid,null,1,'Board-approved effective policy wording')$$,'G10. a rule publishes with a mandatory internal reason');
reset role;

select is((select count(*) from public.announcements where source_rule_version_id=current_setting('p14.version_id')::uuid),1::bigint,'G11. important publication still creates one linked announcement');
select is((select link_destination from public.announcements where source_rule_version_id=current_setting('p14.version_id')::uuid),'/account/rules/'||current_setting('p14.version_id'),'G12. the announcement links to the exact published version');
select ok(exists(select 1 from public.admin_activity_logs where action='rule_publish' and target_entity_id=current_setting('p14.version_id') and request_metadata->>'changeReason'='Board-approved effective policy wording'),'G13. the publication business event contains its reason');
select ok((select relrowsecurity from pg_class where oid='public.admin_activity_logs'::regclass),'G14. append-only activity-log RLS remains enabled');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"94000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
select throws_ok($$select public.admin_rule_audit_history(current_setting('p14.rule_id')::uuid,20,0)$$,'42501',null,'G15. a rules.view-only user cannot call the audit RPC');
select is((select count(*) from public.admin_activity_logs),0::bigint,'G16. a rules.view-only user cannot see unrelated activity rows through RLS');
reset role;

set local role service_role;
select throws_ok($$update public.platform_rule_versions set content='Attempted edit to a published version' where id=current_setting('p14.version_id')::uuid$$,'23001',null,'G17. published rule versions remain immutable at database level');
reset role;

select is((select count(*) from public.platform_rule_versions where rule_id=current_setting('p14.rule_id')::uuid and status='published'),1::bigint,'G18. exactly one version remains published');
select * from finish();
rollback;
