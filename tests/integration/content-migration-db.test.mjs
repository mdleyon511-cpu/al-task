// Phase 09 migration against LEGACY data, on throw-away copies of a Phase 08 baseline scratch database.
// Gate: ALTASK_BASELINE_DB = a scratch database that has Phase 02-08 applied and NOT Phase 09 (it is only read: pg_dump | psql into a new copy).
// SKIPPED without it. Never point it at Production: it creates and drops its own databases (names start with p09mig_).
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

const BASE = process.env.ALTASK_BASELINE_DB || "";
const ok = () => BASE && spawnSync("psql", ["-X", "-q", "-At", "-d", BASE, "-c", "select 1"], { encoding: "utf8" }).status === 0 && spawnSync("psql", ["-X", "-At", "-d", BASE, "-c", "select to_regclass('public.guide_versions') is null"], { encoding: "utf8" }).stdout.trim() === "t";
const skip = ok() ? false : "SKIPPED: ALTASK_BASELINE_DB is not set (or already has Phase 09)";
const MIG = new URL("../../supabase/migrations/20261215120000_phase09_guides_rules.sql", import.meta.url).pathname;
const RB = new URL("../../supabase/rollback/20261215120000_phase09_rollback.sql", import.meta.url).pathname;
const made = [];
const psql = (db, args) => spawnSync("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", db, ...args], { encoding: "utf8" });
const q = (db, text) => { const r = psql(db, ["-c", text]); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
function clone() {
  const name = `p09mig_${randomBytes(3).toString("hex")}`; made.push(name);
  assert.equal(spawnSync("psql", ["-X", "-q", "-d", "postgres", "-c", `create database ${name}`], { encoding: "utf8" }).status, 0);
  const dump = spawnSync("pg_dump", [BASE], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }); assert.equal(dump.status, 0);
  const load = spawnSync("psql", ["-X", "-q", "-d", name], { input: dump.stdout, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }); assert.equal(load.status, 0, load.stderr);
  return name;
}
after(() => { for (const n of made) spawnSync("psql", ["-X", "-q", "-d", "postgres", "-c", `drop database if exists ${n}`]); });
// The migration has no BEGIN/COMMIT of its own (project convention: the Supabase CLI runs each file in one transaction); psql needs -1 for the same atomicity.
const apply = (db) => psql(db, ["-1", "-f", MIG]);
const HASH = "select md5(string_agg(id::text||rule_id::text||version_number::text||title||content||is_published::text||published_at::text, '|' order by rule_id, version_number)) from public.platform_rule_versions where is_published";
const GHASH = "select md5(string_agg(id::text||title||slug||content||category_id::text||is_published::text, '|' order by slug)) from public.guides";
const LEGACY = `
insert into public.guide_categories (id, name, slug, is_published) values ('a0000000-0000-4000-8000-000000000001','Legacy cat','legacy-cat',true), ('a0000000-0000-4000-8000-000000000002','Hidden cat','hidden-cat',false);
insert into public.guides (id, category_id, title, slug, content, audience, is_published, published_at) values
 ('a0000000-0000-4000-8000-0000000000a1','a0000000-0000-4000-8000-000000000001','Old published guide','old-pub','Legacy content body','all',true, now() - interval '10 days'),
 ('a0000000-0000-4000-8000-0000000000a2','a0000000-0000-4000-8000-000000000001','Old draft guide','old-draft','Legacy draft body text','worker',false,null),
 ('a0000000-0000-4000-8000-0000000000a3','a0000000-0000-4000-8000-000000000002','Hidden category guide','old-hidden','Legacy hidden body','all',true, now() - interval '3 days');
insert into public.platform_rules (id, slug, title, is_active) values ('b0000000-0000-4000-8000-000000000001','legacy-rules','Legacy rules',true), ('b0000000-0000-4000-8000-000000000002','legacy-empty','Never published',true);
insert into public.platform_rule_versions (id, rule_id, version_number, title, content, is_published, published_at) values
 ('b0000000-0000-4000-8000-0000000000b1','b0000000-0000-4000-8000-000000000001',1,'Legacy rules v1','Rule text version one long enough',true, '2026-11-01 10:00+00'),
 ('b0000000-0000-4000-8000-0000000000b2','b0000000-0000-4000-8000-000000000001',2,'Legacy rules v2','Rule text version two long enough',true, '2026-12-01 10:00+00'),
 ('b0000000-0000-4000-8000-0000000000b3','b0000000-0000-4000-8000-000000000001',3,'Legacy rules v3 draft','Draft rule text version three',false, null),
 ('b0000000-0000-4000-8000-0000000000b4','b0000000-0000-4000-8000-000000000002',1,'Unpublished only','Never published rule text here',false, null);`;

