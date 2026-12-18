// Phase 09 against a REAL scratch PostgreSQL: separate psql sessions run at the same moment (concurrency) plus end-to-end checks of the
// app flows against the real functions. SKIPPED without ALTASK_TEST_DB. Never point it at Production. All data uses this run's random ids.
// Use a database that is NOT shared with the SQL test suite: this file leaves its guides/rules behind (a scratch database is disposable).
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { available, sql, rows } from "./pg.mjs";
import { acknowledgeRuleFlow, saveGuideFlow, guideActionFlow, saveRuleFlow, ruleActionFlow } from "../../src/lib/content/core/flows.ts";
import { userClient as rawClient } from "./pg.mjs";
// pg.mjs unwraps only scalar results; these functions return one jsonb object, which comes back as a one-element array.
const userClient = (u) => { const c = rawClient(u); return { ...c, rpc: async (fn, a) => { const r = await c.rpc(fn, a); return r.error || !Array.isArray(r.data) || r.data.length !== 1 ? r : { data: r.data[0], error: null }; } }; };

const skip = available() ? false : "SKIPPED: ALTASK_TEST_DB is not set";
const RUN = randomBytes(3).toString("hex");
const uid = (kind, n) => `d9d9d9d9-0000-4000-8000-${RUN}${(kind * 1000 + n).toString(16).padStart(6, "0")}`;
const USERS = Array.from({ length: 12 }, (_, i) => uid(1, i + 1)), ADMIN = uid(3, 1), NOPERM = uid(3, 2);

function psql(text, role, sub) {
  return new Promise((resolve) => {
    const pre = role ? `set local role ${role}; set local "request.jwt.claims" to '${JSON.stringify(sub ? { sub, role } : { role })}';` : "";
    const p = spawn("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", process.env.ALTASK_TEST_DB, "-c", `begin; ${pre} ${text}; commit;`]);
    let out = "", err = ""; p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (err += d));
    p.on("close", (c) => resolve({ ok: c === 0, out, err: /ERROR:\s+(.*)/.exec(err)?.[1] ?? err.trim() }));
  });
}
const q = (s) => { const r = rows(s); assert.equal(r.error, null, r.error?.message); return r.data; };
const ex = (s) => { const r = sql(`${s}; select 'null'::jsonb`); assert.equal(r.error, null, r.error?.message); };
let ready = false;
function fixture() {
  if (ready) return; ready = true;
  ex(`insert into auth.users (id, email) select x, x || '@example.test' from unnest(array[${[...USERS, ADMIN, NOPERM].map((x) => `'${x}'::uuid`).join(",")}]) x`);
  ex(`insert into public.admin_user_roles (user_id, role_id) select '${ADMIN}'::uuid, id from public.admin_roles where code = 'super_admin'`);
}
after(() => { if (ready && !skip) { try { sql(`delete from public.admin_user_roles where user_id = '${ADMIN}'; select 'null'::jsonb`); } catch { /* best effort */ } } });
const admin = (text) => psql(text, "authenticated", ADMIN);
const one = async (text) => { const r = await admin(text); assert.ok(r.ok, r.err); return r.out.trim(); };
const js = (s) => `'${String(s).replace(/'/g, "''")}'`;

async function makeCategory(slug) {
  await one(`select public.admin_guide_category_save(null, ${js("Cat " + slug)}, ${js(slug)}, null, 1, true)`);
  return q(`select id from public.guide_categories where slug = ${js(slug)}`)[0].id;
}
async function makeGuideDraft(cat, slug) {
  const out = await one(`select public.admin_guide_save(null, '${cat}'::uuid, ${js("Guide " + slug)}, ${js(slug)}, 'A summary long enough.', 'guide', 'all', 'Some guide content for the test.', 'first', null)`);
  return JSON.parse(out).id;
}
async function makeRuleDraft(slug, important, effective = null) {
  const out = await one(`select public.admin_rule_save(null, ${js(slug)}, ${js("Rules " + slug)}, 'Rule text that is long enough for the check.', 'first version', ${important}, ${effective ? js(effective) + "::timestamptz" : "null"}, null)`);
  return JSON.parse(out);
}

