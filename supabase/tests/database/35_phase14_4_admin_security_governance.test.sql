begin;
select plan(56);

insert into auth.users(id,email) values
 ('aaaaaaaa-4400-4000-8000-000000000141','phase144-super@example.test'),
 ('bbbbbbbb-4400-4000-8000-000000000142','phase144-manager@example.test'),
 ('cccccccc-4400-4000-8000-000000000143','phase144-target@example.test');

insert into public.admin_user_roles(user_id,role_id,assigned_by)
select 'aaaaaaaa-4400-4000-8000-000000000141',id,null from public.admin_roles where code='super_admin';

insert into public.admin_roles(code,name,description,is_system)
values('phase144_manager','Phase 14.4 Manager','Temporary test role for the permission manager contract.',false);
insert into public.admin_role_permissions(role_id,permission_id)
select r.id,p.id from public.admin_roles r cross join public.admin_permissions p
where r.code='phase144_manager' and p.code='admin_security.manage';
insert into public.admin_user_roles(user_id,role_id,assigned_by)
select 'bbbbbbbb-4400-4000-8000-000000000142',id,'aaaaaaaa-4400-4000-8000-000000000141'
from public.admin_roles where code='phase144_manager';
insert into public.admin_user_roles(user_id,role_id,assigned_by)
select 'aaaaaaaa-4400-4000-8000-000000000141',id,null
from public.admin_roles where code='phase144_manager';

select ok(not has_table_privilege('anon','public.admin_user_roles','INSERT'),'anon cannot directly assign admin roles');
select ok(not has_table_privilege('anon','public.admin_role_permissions','INSERT'),'anon cannot directly add role permissions');
select ok(not has_table_privilege('anon','public.admin_roles','INSERT'),'anon cannot directly create roles');
select ok(not has_table_privilege('anon','public.admin_permissions','INSERT'),'anon cannot directly change the permission catalogue');
select ok(not has_table_privilege('authenticated','public.admin_user_roles','INSERT'),'authenticated cannot directly assign admin roles');
select ok(not has_table_privilege('authenticated','public.admin_user_roles','DELETE'),'authenticated cannot directly revoke admin roles');
select ok(not has_table_privilege('authenticated','public.admin_role_permissions','INSERT'),'authenticated cannot directly add role permissions');
select ok(not has_column_privilege('authenticated','public.admin_role_permissions','role_id','INSERT'),'role_id column-level INSERT is also revoked');
select ok(not has_column_privilege('authenticated','public.admin_role_permissions','permission_id','INSERT'),'permission_id column-level INSERT is also revoked');
select ok(not has_table_privilege('authenticated','public.admin_role_permissions','DELETE'),'authenticated cannot directly remove role permissions');
select ok(not has_table_privilege('authenticated','public.admin_roles','INSERT'),'authenticated cannot directly create roles');
select ok(not has_column_privilege('authenticated','public.admin_roles','code','INSERT'),'role code column-level INSERT is revoked');
select ok(not has_column_privilege('authenticated','public.admin_roles','name','INSERT'),'role name column-level INSERT is revoked');
select ok(not has_column_privilege('authenticated','public.admin_roles','name','UPDATE'),'role name column-level UPDATE is revoked');
select ok(not has_table_privilege('authenticated','public.admin_roles','UPDATE'),'authenticated cannot directly edit roles');
select ok(not has_table_privilege('authenticated','public.admin_roles','DELETE'),'authenticated cannot directly delete roles');
select ok(has_table_privilege('authenticated','public.admin_roles','SELECT'),'authenticated retains role catalogue read access');
select ok(has_table_privilege('authenticated','public.admin_permissions','SELECT'),'authenticated retains permission catalogue read access');