test("M1 clean database: the migration applies, and a second application fails safely (no silent double-apply)", { skip }, () => {
  const db = clone(); const r = apply(db); assert.equal(r.status, 0, r.stderr);
  assert.equal(q(db, "select count(*) from public.admin_permissions where code in ('guides.create','guides.edit','guides.publish','guides.archive','guides.categories','rules.create','rules.edit','rules.publish','rules.acknowledgements')"), "9");
  const again = apply(db); assert.notEqual(again.status, 0); assert.match(again.stderr, /already exists/);
  assert.equal(q(db, "select count(*) from public.guide_versions"), "0");
});
test("M2 legacy data: every guide becomes version 1 with the right status; rule versions keep identical published content", { skip }, () => {
  const db = clone(); assert.equal(psql(db, ["-c", LEGACY]).status, 0);
  const rh = q(db, HASH), gh = q(db, GHASH);
  const r = apply(db); assert.equal(r.status, 0, r.stderr);
  assert.equal(q(db, HASH), rh, "published rule versions: id, rule, number, title, content, flag and publication time are unchanged");
  assert.equal(q(db, GHASH), gh, "guides keep id, title, slug, content, category and flag");
  assert.equal(q(db, "select string_agg(slug || ':' || status || ':' || (published_version_id is not null)::text, ',' order by slug) from public.guides"), "old-draft:draft:false,old-hidden:published:true,old-pub:published:true");
  assert.equal(q(db, "select string_agg(version_number || ':' || status || ':' || coalesce(effective_at = published_at, false)::text, ',' order by rule_id, version_number) from public.platform_rule_versions"), "1:published:true,2:published:true,3:draft:false,1:draft:false");
  assert.equal(q(db, "select count(*) from public.rule_acknowledgements"), "0", "no acknowledgement is ever invented for existing rules");
  assert.equal(q(db, "select count(*) from public.announcements where source_rule_version_id is not null"), "0", "no notification is sent for existing rules");
});
test("M3 after the migration published rule versions stay immutable, including the one-time backfill exception", { skip }, () => {
  const db = clone(); psql(db, ["-c", LEGACY]); assert.equal(apply(db).status, 0);
  for (const stmt of ["update public.platform_rule_versions set content = 'tampered rule text long enough' where version_number = 1 and is_published",
                      "update public.platform_rule_versions set status = 'published', effective_at = now() where version_number = 1 and is_published",
                      "update public.platform_rule_versions set status = null where is_published",
                      "update public.platform_rule_versions set change_summary = 'x' where is_published",
                      "delete from public.platform_rule_versions where is_published"]) {
    const r = psql(db, ["-c", stmt]); assert.notEqual(r.status, 0, stmt); assert.match(r.stderr, /immutable|append-only|not-null|violates|cannot|restrict/i, stmt);
  }
});
test("M4 legacy data is served correctly: effective / superseded states, audience and hidden categories", { skip }, () => {
  const db = clone(); psql(db, ["-c", LEGACY]); assert.equal(apply(db).status, 0);
  const U = "90000000-0000-4000-8000-0000000000cc";
  q(db, `insert into auth.users (id, email) values ('${U}', 'legacy@example.test') on conflict do nothing`);
  const as = (text) => q(db, `begin; set local role authenticated; set local "request.jwt.claims" to '{"sub":"${U}","role":"authenticated"}'; ${text}; rollback`).split("\n").filter((l) => !/^(BEGIN|SET|ROLLBACK)$/.test(l)).join("|");
  assert.equal(as("select (public.help_guide_get('old-pub'))->>'title'"), "Old published guide");
  assert.equal(as("select coalesce((public.help_guide_get('old-draft'))->>'title', 'none')"), "none", "legacy draft guide stays hidden");
  assert.equal(as("select coalesce((public.help_guide_get('old-hidden'))->>'title', 'none')"), "none", "a guide in an unpublished category stays hidden");
  assert.equal(as("select (public.my_rules_overview())->'rules'->0->'current'->>'versionNumber'"), "2");
  assert.equal(as("select public.my_rule_version_get('b0000000-0000-4000-8000-0000000000b1')->>'state'"), "superseded");
  assert.equal(as("select coalesce(public.my_rule_version_get('b0000000-0000-4000-8000-0000000000b3')->>'id', 'none')"), "none", "legacy draft rule version stays hidden");
});
test("M5 rollback keeps all legacy rows byte-identical, restores Phase 02's trigger function, and re-apply works", { skip }, () => {
  const db = clone(); psql(db, ["-c", LEGACY]);
  const rh = q(db, HASH), gh = q(db, GHASH);
  const fn = () => q(db, "select md5(replace(pg_get_functiondef('private.platform_rule_version_before()'::regprocedure), E'\\r', ''))");
  const fn0 = fn();
  assert.equal(apply(db).status, 0);
  assert.notEqual(fn(), fn0, "during Phase 09 the guard carries the one-time backfill exception");
  const rb = psql(db, ["-f", RB]); assert.equal(rb.status, 0, rb.stderr);
  assert.equal(fn(), fn0, "Phase 02's original trigger function is restored exactly");
  assert.equal(q(db, HASH), rh); assert.equal(q(db, GHASH), gh);
  assert.equal(q(db, "select to_regclass('public.guide_versions') is null and to_regclass('public.rule_acknowledgements') is null"), "t");
  assert.equal(q(db, "select count(*) from public.admin_permissions where code like 'guides.%' and code not in ('guides.view','guides.manage') or code like 'rules.%' and code not in ('rules.view','rules.manage')"), "0");
  const again = apply(db); assert.equal(again.status, 0, again.stderr);
  assert.equal(q(db, HASH), rh, "published content still identical after re-apply");
});
test("M6 the precheck flags a legacy guide that the migration would reject, and the migration then fails without changing anything", { skip }, () => {
  const db = clone();
  q(db, `insert into public.guide_categories (id, name, slug, is_published) values ('a0000000-0000-4000-8000-000000000001','C','c',true)`);
  q(db, `insert into public.guides (category_id, title, slug, content, is_published, published_at) values ('a0000000-0000-4000-8000-000000000001','Bad guide','bad','<script>alert(1)</script>',true, now())`);
  const pre = psql(db, ["-f", new URL("../../supabase/prechecks/phase09-precheck.sql", import.meta.url).pathname, "-F", "|"]);
  assert.match(pre.stdout, /script-capable markup\|blocking\|f\|/);
  const r = apply(db); assert.notEqual(r.status, 0);
  assert.equal(q(db, "select to_regclass('public.guide_versions') is null"), "t", "a failed migration leaves no half-applied Phase 09 table (single transaction)");
});
test("M7 the optional seed runs twice without duplicates and publishes no rule, announcement or notification", { skip }, () => {
  const db = clone(); assert.equal(apply(db).status, 0);
  const seed = new URL("../../supabase/seed/phase09_initial_content.sql", import.meta.url).pathname;
  assert.equal(psql(db, ["-f", seed]).status, 0); const n1 = q(db, "select count(*) from public.guides");
  assert.equal(psql(db, ["-f", seed]).status, 0); assert.equal(q(db, "select count(*) from public.guides"), n1);
  assert.equal(q(db, "select count(*) from public.platform_rule_versions where status = 'published'"), "0");
  assert.equal(q(db, "select count(*) from public.announcements where source_rule_version_id is not null"), "0");
  assert.equal(q(db, "select count(*) from public.guide_versions"), n1);
  assert.equal(q(db, "select count(*) from public.guides where status <> 'published'"), "0");
  assert.match(readFileSync(seed, "utf8"), /DRAFT for owner review/);
});