test("N1 publishing the same guide from 10 sessions at once creates exactly one published version", { skip }, async () => {
  fixture();
  const gid = await makeGuideDraft(await makeCategory(`c1-${RUN}`), `g1-${RUN}`);
  const res = await Promise.all(Array.from({ length: 10 }, () => admin(`select public.admin_guide_publish('${gid}'::uuid, null)`)));
  assert.ok(res.some((r) => r.ok), JSON.stringify(res.map((r) => r.err)));
  for (const r of res.filter((x) => !x.ok)) assert.match(r.err, /no_draft|guide_changed|already/, r.err);
  const v = q(`select count(*) filter (where status = 'published')::int as pub, count(*) filter (where status = 'draft')::int as dr, max(version_number)::int as maxv from public.guide_versions where guide_id = '${gid}'`)[0];
  assert.deepEqual(v, { pub: 1, dr: 0, maxv: 1 });
  const g = q(`select status, current_version, is_published, published_version_id is not null as pv from public.guides where id = '${gid}'`)[0];
  assert.deepEqual(g, { status: "published", current_version: 1, is_published: true, pv: true });
});
test("N2 saving the same draft revision from 8 sessions at once: one winner, the rest get a conflict", { skip }, async () => {
  fixture();
  const gid = await makeGuideDraft(await makeCategory(`c2-${RUN}`), `g2-${RUN}`);
  const rev = q(`select revision from public.guides where id = '${gid}'`)[0].revision;
  const cat = q(`select category_id as c from public.guides where id = '${gid}'`)[0].c;
  const res = await Promise.all(Array.from({ length: 8 }, (_, i) => admin(`select public.admin_guide_save('${gid}'::uuid, '${cat}'::uuid, ${js("Edit " + i + " title")}, ${js(`g2-${RUN}`)}, 'A summary long enough.', 'guide', 'all', 'Edited content number ${i} here.', null, ${rev})`)));
  const wins = res.filter((r) => r.ok).length;
  assert.equal(wins, 1, JSON.stringify(res.map((r) => r.err)));
  for (const r of res.filter((x) => !x.ok)) assert.match(r.err, /guide_changed/);
});
test("N3 the same user acknowledging one rule version 10 times at once leaves exactly one row", { skip }, async () => {
  fixture();
  const d = await makeRuleDraft(`r3-${RUN}`, false);
  await one(`select public.admin_rule_publish('${d.versionId}'::uuid, null, null)`);
  const res = await Promise.all(Array.from({ length: 10 }, () => psql(`select public.my_acknowledge_rule('${d.versionId}'::uuid)`, "authenticated", USERS[0])));
  assert.ok(res.every((r) => r.ok), JSON.stringify(res.map((r) => r.err)));
  assert.equal(q(`select count(*)::int as n from public.rule_acknowledgements where user_id = '${USERS[0]}' and rule_version_id = '${d.versionId}'`)[0].n, 1);
  assert.equal(q(`select count(*)::int as n from public.rule_acknowledgements where rule_version_id = '${d.versionId}' and user_id <> '${USERS[0]}'`)[0].n, 0, "no other user is acknowledged by this");
});
test("N4 acknowledgement by 12 different users at once: 12 rows, each for its own user only", { skip }, async () => {
  fixture();
  const d = await makeRuleDraft(`r4-${RUN}`, false);
  await one(`select public.admin_rule_publish('${d.versionId}'::uuid, null, null)`);
  const res = await Promise.all(USERS.map((u) => psql(`select public.my_acknowledge_rule('${d.versionId}'::uuid)`, "authenticated", u)));
  assert.ok(res.every((r) => r.ok), JSON.stringify(res.map((r) => r.err)));
  assert.deepEqual(q(`select user_id from public.rule_acknowledgements where rule_version_id = '${d.versionId}' order by user_id`).map((r) => r.user_id), [...USERS].sort());
});
test("N5 publishing one important rule version from 8 sessions at once: published once, one announcement, no duplicate notifications", { skip }, async () => {
  fixture();
  const d = await makeRuleDraft(`r5-${RUN}`, true);
  const res = await Promise.all(Array.from({ length: 8 }, () => admin(`select public.admin_rule_publish('${d.versionId}'::uuid, null, null)`)));
  assert.ok(res.some((r) => r.ok), JSON.stringify(res.map((r) => r.err)));
  assert.equal(q(`select count(*)::int as n from public.platform_rule_versions where id = '${d.versionId}' and status = 'published'`)[0].n, 1);
  assert.equal(q(`select count(*)::int as n from public.announcements where source_rule_version_id = '${d.versionId}'`)[0].n, 1);
  // deliver through the Phase 08 scheduler, twice, and from two parallel workers: each user gets exactly one notification
  const run = await Promise.all([0, 1].map(() => psql(`select public.service_process_announcements(500, 10)`, "service_role", null)));
  assert.ok(run.every((r) => r.ok), JSON.stringify(run.map((r) => r.err)));
  await psql(`select public.service_process_announcements(500, 10)`, "service_role", null);
  const dest = `/account/rules/${d.versionId}`;
  for (const u of USERS.slice(0, 4)) assert.equal(q(`select count(*)::int as n from public.notifications where user_id = '${u}' and destination = '${dest}'`)[0].n, 1, u);
});
test("N6 a drafted rule version is invisible to users and to acknowledgement until it is published", { skip }, async () => {
  fixture();
  const d = await makeRuleDraft(`r6-${RUN}`, false);
  const c = userClient(USERS[2]);
  assert.equal((await c.rpc("my_rule_version_get", { p_version_id: d.versionId })).data, null);
  const a = await c.rpc("my_acknowledge_rule", { p_version_id: d.versionId }); assert.ok(a.error); assert.match(a.error.message, /rule_version_not_found/);
  assert.equal(q(`select count(*)::int as n from public.rule_acknowledgements where rule_version_id = '${d.versionId}'`)[0].n, 0);
});
test("N7 app flows over the real functions: acknowledge once, again says 'already', a user without admin rights cannot save", { skip }, async () => {
  fixture();
  const d = await makeRuleDraft(`r7-${RUN}`, false);
  await one(`select public.admin_rule_publish('${d.versionId}'::uuid, null, null)`);
  const base = (u) => ({ user: { id: u, emailConfirmed: true }, limiter: { hit: () => ({ ok: true, retryAfterSec: 0 }) }, ip: null, client: userClient(u) });
  const first = await acknowledgeRuleFlow(base(USERS[5]), { versionId: d.versionId }); assert.equal(first.status, "success"); assert.equal(first.data.already, false);
  const again = await acknowledgeRuleFlow(base(USERS[5]), { versionId: d.versionId }); assert.equal(again.status, "success"); assert.equal(again.data.already, true);
  const denied = await saveGuideFlow(base(NOPERM), { categoryId: q(`select id from public.guide_categories limit 1`)[0].id, title: "Nope nope", slug: `nope-${RUN}`, summary: "A summary long enough.", kind: "guide", audience: "all", content: "Content long enough here." });
  assert.equal(denied.status, "error"); assert.equal(q(`select count(*)::int as n from public.guides where slug = 'nope-${RUN}'`)[0].n, 0);
  const deniedRule = await ruleActionFlow(base(NOPERM), { kind: "publish", versionId: d.versionId, confirm: "on" }); assert.equal(deniedRule.status, "error");
  const deniedGuide = await guideActionFlow(base(NOPERM), { kind: "archive", id: d.ruleId, confirm: "on" }); assert.equal(deniedGuide.status, "error");
  void saveRuleFlow;
});
test("N cleanup: the throw-away admin of this test is removed again", { skip }, () => {
  fixture();
  ex(`delete from public.admin_user_roles where user_id = '${ADMIN}'`);
  assert.equal(q(`select count(*)::int as n from public.admin_user_roles where user_id = '${ADMIN}'`)[0].n, 0);
});