select ok((select count(*)=1 from public.admin_permissions where code='admin_security.roles_manage'),'the dedicated role-management permission exists');
select ok(not exists(select 1 from public.admin_role_permissions rp join public.admin_roles r on r.id=rp.role_id join public.admin_permissions p on p.id=rp.permission_id where p.code='admin_security.roles_manage' and r.code<>'super_admin'),'no non-Super-Admin role has role-management capability');
select ok((select count(*)=1 from public.admin_role_permissions rp join public.admin_roles r on r.id=rp.role_id join public.admin_permissions p on p.id=rp.permission_id where p.code='admin_security.roles_manage' and r.code='super_admin'),'only the Super Admin role receives role-management capability');
select ok(has_function_privilege('authenticated','public.admin_assign_role(uuid,text,text)','EXECUTE'),'authenticated can invoke the protected assignment RPC');
select ok(not (select prosecdef from pg_proc where oid='public.admin_assign_role(uuid,text,text)'::regprocedure),'public role assignment entry point is SECURITY INVOKER');
select ok((select prosecdef from pg_proc where oid='private.admin_assign_role(uuid,text,text)'::regprocedure),'private role assignment implementation is SECURITY DEFINER');
select ok(has_function_privilege('authenticated','private.admin_assign_role(uuid,text,text)','EXECUTE'),'authenticated can call the private implementation only through its checked wrapper');
select ok(not has_function_privilege('anon','private.admin_assign_role(uuid,text,text)','EXECUTE'),'anon cannot call the private role implementation');
select ok(has_function_privilege('authenticated','public.admin_revoke_role(uuid,text,text)','EXECUTE'),'authenticated can invoke the protected revocation RPC');
select ok(not has_function_privilege('anon','public.admin_assign_role(uuid,text,text)','EXECUTE'),'anon cannot invoke role assignment');
select ok(not has_function_privilege('anon','public.admin_set_role_permission(uuid,text,boolean,text)','EXECUTE'),'anon cannot invoke permission changes');
select ok(to_regprocedure('public.admin_assign_role(uuid,text)') is null,'the legacy reason-less assignment signature is removed');
select ok(to_regprocedure('public.admin_revoke_role(uuid,text)') is null,'the legacy reason-less revocation signature is removed');

set local role authenticated;
set local "request.jwt.claims" to '{"sub":"bbbbbbbb-4400-4000-8000-000000000142","role":"authenticated"}';
select ok(not private.has_admin_permission('admin_security.roles_manage'),'ordinary role manager cannot manage role definitions or permission maps');
select throws_ok($$select public.admin_assign_role('bbbbbbbb-4400-4000-8000-000000000142','moderator','Attempting to assign myself a role')$$,'42501',null,'a manager cannot assign a role to their own account');
select throws_ok($$select public.admin_assign_role('cccccccc-4400-4000-8000-000000000143','super_admin','Attempting to assign Super Admin without authority')$$,'42501',null,'a non-Super Admin cannot assign Super Admin');
select lives_ok($$select public.admin_assign_role('cccccccc-4400-4000-8000-000000000143','moderator','Assigning the approved test moderator role')$$,'a manager can assign a non-Super Admin role to another active user');
select throws_ok($$select public.admin_set_role_permission((select id from public.admin_roles where code='moderator'),'users.manage',true,'Attempting to elevate manager permissions')$$,'42501',null,'a non-Super Admin cannot edit permission maps');
reset role;

select ok(exists(select 1 from public.admin_activity_logs where target_entity_type='admin_user_roles'
  and target_entity_id='cccccccc-4400-4000-8000-000000000143:'||(select id::text from public.admin_roles where code='moderator')
  and request_metadata->>'changeReason'='Assigning the approved test moderator role'),'role assignment audit contains its required reason');

set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-4400-4000-8000-000000000141","role":"authenticated"}';
select lives_ok($$select public.admin_create_custom_role('phase144_custom','Phase 14.4 Custom','A custom role created for the Phase 14.4 database contract.','Creating an unprivileged custom role for this database test')$$,'Super Admin can create an empty custom role');
select ok(exists(select 1 from public.admin_roles r where r.code='phase144_custom' and not r.is_system
  and not exists(select 1 from public.admin_role_permissions rp where rp.role_id=r.id)
  and not exists(select 1 from public.admin_user_roles ur where ur.role_id=r.id)),'custom role starts without permissions or members');

