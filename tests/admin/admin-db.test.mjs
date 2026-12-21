// Admin registry/section definitions checked against the REAL database catalogue (scratch DB). SKIPPED without ALTASK_TEST_DB.
import test from "node:test";
import assert from "node:assert/strict";
import { available, sql, rows } from "../integration/pg.mjs";
import { SECTIONS, ALL_VIEW_PERMISSIONS } from "../../src/lib/admin/core/sections.ts";
import { ACTIONS } from "../../src/lib/admin/core/actions.ts";
import { toPermissionSet } from "../../src/lib/admin/core/access.ts";

const opts = { skip: available() ? false : "SKIPPED: ALTASK_TEST_DB is not set" };
const q = (s) => { const r = rows(s); assert.equal(r.error, null, r.error?.message); return r.data; };

test("every permission code used by a section or action exists in admin_permissions", opts, () => {
  const have = new Set(q("select code from public.admin_permissions").map((r) => r.code));
  for (const p of [...ALL_VIEW_PERMISSIONS, ...ACTIONS.map((a) => a.permission)]) assert.ok(have.has(p), `unknown permission ${p}`);
});
test("every RPC called by the registry exists with exactly the named arguments", opts, () => {
  for (const a of ACTIONS.filter((x) => "rpc" in x.call)) {
    const args = Object.keys(a.call.args({}, "id", "req")).sort();
    const f = q(`select pg_get_function_arguments(p.oid) as a, p.prosecdef from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='${a.call.rpc}'`);
    assert.equal(f.length, 1, `function ${a.call.rpc}`); assert.equal(f[0].prosecdef, a.id === "website-configuration-save" ? false : true, `${a.call.rpc} security mode`);
    const names = f[0].a.split(",").map((s) => s.trim().split(" ")[0]).sort();
    for (const n of args) assert.ok(names.includes(n), `${a.id}: ${a.call.rpc} has no argument ${n}`);
    if (a.id === "website-configuration-save") {
      const helper = q("select pg_get_function_arguments(p.oid) as a, p.prosecdef from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='write_website_configuration'");
      assert.equal(helper.length, 1, "private website settings writer exists");
      assert.equal(helper[0].prosecdef, true, "private website settings writer is SECURITY DEFINER");
    }
  }
});
test("update/insert actions only touch columns that exist, on tables with the RLS policy the action relies on", opts, () => {
  for (const a of ACTIONS.filter((x) => !("rpc" in x.call))) {
    const t = "update" in a.call ? a.call.update : a.call.insert;
    const cols = "update" in a.call ? Object.keys(t.patch({ enabled: true, published: true, worker_units: "10000", al_units: "10000", worker: "1", al: "1", value: 1, address: null, wenabled: true })) : Object.keys(t.row({ title: "t", body: "b", audience: "all" }, "u"));
    const have = new Set(q(`select column_name from information_schema.columns where table_schema='public' and table_name='${t.table}'`).map((r) => r.column_name));
    for (const c of cols) assert.ok(have.has(c), `${a.id}: ${t.table}.${c} does not exist`);
    const pol = q(`select cmd from pg_policies where schemaname='public' and tablename='${t.table}'`).map((r) => r.cmd);
    assert.ok(pol.includes("update" in a.call ? "UPDATE" : "INSERT"), `${a.id}: no RLS policy on ${t.table}`);
    assert.equal(q(`select relrowsecurity from pg_class where oid='public.${t.table}'::regclass`)[0].relrowsecurity, true);
  }
});
test("plain (non-embedded) selected columns of every table panel exist; RPC panels call real list functions", opts, () => {
  for (const s of SECTIONS) for (const p of s.panels) {
    if (p.source.kind === "table") {
      const plain = p.source.select.replace(/[a-z_]+:?[a-z_]*\([^)]*\)/g, "").split(",").map((c) => c.trim()).filter(Boolean);
      const r = rows(`select ${plain.join(",")} from public.${p.source.table} limit 0`); assert.equal(r.error, null, `${s.id}/${p.id}: ${r.error?.message}`);
      const o = rows(`select 1 from public.${p.source.table} order by ${p.source.order.col} limit 0`); assert.equal(o.error, null, `${s.id}/${p.id} order: ${o.error?.message}`);
    } else assert.equal(q(`select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and proname='${p.source.fn}'`).length, 1, p.source.fn);
  }
});
test("permission resolver output equals the database's own role/permission grants for each admin role", opts, () => {
  for (const role of ["super_admin", "moderator", "finance_admin", "support_admin"]) {
    const nested = q(`select json_build_object('admin_roles', json_build_object('admin_role_permissions', (select json_agg(json_build_object('admin_permissions', json_build_object('code', ap.code))) from public.admin_role_permissions rp join public.admin_permissions ap on ap.id=rp.permission_id where rp.role_id=r.id))) as x from public.admin_roles r where r.code='${role}'`);
    const got = [...toPermissionSet(nested.map((r) => r.x))].sort();
    const want = q(`select ap.code from public.admin_roles r join public.admin_role_permissions rp on rp.role_id=r.id join public.admin_permissions ap on ap.id=rp.permission_id where r.code='${role}' order by 1`).map((r) => r.code);
    assert.deepEqual(got, want, role); assert.ok(want.length >= 9, role);
  }
});
test("no default Super Admin and no admin role is assigned by any migration or seed", opts, () => {
  assert.equal(sql("select count(*) from public.admin_user_roles where user_id::text not like 'c0c0c0c0-%'").data, 0, "scratch DB built from migrations+seed has no admin assignment (c0c0c0c0-… ids belong to the concurrency test and are removed again)");
});
