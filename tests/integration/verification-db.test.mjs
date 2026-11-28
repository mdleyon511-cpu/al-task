// Verification pipeline against a REAL Postgres (scratch DB built from the migrations). SKIPPED unless ALTASK_TEST_DB is set.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { available, sql, rows } from "./pg.mjs";
import { userClient, serviceClient } from "./pg.mjs";
import { startVerificationFlow, submitScreenshotFlow } from "../../src/lib/verification/core/pipeline.ts";
import { codeMatchesHash } from "../../src/lib/verification/core/code.ts";
import { png } from "../verification/helpers.mjs";

const run = available();
const RUN = (Math.random() * 2 ** 31) | 0; // unique image content per test run: evidence rows persist in the scratch DB
const opts = { skip: run ? false : "SKIPPED: ALTASK_TEST_DB is not set (needs a scratch Postgres built from supabase/migrations)" };

const limiter = { hit: () => ({ ok: true, retryAfterSec: 0 }) };
const mem = () => { const files = new Map(); return { files, upload: async (p, b) => (files.set(p, b), true), remove: async (p) => void files.delete(p) }; };
const noNet = { fetch: async () => { throw new Error("no network in this test"); }, env: {} };

const handleOf = (slug, a) => (slug === "bluesky" ? `t${a.slice(0, 8)}.bsky.social` : `tester-${a.slice(0, 6)}`);
function makeUser(slugs) {
  const id = randomUUID();
  const r = sql(`insert into auth.users (id, email) values ('${id}', '${id}@example.test')`);
  assert.equal(r.error, null, r.error?.message);
  const out = {};
  for (const slug of slugs) {
    const a = randomUUID();
    const q = sql(`insert into public.user_network_accounts (id, user_id, network_id, account_username, normalized_identifier, status, declared_profile_photo, declared_profile_public)
      select '${a}', '${id}', n.id, '${handleOf(slug, a)}', '${handleOf(slug, a)}', 'pending', true, true from public.networks n where n.slug = '${slug}'`);
    assert.equal(q.error, null, q.error?.message);
    out[slug] = { id: a, handle: handleOf(slug, a) };
  }
  return { id, accounts: out };
}
const deps = (u, over = {}) => ({ user: { id: u.id, emailConfirmed: true }, client: userClient(u.id), service: serviceClient(), storage: mem(), limiter, ip: null, ocr: null, adapterCtx: noNet, onError: (e) => console.error('flow error:', e?.message, JSON.stringify(e?.cause)), ...over });
const accState = (id) => rows(`select status from public.user_network_accounts where id='${id}'`).data[0].status;
const reqRow = (id) => rows(`select status, attempts_used, code_hash from public.network_account_verification_requests where user_network_account_id='${id}'`).data[0];

test("manual-review network (Instagram): code issued once, hash only; screenshot -> manual_review without consuming an attempt", opts, async () => {
  const u = makeUser(["instagram"]); const a = u.accounts.instagram;
  const d = deps(u);
  const s = await startVerificationFlow(d, { accountId: a.id });
  assert.equal(s.status, "code", JSON.stringify(s));
  assert.match(s.code, /^AL-/); assert.equal(s.attemptsRemaining, 3);
  const row = reqRow(a.id);
  assert.notEqual(row.code_hash, s.code); assert.match(row.code_hash, /^[0-9a-f]{64}$/);
  assert.ok(codeMatchesHash(`bio ${s.code}`, row.code_hash));
  const r = await submitScreenshotFlow(d, { accountId: a.id, file: { bytes: png(400, 300, { salt: RUN + 11 }) } });
  assert.equal(r.status, "manual_review", JSON.stringify(r));
  assert.equal(accState(a.id), "manual_review");
  assert.equal(reqRow(a.id).attempts_used, 0);
  const shots = rows(`select adapter, adapter_outcome, decision, ocr_status from public.network_account_screenshots where user_network_account_id='${a.id}'`).data;
  assert.deepEqual(shots, [{ adapter: "manual", adapter_outcome: "unsupported", decision: "manual_review", ocr_status: "unavailable" }]);
  assert.equal(d.storage.files.size, 1);
});

test("the same screenshot cannot back a second submission (other user, other account)", opts, async () => {
  const img = png(400, 300, { salt: RUN + 22 });
  const u1 = makeUser(["tiktok"]); const u2 = makeUser(["tiktok"]);
  const d1 = deps(u1), d2 = deps(u2);
  await startVerificationFlow(d1, { accountId: u1.accounts.tiktok.id });
  assert.equal((await submitScreenshotFlow(d1, { accountId: u1.accounts.tiktok.id, file: { bytes: img } })).status, "manual_review");
  await startVerificationFlow(d2, { accountId: u2.accounts.tiktok.id });
  const r = await submitScreenshotFlow(d2, { accountId: u2.accounts.tiktok.id, file: { bytes: img } });
  assert.equal(r.status, "error"); assert.match(r.message, /already submitted/);
  assert.equal(accState(u2.accounts.tiktok.id), "pending");
  assert.equal(d2.storage.files.size, 0, "nothing stored for the duplicate");
});

const bsky = (bio, posts = 5) => ({ fetch: async () => ({ status: 200, text: async () => JSON.stringify({ did: "did:plc:abcdefghijklmnopqrstuvwx", handle: "will-be-replaced", description: bio, avatar: "https://cdn/avatar.jpg", postsCount: posts }) }), env: {} });

