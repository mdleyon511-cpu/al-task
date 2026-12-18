// REAL concurrency against a scratch PostgreSQL for Phase 08: several psql sessions run at the same moment.
// SKIPPED without ALTASK_TEST_DB. Never point it at Production. All data is created with this run's random ids.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { available, sql, rows } from "./pg.mjs";

const skip = available() ? false : "SKIPPED: ALTASK_TEST_DB is not set";
const RUN = randomBytes(3).toString("hex");
const uid = (kind, n) => `d8d8d8d8-0000-4000-8000-${RUN}${(kind * 1000 + n).toString(16).padStart(6, "0")}`;
const USERS = Array.from({ length: 12 }, (_, i) => uid(1, i + 1)), ADMIN = uid(3, 1);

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
  ex(`insert into auth.users (id, email) select x, x || '@example.test' from unnest(array[${[...USERS, ADMIN].map((x) => `'${x}'::uuid`).join(",")}]) x`);
  ex(`update public.profiles set username = 'd8' || '${RUN}' || substr(id::text, 33) where id in (${USERS.map((x) => `'${x}'`).join(",")})`);
  ex(`insert into public.admin_user_roles (user_id, role_id) select '${ADMIN}'::uuid, id from public.admin_roles where code = 'super_admin'`);
}
const usernames = () => q(`select username from public.profiles where id in (${USERS.map((x) => `'${x}'`).join(",")}) order by id`).map((r) => r.username);
// The Super Admin role assignment is the only global fixture other suites inspect ("no admin role is assigned"): always remove it again.
after(() => { if (ready && !skip) { try { sql(`delete from public.admin_user_roles where user_id = '${ADMIN}'; select 'null'::jsonb`); } catch { /* best effort */ } } });
const adminCall = (text) => psql(text, "authenticated", ADMIN);

test("12 sessions deliver the same event at once: exactly one notification", { skip }, async () => {
  fixture();
  const key = `d8-same-${RUN}`;
  const res = await Promise.all(Array.from({ length: 12 }, () => psql(`select private.deliver_notification('${USERS[0]}'::uuid, 'task_approved', 'Task approved', 'Your task was approved.', 'task_submission', null, '${key}', '{}'::jsonb, '/worker/my-tasks', 'task_updates', false)`)));
  assert.ok(res.every((r) => r.ok), res.map((r) => r.err).join("|"));
  assert.equal(q(`select count(*)::int as n from public.notifications where user_id = '${USERS[0]}' and idempotency_key = '${key}'`)[0].n, 1);
  assert.equal(new Set(res.map((r) => r.out.trim()).filter(Boolean)).size <= 2, true, "at most the id and an empty/null result");
});
test("a disabled category is skipped under concurrency too (no row, no error)", { skip }, async () => {
  fixture();
  ex(`insert into public.notification_preferences (user_id, category_code, enabled) values ('${USERS[1]}', 'wallet_updates', false)`);
  const res = await Promise.all(Array.from({ length: 6 }, (_, i) => psql(`select private.deliver_notification('${USERS[1]}'::uuid, 'withdrawal_status', 'Withdrawal completed', 'Done.', null, null, 'd8-pref-${RUN}-${i}', '{}'::jsonb, '/worker/withdraw', 'wallet_updates', false)`)));
  assert.ok(res.every((r) => r.ok));
  assert.equal(q(`select count(*)::int as n from public.notifications where user_id = '${USERS[1]}'`)[0].n, 0);
});
test("parallel batch workers on one announcement: every group member delivered exactly once", { skip }, async () => {
  fixture();
  const g = await adminCall(`select public.admin_group_save(null, 'D8 group ${RUN}', 'concurrency')`);
  assert.ok(g.ok, g.err);
  const gid = q(`select id from public.notification_user_groups where name = 'D8 group ${RUN}'`)[0].id;
  const add = await adminCall(`select public.admin_group_add_members('${gid}'::uuid, array[${usernames().map((x) => `'${x}'`).join(",")}])`);
  assert.ok(add.ok, add.err);
  const s = await adminCall(`select public.admin_announcement_save(null, 'D8 broadcast ${RUN}', 'Concurrency check message.', false, false, false, false, array['${gid}']::uuid[], null, null, null)`);
  assert.ok(s.ok, s.err);
  const aid = q(`select id from public.announcements where title = 'D8 broadcast ${RUN}'`)[0].id;
  const pub = await Promise.all([adminCall(`select public.admin_announcement_publish('${aid}'::uuid)`), adminCall(`select public.admin_announcement_publish('${aid}'::uuid)`), adminCall(`select public.admin_announcement_publish('${aid}'::uuid)`)]);
  assert.ok(pub.every((r) => r.ok), pub.map((r) => r.err).join("|"));
  assert.equal(q(`select count(*)::int as n from public.announcement_events where announcement_id = '${aid}' and event_type = 'publish_requested'`)[0].n, 1, "publish is idempotent: one acceptance event");
  for (let round = 0; round < 6; round++) {
    const r = await Promise.all(Array.from({ length: 6 }, () => psql(`select private.announcement_process_batch('${aid}'::uuid, 5)`)));
    assert.ok(r.every((x) => x.ok), r.map((x) => x.err).join("|"));
    if (q(`select status from public.announcements where id = '${aid}'`)[0].status === "published") break;
  }
  assert.equal(q(`select status from public.announcements where id = '${aid}'`)[0].status, "published");
  assert.equal(q(`select count(*)::int as n from public.announcement_deliveries where announcement_id = '${aid}'`)[0].n, 12);
  assert.equal(q(`select count(*)::int as n from public.announcement_deliveries where announcement_id = '${aid}' and state = 'delivered'`)[0].n, 12);
  const dup = q(`select user_id, count(*)::int as n from public.notifications where related_entity_id = '${aid}' group by user_id having count(*) > 1`);
  assert.deepEqual(dup, [], "no user received two copies");
  assert.equal(q(`select count(*)::int as n from public.notifications where related_entity_id = '${aid}'`)[0].n, 12);
});
test("parallel scheduler runs promote a due announcement exactly once", { skip }, async () => {
  fixture();
  const s = await adminCall(`select public.admin_announcement_save(null, 'D8 scheduled ${RUN}', 'Scheduled message.', false, false, true, false, '{}', null, null, null)`);
  assert.ok(s.ok, s.err);
  const aid = q(`select id from public.announcements where title = 'D8 scheduled ${RUN}'`)[0].id;
  const sc = await adminCall(`select public.admin_announcement_schedule('${aid}'::uuid, now() + interval '1 hour')`);
  assert.ok(sc.ok, sc.err);
  const early = await Promise.all(Array.from({ length: 4 }, () => psql(`select (public.service_process_announcements(1, 20) ->> 'promoted')`, "service_role")));
  assert.ok(early.every((r) => r.ok && r.out.trim() === "0"), "nothing is published early: " + early.map((r) => r.out + r.err).join("|"));
  ex(`update public.announcements set scheduled_for = now() - interval '1 minute' where id = '${aid}'`);
  const runs = await Promise.all(Array.from({ length: 6 }, () => psql(`select (public.service_process_announcements(1, 20) ->> 'promoted')`, "service_role")));
  assert.ok(runs.every((r) => r.ok), runs.map((r) => r.err).join("|"));
  assert.equal(runs.reduce((a, r) => a + Number(r.out.trim().split("\n")[0] || 0), 0), 1, "promoted exactly once across all concurrent runs");
  assert.equal(q(`select count(*)::int as n from public.announcement_events where announcement_id = '${aid}' and event_type = 'published_by_scheduler'`)[0].n, 1);
});
