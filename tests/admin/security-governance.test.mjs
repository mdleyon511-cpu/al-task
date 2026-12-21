import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const read = (path) => readFileSync(resolve(root, path), "utf8");
const migrationPath = "supabase/migrations/20261221155500_phase14_4_admin_security_governance.sql";
const rollbackPath = "supabase/rollback/20261221155500_phase14_4_admin_security_governance_rollback.sql";
const migration = read(migrationPath);
const rollback = read(rollbackPath);

test("Phase 14.4 adds the migration, rollback, read-only precheck and database contract", () => {
  for (const path of [
    migrationPath,
    rollbackPath,
    "supabase/prechecks/phase14_4_admin_security_precheck.sql",
    "supabase/tests/database/35_phase14_4_admin_security_governance.test.sql",
    "docs/phase-14.4-admin-security-permissions.md",
  ]) assert.ok(existsSync(resolve(root, path)), path);
});

test("admin role catalogues are readable but never directly writable by authenticated users", () => {
  for (const table of ["admin_user_roles", "admin_role_permissions", "admin_roles", "admin_permissions"]) {
    assert.match(migration, new RegExp("revoke all privileges on table public\\." + table + " from authenticated", "i"), table);
    assert.match(migration, new RegExp("grant select on table public\\." + table + " to authenticated", "i"), table);
  }
  for (const policy of [
    "admin_role_permissions_insert",
    "admin_role_permissions_delete",
    "admin_roles_insert",
    "admin_roles_update",
    "admin_roles_delete",
  ]) assert.match(migration, new RegExp("drop policy if exists " + policy, "i"), policy);
});

test("public role RPCs are SECURITY INVOKER wrappers and private writers are protected SECURITY DEFINER functions", () => {
  const publicNames = ["admin_assign_role", "admin_revoke_role", "admin_create_custom_role", "admin_delete_custom_role", "admin_set_role_permission"];
  for (const name of publicNames) {
    const publicStart = migration.indexOf("create function public." + name + "(");
    assert.ok(publicStart >= 0, name + " public wrapper exists");
    const publicBody = migration.slice(publicStart, migration.indexOf("$function$;", publicStart) + 11);
    assert.match(publicBody, /security invoker/i, name + " wrapper uses invoker rights");
    assert.match(migration, new RegExp("create function private\\." + name + "\\([\\s\\S]*?security definer[\\s\\S]*?set search_path = ''", "i"), name + " private writer is hardened");
    assert.match(migration, new RegExp("grant execute on function public\\." + name, "i"), name + " public wrapper is explicitly granted");
    assert.match(migration, new RegExp("grant execute on function private\\." + name, "i"), name + " private writer is explicitly granted to authenticated");
  }
  assert.match(migration, /grant usage on schema private to authenticated/i);
  assert.doesNotMatch(migration, /grant execute on function public\\.admin_(assign_role|revoke_role|create_custom_role|delete_custom_role|set_role_permission)[^;]*to anon/i);
});

test("Super Admin assignment, self-escalation and last-Super-Admin protections are database-enforced", () => {
  assert.match(migration, /if p_user_id = v_admin then[\\s\\S]*?cannot_assign_admin_role_to_self/i);
  assert.match(migration, /v_role\.code = 'super_admin' and not private\.is_super_admin\(\)/i);
  assert.match(migration, /select count\(\) into v_members[\\s\\S]*?from public\.admin_user_roles[\\s\\S]*?if v_members <= 1 then[\\s\\S]*?cannot_remove_last_super_admin/i);
  assert.match(migration, /from public\.admin_roles[\\s\\S]*?for update/i, "role-row lock serializes membership changes");
  assert.match(migration, /if v_role\.code = 'super_admin' then[\\s\\S]*?private\.is_super_admin\(\)/i);
});

test("custom roles are empty by default and permission changes cannot self-escalate", () => {
  const createStart = migration.indexOf("create function private.admin_create_custom_role(");
  const createEnd = migration.indexOf("$function$;", createStart);
  const createBody = migration.slice(createStart, createEnd);
  assert.match(createBody, /values \(v_code, v_name, v_description, false\)/);
  assert.doesNotMatch(createBody, /insert into public\.(admin_user_roles|admin_role_permissions)/i);
  const permissionStart = migration.indexOf("create function private.admin_set_role_permission(");
  const permissionEnd = migration.indexOf("$function$;", permissionStart);
  const permissionBody = migration.slice(permissionStart, permissionEnd);
  assert.match(permissionBody, /if v_role\.code = 'super_admin' then[\\s\\S]*?super_admin_permissions_immutable/i);
  assert.match(permissionBody, /where user_id = v_admin and role_id = p_role_id[\\s\\S]*?cannot_change_permissions_for_assigned_role/i);
  assert.match(permissionBody, /char_length\(v_reason\) not between 8 and 500/i);
});

test("membership, role and permission changes include the actor's change reason in the append-only audit path", () => {
  assert.match(migration, /create trigger admin_user_roles_audit[\\s\\S]*?before insert or delete[\\s\\S]*?private\.audit_admin_change/i);
  assert.match(migration, /current_setting\('app\.al_task_admin_security_reason', true\)/);
  assert.match(migration, /jsonb_build_object\('changeReason', v_reason\)/);
  assert.match(migration, /set_config\('app\.al_task_admin_security_reason', v_reason, true\)/);
  assert.match(migration, /private\.log_admin_activity/);
});

test("rollback restores the prior policies and signatures without deleting audit history", () => {
  assert.match(rollback, /^\\s*begin;/m);
  assert.match(rollback, /commit;\\s*$/m);
  assert.match(rollback, /drop trigger if exists admin_user_roles_audit/i);
  assert.match(rollback, /create function public\.admin_assign_role\(p_user_id uuid, p_role_code text\)/i);
  assert.match(rollback, /grant execute on function public\.admin_assign_role\(uuid, text\) to authenticated/i);
  assert.match(rollback, /create policy admin_role_permissions_insert/i);
  assert.match(rollback, /create policy admin_roles_update/i);
  assert.doesNotMatch(rollback, /delete from public\.admin_activity_logs|truncate public\.admin_activity_logs|drop table/i);
});
