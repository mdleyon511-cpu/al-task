import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const read = (path) => readFileSync(resolve(root, path), "utf8");
const migrationPath = "supabase/migrations/20261221161028_phase14_4_admin_security_governance.sql";
const rollbackPath = "supabase/rollback/20261221161028_phase14_4_admin_security_governance_rollback.sql";
const migration = read(migrationPath);
const followupPath = "supabase/migrations/20261221162209_phase14_4_reserved_roles_manage_permission.sql";
const followup = read(followupPath);
const rollback = read(rollbackPath);

test("Phase 14.4 adds the migration, rollback, read-only precheck and database contract", () => {
  for (const path of [
    migrationPath,
    followupPath,
    rollbackPath,
    "supabase/prechecks/phase14_4_admin_security_precheck.sql",
    "supabase/tests/database/35_phase14_4_admin_security_governance.test.sql",
    "docs/phase-14.4-admin-security-permissions.md",
  ]) assert.ok(existsSync(resolve(root, path)), path);
});

test("admin role catalogues are readable but never directly writable by authenticated users", () => {
  for (const table of ["admin_user_roles", "admin_role_permissions", "admin_roles", "admin_permissions"]) {
    assert.ok(migration.includes("revoke all privileges on table public." + table + " from public, anon, authenticated"), table);
    assert.ok(migration.includes("grant select on table public." + table + " to authenticated"), table);
  }
  for (const policy of [
    "admin_role_permissions_insert",
    "admin_role_permissions_delete",
    "admin_roles_insert",
    "admin_roles_update",
    "admin_roles_delete",
  ]) assert.ok(migration.includes("drop policy if exists " + policy), policy);
});

test("public role RPCs are SECURITY INVOKER wrappers and private writers are protected SECURITY DEFINER functions", () => {
  const names = ["admin_assign_role", "admin_revoke_role", "admin_create_custom_role", "admin_delete_custom_role", "admin_set_role_permission"];
  for (const name of names) {
    const publicStart = migration.indexOf("create function public." + name + "(");
    assert.ok(publicStart >= 0, name + " public wrapper exists");
    const publicEnd = migration.indexOf("$function$;", publicStart);
    const publicBody = migration.slice(publicStart, publicEnd);
    assert.match(publicBody, /security invoker/i, name + " wrapper uses invoker rights");

    const privateStart = migration.indexOf("create function private." + name + "(");
    assert.ok(privateStart >= 0, name + " private implementation exists");
    const privateEnd = migration.indexOf("$function$;", privateStart);
    const privateBody = migration.slice(privateStart, privateEnd);
    assert.match(privateBody, /security definer/i, name + " private writer is definer-protected");
    assert.match(privateBody, /set search_path = ''/i, name + " private writer has an empty search path");
    assert.ok(migration.includes("grant execute on function public." + name), name + " public wrapper is explicitly granted");
    assert.ok(migration.includes("grant execute on function private." + name), name + " private writer has an explicit grant");
  }
  assert.match(migration, /grant usage on schema private to authenticated/i);
  assert.match(migration, /revoke all on function private\.admin_assign_role\(uuid, text, text\) from public, anon, authenticated, service_role/i);
  assert.match(migration, /revoke all on function public\.admin_assign_role\(uuid, text, text\) from public, anon, authenticated, service_role/i);
});

test("Super Admin assignment, self-escalation and last-Super-Admin protections are database-enforced", () => {
  assert.ok(migration.includes("if p_user_id = v_admin then"));
  assert.ok(migration.includes("cannot_assign_admin_role_to_self"));
  assert.ok(migration.includes("v_role.code = 'super_admin' and not private.is_super_admin()"));
  assert.ok(migration.includes("select count(*) into v_members"));
  assert.ok(migration.includes("if v_members <= 1 then"));
  assert.ok(migration.includes("cannot_remove_last_super_admin"));
  assert.ok(migration.includes("from public.admin_roles\n   where code = lower(btrim(coalesce(p_role_code, '')))\n   for update"));
  assert.ok(migration.includes("cannot_revoke_own_super_admin_role"));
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
  assert.ok(permissionBody.includes("super_admin_permissions_immutable"));
  assert.ok(permissionBody.includes("where user_id = v_admin and role_id = p_role_id"));
  assert.ok(permissionBody.includes("cannot_change_permissions_for_assigned_role"));
  assert.match(permissionBody, /char_length\(v_reason\) not between 8 and 500/i);
});

test("membership, role and permission changes include the actor's change reason in the append-only audit path", () => {
  assert.ok(migration.includes("create trigger admin_user_roles_audit"));
  assert.ok(migration.includes("before insert or delete on public.admin_user_roles"));
  assert.ok(migration.includes("private.audit_admin_change()"));
  assert.ok(migration.includes("current_setting('app.al_task_admin_security_reason', true)"));
  assert.ok(migration.includes("jsonb_build_object('changeReason', v_reason)"));
  assert.ok(migration.includes("set_config('app.al_task_admin_security_reason', v_reason, true)"));
  assert.ok(migration.includes("private.log_admin_activity"));
});

test("rollback restores the prior policies and signatures without deleting audit history", () => {
  assert.match(rollback, /^\s*begin;/m);
  assert.match(rollback, /commit;\s*$/m);
  assert.ok(rollback.includes("drop trigger if exists admin_user_roles_audit"));
  assert.ok(rollback.includes("create function public.admin_assign_role(p_user_id uuid, p_role_code text)"));
  assert.ok(rollback.includes("grant execute on function public.admin_assign_role(uuid, text) to authenticated"));
  assert.ok(rollback.includes("create policy admin_role_permissions_insert"));
  assert.ok(rollback.includes("create policy admin_roles_update"));
  assert.doesNotMatch(rollback, /delete from public\.admin_activity_logs|truncate public\.admin_activity_logs|drop table/i);
});

test("role-governance capability cannot be granted to custom roles", () => {
  assert.match(migration, /admin_security\.roles_manage/);
  assert.match(migration, /where r\.code = 'super_admin' and p\.code = 'admin_security\.roles_manage'/);
  assert.match(followup, /create or replace function private\.admin_set_role_permission/);
  assert.match(followup, /p_permission_code[^;]*admin_security\.roles_manage/s);
  assert.match(followup, /super_admin_only_role_management_permission/);
  assert.match(followup, /restrict_violation/);
});


test("sensitive action confirmation is sent by the form and enforced by the server action", () => {
  const form = read("src/components/phase06/AdminActionForm.tsx");
  const server = read("src/lib/admin/actions.ts");
  assert.match(form, /name="confirm_action" value="confirmed"/);
  assert.match(server, /def\?\.confirm && fd\.get\("confirm_action"\) !== "confirmed"/);
  assert.match(server, /Please confirm this sensitive action before continuing/);
});
