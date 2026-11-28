// REAL concurrency against a scratch PostgreSQL: several psql sessions run at the same moment (not one session in a loop).
// SKIPPED without ALTASK_TEST_DB. Never point it at Production.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { available, sql, rows } from "./pg.mjs";

const skip = available() ? false : "SKIPPED: ALTASK_TEST_DB is not set";
const RUN = randomBytes(3).toString("hex");
const u = (n) => `c0c0c0c0-${RUN.padStart(4, "0").slice(0, 4)}-4000-8000-${RUN}${String(n).padStart(6, "0")}`.slice(0, 36);
const uid = (kind, n) => { const h = (kind * 1000 + n).toString(16).padStart(6, "0"); return `c0c0c0c0-0000-4000-8000-${RUN}${h}`; };

function psql(text, role, sub) {
  return new Promise((resolve) => {
    const pre = role ? `set local role ${role}; set local "request.jwt.claims" to '${JSON.stringify({ sub, role })}';` : "";
    const p = spawn("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", process.env.ALTASK_TEST_DB, "-c", `begin; ${pre} ${text}; commit;`]);
    let err = ""; p.stderr.on("data", (d) => (err += d)); p.on("close", (c) => resolve({ ok: c === 0, err: /ERROR:\s+(.*)/.exec(err)?.[1] ?? err.trim() }));
  });
}
const q = (s) => { const r = rows(s); assert.equal(r.error, null, r.error?.message); return r.data; };
const ex = (s) => { const r = sql(`${s}; select 'null'::jsonb`); assert.equal(r.error, null, r.error?.message); };

const NET = `c0c0c0c0-0000-4000-8000-${RUN}0000a1`, SVC = `c0c0c0c0-0000-4000-8000-${RUN}0000b1`;
let ready = false;
function fixture() {
  if (ready) return; ready = true;
  const workers = Array.from({ length: 8 }, (_, i) => uid(1, i + 1));
  ex(`insert into auth.users (id, email) select x, x || '@example.test' from unnest(array[${[...workers, uid(2, 1), uid(2, 2), uid(3, 1)].map((x) => `'${x}'::uuid`).join(",")}]) x`);
  ex(`insert into public.admin_user_roles (user_id, role_id) select '${uid(3, 1)}'::uuid, id from public.admin_roles where code = 'super_admin'`);
  ex(`insert into public.networks (id, name, slug, sort_order, min_public_posts) values ('${NET}', 'CC Net ${RUN}', 'cc-${RUN}', 9000, 0)`);
  ex(`insert into public.services (id, network_id, service_name, service_slug, service_category, advertiser_price_per_1000, worker_reward_per_1000, platform_commission_per_1000) values ('${SVC}', '${NET}', 'CC Like', 'like', 'like', 4, 2, 2)`);
  ex(`insert into public.service_instruction_templates (service_id, title, instructions) values ('${SVC}', 'T', 'Like it')`);
  ex(`insert into public.user_network_accounts (user_id, network_id, account_username, normalized_identifier, status, declared_profile_photo, declared_profile_public) select x, '${NET}', 'cc' || substr(x::text, 30), 'cc' || substr(x::text, 30), 'pending', true, true from unnest(array[${workers.map((x) => `'${x}'::uuid`).join(",")}]) x`);
  ex(`insert into public.network_account_evidence (user_network_account_id, user_id, source, profile_photo_present, profile_is_public, public_post_count, observed_identifier, identity_matches, required_public_posts) select a.id, a.user_id, 'automatic', true, true, 99, a.normalized_identifier, false, 0 from public.user_network_accounts a where a.network_id = '${NET}'`);
  ex(`update public.user_network_accounts set status = 'verified', verified_at = now() where network_id = '${NET}'`);
  ex(`do $$ begin perform private.apply_wallet_transaction('${uid(2, 1)}', 'deposit_credit', 50, 0, 'cc-fund-1-${RUN}', null, null, null, null, '{}'); perform private.apply_wallet_transaction('${uid(2, 2)}', 'deposit_credit', 50, 0, 'cc-fund-2-${RUN}', null, null, null, null, '{}'); end $$`);
}
const W = (i) => uid(1, i), ADV1 = () => uid(2, 1), ADV2 = () => uid(2, 2), ADMIN = () => uid(3, 1);
const launch = (adv, qty, rid) => psql(`select public.launch_campaign('${SVC}', 'https://t.example/${RUN}', ${qty}, null, null, null, '${rid}'::uuid)`, "authenticated", adv);
const rid = (n) => `c0c0c0c0-1111-4000-8000-${RUN}${String(n).padStart(6, "0")}`;