select lives_ok($$select public.admin_set_role_permission((select id from public.admin_roles where code='phase144_custom'),'users.view',true,'Grant read-only user lookup to the temporary role')$$,'Super Admin can grant a permission with a reason');
select ok(exists(select 1 from public.admin_role_permissions rp join public.admin_roles r on r.id=rp.role_id join public.admin_permissions p on p.id=rp.permission_id where r.code='phase144_custom' and p.code='users.view'),'permission grant is stored');
select ok(exists(select 1 from public.admin_activity_logs where target_entity_type='admin_role_permissions'
  and request_metadata->>'changeReason'='Grant read-only user lookup to the temporary role'),'permission grant audit contains its reason');
select lives_ok($$select public.admin_set_role_permission((select id from public.admin_roles where code='phase144_custom'),'users.view',false,'Remove the temporary read-only permission')$$,'Super Admin can revoke a permission with a reason');
select ok(not exists(select 1 from public.admin_role_permissions rp join public.admin_roles r on r.id=rp.role_id join public.admin_permissions p on p.id=rp.permission_id where r.code='phase144_custom' and p.code='users.view'),'permission revocation is stored');
select throws_ok($select public.admin_set_role_permission((select id from public.admin_roles where code='super_admin'),'users.view',false,'Attempting to edit the immutable Super Admin role')$,'23001',null,'Super Admin permission set cannot be edited');
select throws_ok($select public.admin_set_role_permission((select id from public.admin_roles where code='phase144_custom'),'admin_security.roles_manage',true,'Attempting to copy the reserved Super Admin role capability')$,'23001',null,'reserved role management capability cannot be granted to a custom role');
select throws_ok($$select public.admin_set_role_permission((select id from public.admin_roles where code='phase144_manager'),'users.view',true,'Attempting to edit a role the actor holds')$$,'42501',null,'an actor cannot edit permissions for a role assigned to them');
select throws_ok($$select public.admin_delete_custom_role((select id from public.admin_roles where code='super_admin'),'Attempting to delete a system role')$$,'23001',null,'a system role cannot be deleted');
select lives_ok($$select public.admin_delete_custom_role((select id from public.admin_roles where code='phase144_custom'),'Deleting the unused temporary custom role')$$,'Super Admin can delete an unassigned custom role');
select ok(not exists(select 1 from public.admin_roles where code='phase144_custom'),'custom role was deleted');

select lives_ok($q$select public.admin_revoke_role('cccccccc-4400-4000-8000-000000000143','moderator','Revoking the temporary moderator role after the permission test')$q$,'Super Admin can revoke the temporary moderator assignment');
select lives_ok($q$select public.admin_assign_role('cccccccc-4400-4000-8000-000000000143','super_admin','Appointing a second Super Admin for the concurrency contract')$q$,'current Super Admin can appoint another Super Admin');
select is((select count(*) from public.admin_user_roles ur join public.admin_roles r on r.id=ur.role_id where r.code='super_admin'),2::bigint,'second Super Admin membership exists');
select lives_ok($$select public.admin_revoke_role('cccccccc-4400-4000-8000-000000000143','super_admin','Revoking the temporary second Super Admin assignment')$$,'current Super Admin can revoke another Super Admin while one remains');
select throws_ok($$select public.admin_revoke_role('aaaaaaaa-4400-4000-8000-000000000141','super_admin','Attempting to remove the final Super Admin')$$,'23001',null,'last Super Admin cannot be revoked');

reset role;
select ok(exists(select 1 from public.admin_activity_logs
 where target_entity_type='admin_user_roles'
 and request_metadata->>'changeReason'='Revoking the temporary second Super Admin assignment'),'Super Admin revocation event retains its reason');
select * from finish();
rollback;
