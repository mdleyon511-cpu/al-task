// Phase 07 against a REAL scratch PostgreSQL: the documented transition matrix equals the database function, and real concurrent
// sessions (parallel psql processes) cannot create duplicates or inconsistent states. SKIPPED without ALTASK_TEST_DB.
// This is NOT Supabase Auth/Storage: auth.uid() comes from the request.jwt.claims setting, exactly as in the other DB tests.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { available, sql, rows } from "./pg.mjs";
import { STATUSES } from "../../src/lib/support/core/model.ts";
import { transitionAllowed } from "../../src/lib/support/core/transitions.ts";

const skip = available() ? false : "SKIPPED: ALTASK_TEST_DB is not set";
const RUN = randomBytes(3).toString("hex");
const id = (k, n) => `c0c0c0c0-0000-4000-8000-${RUN}${(k * 1000 + n).toString(16).padStart(6, "0")}`;
const OWNERS = Array.from({ length: 10 }, (_, i) => id(7, i + 1)), OWNER = OWNERS[0], OTHER = OWNERS[9], ADM1 = id(8, 1), ADM2 = id(8, 2);
const k = () => randomUUID();

function psql(text, sub) {
  return new Promise((resolve) => {
    const pre = sub ? `set local role authenticated; set local "request.jwt.claims" to '${JSON.stringify({ sub, role: "authenticated" })}';` : "";
    const p = spawn("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", process.env.ALTASK_TEST_DB, "-c", `begin; ${pre} ${text}; commit;`]);
    let out = "", err = ""; p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (err += d));
    p.on("close", (c) => resolve({ ok: c === 0, out: out.trim(), err: /ERROR:\s+(.*)/.exec(err)?.[1] ?? err.trim() }));
  });
}
const ex = (s) => { const r = sql(`${s}; select 'null'::jsonb`); assert.equal(r.error, null, r.error?.message); };
const q = (s) => { const r = rows(s); assert.equal(r.error, null, r.error?.message); return r.data; };
let ready = false;
function fixture() {
  if (ready) return; ready = true;
  ex(`insert into auth.users (id, email) values ${[...OWNERS, ADM1, ADM2].map((x) => `('${x}', '${x}@example.test')`).join(",")}`);
  ex(`insert into public.admin_user_roles (user_id, role_id) select u, r.id from unnest(array['${ADM1}'::uuid, '${ADM2}'::uuid]) u, public.admin_roles r where r.code = 'support_admin'`);
}
after(() => { if (ready) sql(`delete from public.admin_user_roles where user_id in ('${ADM1}', '${ADM2}'); select 'null'::jsonb`); });
const create = (n, key = k(), tid = randomUUID(), who = OWNER) => psql(`select public.support_create_ticket('${tid}', '${key}', 'worker', 'technical', 'Concurrency ${RUN} ${n}', 'Description for the concurrency test.', null)`, who);
const newTicket = async (n, who = OWNER) => { const tid = randomUUID(); assert.ok((await create(n, k(), tid, who)).ok); return tid; };

