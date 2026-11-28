import test from "node:test";
import assert from "node:assert/strict";
import { decideEvidence, SIGNED_URL_SECONDS, validEvidencePath } from "../../src/lib/admin/core/access.ts";

const ME = "11111111-1111-4111-8111-111111111111", OTHER = "22222222-2222-4222-8222-222222222222";
const P = (u, f = "a.png") => `${u}/${"33333333-3333-4333-8333-333333333333"}/${f}`;
const none = new Set(), rev = new Set(["verification.view"]), tasks = new Set(["task_reviews.view"]);

test("E1 signed links live 60 seconds (expiry itself is enforced by Supabase Storage: Not Run here)", () => assert.equal(SIGNED_URL_SECONDS, 60));
test("E2 anonymous-like input / missing parameters -> 400", () => {
  for (const [b, p] of [[null, null], ["network-evidence", null], [null, P(ME)], [1, 2], [["network-evidence"], P(ME)]]) assert.deepEqual(decideEvidence({ bucket: b, path: p, permissions: rev, sessionUserId: ME }), { ok: false, status: 400 });
});
test("E3 unknown buckets and prototype keys are refused", () => {
  for (const b of ["public", "avatars", "__proto__", "constructor", "toString", "NETWORK-EVIDENCE", ""]) assert.equal(decideEvidence({ bucket: b, path: P(ME), permissions: rev, sessionUserId: ME }).ok, false, b);
});
test("E4 wrong user: no permission and not the owner -> 404 (same as 'does not exist')", () => {
  assert.deepEqual(decideEvidence({ bucket: "network-evidence", path: P(OTHER), permissions: none, sessionUserId: ME }), { ok: false, status: 404 });
  assert.deepEqual(decideEvidence({ bucket: "task-proofs", path: P(OTHER), permissions: rev, sessionUserId: ME }), { ok: false, status: 404 }, "a verification reviewer cannot open task proofs");
});
test("E5 owner may open their own evidence; the first path segment decides (case-insensitive)", () => {
  assert.equal(decideEvidence({ bucket: "network-evidence", path: P(ME), permissions: none, sessionUserId: ME }).ok, true);
  assert.equal(decideEvidence({ bucket: "network-evidence", path: P(ME.toUpperCase()), permissions: none, sessionUserId: ME }).ok, true);
});
test("E6 an authorised reviewer may open another user's evidence of the bucket they are allowed", () => {
  const d = decideEvidence({ bucket: "network-evidence", path: P(OTHER), permissions: rev, sessionUserId: ME });
  assert.deepEqual([d.ok, d.table, d.column], [true, "network_account_screenshots", "storage_path"]);
  assert.equal(decideEvidence({ bucket: "task-proofs", path: P(OTHER), permissions: tasks, sessionUserId: ME }).ok, true);
});
test("E7 path traversal / absolute / control characters / foreign shapes are refused (400)", () => {
  for (const p of [`../${P(OTHER)}`, `${ME}/../${OTHER}/x.png`, `/${P(ME)}`, `${P(ME)}\u0000`, "x/y.png", "", "a".repeat(600), `${ME}/%2e%2e/x.png`.replace("%2e%2e", "..")])
    assert.equal(decideEvidence({ bucket: "network-evidence", path: p, permissions: rev, sessionUserId: ME }).ok, false, JSON.stringify(p));
  assert.equal(validEvidencePath(P(ME)), true);
});
test("E8 a prefix trick does not make someone the owner", () => {
  assert.equal(decideEvidence({ bucket: "network-evidence", path: `${ME}0/${P(OTHER)}`, permissions: none, sessionUserId: ME }).ok, false);
});