test("CC1 the LAST slot goes to exactly one of 8 simultaneous workers", { skip }, async () => {
  fixture();
  assert.ok((await launch(ADV1(), 1, rid(1))).ok);
  const cid = q(`select id from public.campaigns where advertiser_id = '${ADV1()}' and quantity_total = 1`)[0].id;
  const res = await Promise.all(Array.from({ length: 8 }, (_, i) => psql(`select public.reserve_task('${cid}')`, "authenticated", W(i + 1))));
  assert.equal(res.filter((r) => r.ok).length, 1, JSON.stringify(res.map((r) => r.err)));
  assert.equal(q(`select count(*) as n from public.task_reservations where campaign_id = '${cid}' and status = 'active'`)[0].n, 1);
});

test("CC2 the same worker starting the same task twice at once gets one reservation", { skip }, async () => {
  fixture();
  assert.ok((await launch(ADV1(), 5, rid(2))).ok);
  const cid = q(`select id from public.campaigns where advertiser_id = '${ADV1()}' and quantity_total = 5`)[0].id;
  const res = await Promise.all([1, 2, 3, 4].map(() => psql(`select public.reserve_task('${cid}')`, "authenticated", W(2))));
  assert.equal(res.filter((r) => r.ok).length, 1, JSON.stringify(res.map((r) => r.err)));
  assert.equal(q(`select count(*) as n from public.task_reservations where campaign_id = '${cid}' and worker_id = '${W(2)}'`)[0].n, 1);
});

test("CC3 launching the same request id 5 times at once charges once and creates one campaign (idempotent)", { skip }, async () => {
  fixture();
  const before = q(`select available_balance::text as b from public.wallets where user_id = '${ADV2()}'`)[0].b;
  const res = await Promise.all(Array.from({ length: 5 }, () => launch(ADV2(), 1000, rid(3))));
  assert.ok(res.filter((r) => r.ok).length >= 1, JSON.stringify(res));
  assert.equal(q(`select count(*) as n from public.campaigns where id = '${rid(3)}' or (advertiser_id = '${ADV2()}' and quantity_total = 1000)`)[0].n, 1);
  const after = q(`select available_balance::text as b from public.wallets where user_id = '${ADV2()}'`)[0].b;
  assert.equal((Number(before) - Number(after)).toFixed(8), "4.00000000", "1000 units x 4 per 1000 = 4.00, charged once");
});

test("CC4 approving one submission 4 times at once pays the worker reward exactly once", { skip }, async () => {
  fixture();
  assert.ok((await launch(ADV1(), 10, rid(4))).ok);
  const cid = q(`select id from public.campaigns where advertiser_id = '${ADV1()}' and quantity_total = 10`)[0].id;
  assert.ok((await psql(`select public.reserve_task('${cid}')`, "authenticated", W(3))).ok);
  const resv = q(`select id from public.task_reservations where campaign_id = '${cid}' and worker_id = '${W(3)}'`)[0].id;
  assert.ok((await psql(`select public.submit_task('${resv}', '${W(3)}/r/${RUN}.png', null)`, "authenticated", W(3))).ok);
  const sid = q(`select id from public.task_submissions where campaign_id = '${cid}'`)[0].id;
  const before = Number(q(`select available_balance::text as b from public.wallets where user_id = '${W(3)}'`)[0].b);
  const fn = q(`select status::text as s from public.task_submissions where id = '${sid}'`)[0].s === "in_queue" ? "admin_review_queue_submission" : "admin_review_submission";
  const res = await Promise.all(Array.from({ length: 4 }, () => psql(`select public.${fn}('${sid}', true, null)`, "authenticated", ADMIN())));
  assert.ok(res.filter((r) => r.ok).length >= 1, JSON.stringify(res));
  const after = Number(q(`select available_balance::text as b from public.wallets where user_id = '${W(3)}'`)[0].b);
  assert.equal(q(`select count(*) as n from public.wallet_transactions where user_id = '${W(3)}' and transaction_type = 'worker_reward_credit'`)[0].n, 1);
  assert.equal((after - before).toFixed(8), "0.00200000", "10-unit campaign: 2 per 1000 => 0.002 per task, credited once");
  assert.equal(q(`select status::text as s from public.task_submissions where id = '${sid}'`)[0].s, "paid");
});