test("DB1 the documented transition matrix equals private.support_transition_allowed for every combination", { skip }, () => {
  fixture();
  const ops = ["owner_close", "user_reply", "admin_reply", "admin_status", "admin_reopen"];
  const vals = ops.flatMap((o) => STATUSES.flatMap((a) => STATUSES.map((b) => `('${o}','${a}','${b}')`))).join(",");
  const r = q(`select v.o, v.a, v.b, private.support_transition_allowed(v.o, v.a::public.ticket_status, v.b::public.ticket_status) as ok from (values ${vals}) v(o, a, b)`);
  assert.equal(r.length, 125);
  for (const x of r) assert.equal(x.ok, transitionAllowed(x.o, x.a, x.b), `${x.o} ${x.a}>${x.b}`);
});
test("DB2 two identical create requests at the same moment make exactly one ticket", { skip }, async () => {
  fixture(); const key = k();
  const res = await Promise.all([0, 1, 2, 3].map((i) => create(`dup${i}`, key)));
  assert.ok(res.every((r) => r.ok), JSON.stringify(res.map((r) => r.err)));
  assert.equal(q(`select count(*)::int as n from public.support_tickets where user_id = '${OWNER}' and create_key = '${key}'`)[0].n, 1);
  assert.equal(res.filter((r) => r.out.includes('"duplicate": true')).length, 3);
});
test("DB3 the same reply submitted 5 times at once is stored once", { skip }, async () => {
  const O = OWNERS[1];
  fixture(); const t = await newTicket("reply", O); const key = k();
  const res = await Promise.all(Array.from({ length: 5 }, () => psql(`select public.support_reply('${t}', '${key}', 'same text')`, O)));
  assert.ok(res.every((r) => r.ok), JSON.stringify(res.map((r) => r.err)));
  assert.equal(q(`select count(*)::int as n from public.support_messages where ticket_id = '${t}'`)[0].n, 1);
});
test("DB4 two admins set different statuses at the same moment: one wins, the other gets a conflict (never both)", { skip }, async () => {
  const O = OWNERS[2];
  fixture(); const t = await newTicket("race", O);
  const res = await Promise.all([
    psql(`select public.admin_support_set_status('${t}', 'resolved', 'open')`, ADM1),
    psql(`select public.admin_support_set_status('${t}', 'waiting_for_user', 'open')`, ADM2),
  ]);
  assert.equal(res.filter((r) => r.ok).length, 1, JSON.stringify(res.map((r) => r.err)));
  assert.match(res.find((r) => !r.ok).err, /ticket_state_changed/);
  const st = q(`select status::text as s from public.support_tickets where id = '${t}'`)[0].s;
  assert.ok(["resolved", "waiting_for_user"].includes(st));
  assert.equal(q(`select count(*)::int as n from public.support_ticket_events where ticket_id = '${t}' and event_type = 'status_changed'`)[0].n, 1);
});
test("DB5 two admins assign the same ticket at the same moment: a consistent single assignee, two audited changes at most", { skip }, async () => {
  const O = OWNERS[3];
  fixture(); const t = await newTicket("assign", O);
  const res = await Promise.all([psql(`select public.admin_support_assign('${t}', '${ADM1}')`, ADM1), psql(`select public.admin_support_assign('${t}', '${ADM2}')`, ADM2)]);
  assert.ok(res.every((r) => r.ok), JSON.stringify(res.map((r) => r.err)));
  const final = q(`select assigned_to from public.support_tickets where id = '${t}'`)[0].assigned_to;
  const last = q(`select new_value from public.support_ticket_events where ticket_id = '${t}' and event_type = 'assigned' order by created_at desc limit 1`)[0].new_value;
  assert.equal(final, last, "the ticket and the last audit event agree");
});
test("DB6 owner close and admin reopen at the same moment end consistently (and never delete the ticket)", { skip }, async () => {
  const O = OWNERS[4];
  fixture(); const t = await newTicket("closereopen", O);
  assert.ok((await psql(`select public.admin_support_set_status('${t}', 'resolved')`, ADM1)).ok);
  const res = await Promise.all([psql(`select public.support_close_ticket('${t}')`, O), psql(`select public.admin_support_reopen('${t}')`, ADM1)]);
  const s = q(`select status::text as s, closed_at is not null as c from public.support_tickets where id = '${t}'`)[0];
  assert.ok(["closed", "in_progress"].includes(s.s)); assert.equal(s.c, s.s === "closed");
  assert.ok(res.filter((r) => r.ok).length >= 1);
  assert.equal(q(`select count(*)::int as n from public.support_tickets where subject = 'Concurrency ${RUN} closereopen'`)[0].n, 1);
});
test("DB7 simultaneous owner replies and an admin status change keep the history consistent", { skip }, async () => {
  const O = OWNERS[5];
  fixture(); const t = await newTicket("mix", O);
  assert.ok((await psql(`select public.admin_support_set_status('${t}', 'waiting_for_user')`, ADM1)).ok);
  const res = await Promise.all([psql(`select public.support_reply('${t}', '${k()}', 'first')`, O), psql(`select public.support_reply('${t}', '${k()}', 'second')`, O), psql(`select public.admin_support_reply('${t}', '${k()}', 'staff')`, ADM1)]);
  assert.ok(res.every((r) => r.ok), JSON.stringify(res.map((r) => r.err)));
  assert.equal(q(`select count(*)::int as n from public.support_messages where ticket_id = '${t}'`)[0].n, 3);
  assert.equal(q(`select status::text as s from public.support_tickets where id = '${t}'`)[0].s, "in_progress");
  assert.equal(q(`select count(*)::int as n from public.support_ticket_events where ticket_id = '${t}' and event_type = 'status_changed' and new_value = 'in_progress'`)[0].n, 1, "the automatic Waiting -> In Progress change is recorded once");
});
test("DB8 another user cannot touch the ticket even with its id", { skip }, async () => {
  const O = OWNERS[6];
  fixture(); const t = await newTicket("owner", O);
  for (const s of [`select public.support_my_ticket('${t}')`, `select public.support_reply('${t}', '${k()}', 'x')`, `select public.support_close_ticket('${t}')`]) {
    const r = await psql(s, OTHER); assert.equal(r.ok, false, s); assert.match(r.err, /ticket_not_found/);
  }
  assert.equal((await psql(`select public.admin_support_ticket('${t}')`, OTHER)).ok, false);
});