test("Bluesky: wrong bio x3 -> database moves the account to manual review at attempt 3; a 4th attempt is refused", opts, async () => {
  const u = makeUser(["bluesky"]); const a = u.accounts.bluesky;
  const ctx = { fetch: async () => ({ status: 200, text: async () => JSON.stringify({ did: "did:plc:abcdefghijklmnopqrstuvwx", handle: a.handle, description: "no code here", avatar: "https://x/a.jpg", postsCount: 9 }) }), env: {} };
  const d = deps(u, { adapterCtx: ctx });
  assert.equal((await startVerificationFlow(d, { accountId: a.id })).status, "code");
  const r1 = await submitScreenshotFlow(d, { accountId: a.id, file: { bytes: png(300, 300, { salt: RUN + 31 }) } });
  assert.equal(r1.status, "retry", JSON.stringify(r1)); assert.equal(r1.attemptsRemaining, 2);
  const r2 = await submitScreenshotFlow(d, { accountId: a.id, file: { bytes: png(300, 300, { salt: RUN + 32 }) } });
  assert.equal(r2.status, "retry"); assert.equal(r2.attemptsRemaining, 1);
  const r3 = await submitScreenshotFlow(d, { accountId: a.id, file: { bytes: png(300, 300, { salt: RUN + 33 }) } });
  assert.equal(r3.status, "manual_review"); assert.equal(accState(a.id), "manual_review");
  assert.equal(reqRow(a.id).attempts_used, 3);
  const r4 = await submitScreenshotFlow(d, { accountId: a.id, file: { bytes: png(300, 300, { salt: RUN + 34 }) } });
  assert.equal(r4.status, "error");
  const renew = await startVerificationFlow(d, { accountId: a.id });
  assert.equal(renew.status, "error", "a code cannot be renewed once the account left pending");
});

test("Bluesky: code in the public bio -> verified automatically (evidence recorded by the server)", opts, async () => {
  const u = makeUser(["bluesky"]); const a = u.accounts.bluesky;
  const d0 = deps(u);
  const s = await startVerificationFlow(d0, { accountId: a.id });
  const ctx = { fetch: async () => ({ status: 200, text: async () => JSON.stringify({ did: "did:plc:abcdefghijklmnopqrstuvwx", handle: a.handle, description: `hello ${s.code}`, avatar: "https://x/a.jpg", postsCount: 9 }) }), env: {} };
  const r = await submitScreenshotFlow(deps(u, { adapterCtx: ctx }), { accountId: a.id, file: { bytes: png(300, 300, { salt: RUN + 41 }) } });
  assert.equal(r.status, "verified", JSON.stringify(r));
  assert.equal(accState(a.id), "verified");
  const ev = rows(`select source, meets_requirements from public.network_account_evidence where user_network_account_id='${a.id}'`).data;
  assert.deepEqual(ev, [{ source: "automatic", meets_requirements: true }]);
});

test("Bluesky: profile found with the code but NO photo -> counts as a failed attempt, never verified", opts, async () => {
  const u = makeUser(["bluesky"]); const a = u.accounts.bluesky;
  const s = await startVerificationFlow(deps(u), { accountId: a.id });
  const ctx = { fetch: async () => ({ status: 200, text: async () => JSON.stringify({ did: "did:plc:abcdefghijklmnopqrstuvwx", handle: a.handle, description: s.code, postsCount: 9 }) }), env: {} };
  const r = await submitScreenshotFlow(deps(u, { adapterCtx: ctx }), { accountId: a.id, file: { bytes: png(300, 300, { salt: RUN + 51 }) } });
  assert.equal(r.status, "retry", JSON.stringify(r));
  assert.equal(accState(a.id), "pending");
  assert.equal(reqRow(a.id).attempts_used, 1);
});

test("Bluesky: bio carries the code but the handle belongs to someone else -> not verified", opts, async () => {
  const u = makeUser(["bluesky"]); const a = u.accounts.bluesky;
  const s = await startVerificationFlow(deps(u), { accountId: a.id });
  const ctx = { fetch: async () => ({ status: 200, text: async () => JSON.stringify({ did: "did:plc:abcdefghijklmnopqrstuvwx", handle: "someone.else.example", description: s.code, avatar: "https://x/a.jpg", postsCount: 9 }) }), env: {} };
  const r = await submitScreenshotFlow(deps(u, { adapterCtx: ctx }), { accountId: a.id, file: { bytes: png(300, 300, { salt: RUN + 61 }) } });
  assert.equal(r.status, "retry");
  assert.equal(accState(a.id), "pending");
});

test("adapter outage: nothing recorded, no attempt consumed, image removed", opts, async () => {
  const u = makeUser(["bluesky"]); const a = u.accounts.bluesky;
  await startVerificationFlow(deps(u), { accountId: a.id });
  const d = deps(u, { adapterCtx: { fetch: async () => ({ status: 503, text: async () => "" }), env: {} } });
  const r = await submitScreenshotFlow(d, { accountId: a.id, file: { bytes: png(300, 300, { salt: RUN + 71 }) } });
  assert.equal(r.status, "error"); assert.match(r.message, /try again/);
  assert.equal(reqRow(a.id).attempts_used, 0);
  assert.equal(d.storage.files.size, 0);
  assert.equal(rows(`select 1 from public.network_account_screenshots where user_network_account_id='${a.id}'`).data.length, 0);
});

test("another user cannot start or submit for an account that is not theirs", opts, async () => {
  const owner = makeUser(["snapchat"]); const thief = makeUser([]);
  const d = deps(thief);
  assert.equal((await startVerificationFlow(d, { accountId: owner.accounts.snapchat.id })).status, "error");
  assert.equal((await submitScreenshotFlow(d, { accountId: owner.accounts.snapchat.id, file: { bytes: png(300, 300, { salt: RUN + 81 }) } })).status, "error");
  assert.equal(accState(owner.accounts.snapchat.id), "pending");
});