test("CC5 approving one Pro request 4 times at once charges the advertiser once and creates one campaign", { skip }, async () => {
  fixture();
  const pid = rid(5);
  assert.ok((await psql(`select public.create_pro_campaign_request('instagram', 'Cc', 'Make 100 accounts', 'Screenshot each', 'https://t.example/pro', 100, '${pid}'::uuid)`, "authenticated", ADV1())).ok);
  const before = Number(q(`select available_balance::text as b from public.wallets where user_id = '${ADV1()}'`)[0].b);
  const res = await Promise.all(Array.from({ length: 4 }, () => psql(`select public.admin_review_pro_campaign_request('${pid}', true, null)`, "authenticated", ADMIN())));
  assert.ok(res.filter((r) => r.ok).length >= 1, JSON.stringify(res));
  const after = Number(q(`select available_balance::text as b from public.wallets where user_id = '${ADV1()}'`)[0].b);
  assert.equal((before - after).toFixed(2), "5.00", "$5 per 100 accounts, charged once");
  assert.equal(q(`select count(*) as n from public.campaigns where id = (select campaign_id from public.pro_campaign_requests where id = '${pid}')`)[0].n, 1);
  assert.equal(q(`select count(*) as n from public.pro_campaign_requests where campaign_id is not null and id = '${pid}'`)[0].n, 1);
});

test("CC6 six simultaneous verification attempts never exceed 3 and the account ends in manual review", { skip }, async () => {
  fixture();
  const acc = q(`select id from public.user_network_accounts where user_id = '${W(5)}' and network_id = '${NET}'`)[0].id;
  // a fresh pending account to attempt on
  ex(`insert into public.user_network_accounts (user_id, network_id, account_username, normalized_identifier, status, declared_profile_photo, declared_profile_public) select '${W(6)}', n.id, 'cc6x${RUN}', 'cc6x${RUN}', 'pending', true, true from public.networks n where n.slug <> 'cc-${RUN}' order by n.sort_order limit 1`);
  const a2 = q(`select id from public.user_network_accounts where user_id = '${W(6)}' and normalized_identifier = 'cc6x${RUN}'`)[0].id;
  void acc;
  const iss = sql(`select to_jsonb(t) from public.issue_verification_code('${a2}'::uuid, '${"c".repeat(64 - RUN.length)}${RUN}'::text, now() + interval '30 minutes') t`, { role: "service_role" }); assert.equal(iss.error, null, iss.error?.message);
  const reqId = q(`select id from public.network_account_verification_requests where user_network_account_id = '${a2}'`)[0].id;
  const res = await Promise.all(Array.from({ length: 6 }, (_, i) => psql(`insert into public.network_account_verification_attempts (request_id, screenshot_path, result, failure_reason) values ('${reqId}', '${W(6)}/r/a${i}-${RUN}.png', 'not_matched', 'code_not_found')`, "service_role", null)));
  const r = q(`select attempts_used, status::text as s from public.network_account_verification_requests where id = '${reqId}'`)[0];
  assert.ok(r.attempts_used <= 3, `attempts_used=${r.attempts_used}`);
  assert.equal(res.filter((x) => x.ok).length, 3, JSON.stringify(res.map((x) => x.err)));
  assert.equal(r.s, "manual_review");
});

test("CC cleanup: the throw-away admin of this test is removed again", { skip }, () => {
  fixture();
  ex(`delete from public.admin_user_roles where user_id = '${ADMIN()}'`);
  assert.equal(q(`select count(*) as n from public.admin_user_roles where user_id::text like 'c0c0c0c0-%'`)[0].n, 0);
});
