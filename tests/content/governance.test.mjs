import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateChangeReason, LIMITS } from "../../src/lib/content/core/model.ts";
import { saveRuleFlow, ruleActionFlow } from "../../src/lib/content/core/flows.ts";

const U = "11111111-1111-4111-8111-111111111111";
const okLimiter = { hit: () => ({ ok: true, retryAfterSec: 0 }) };
function deps(result = { data: { ruleId: U, versionId: U }, error: null }) {
  const calls = [];
  return { calls, user: { id: U, emailConfirmed: true }, limiter: okLimiter, ip: null,
    client: { rpc: async (fn, args) => { calls.push({ fn, args }); return result; } } };
}
const valid = { slug: "al-task-rules", title: "AL Task Rules", content: "Rules content long enough for validation.", changeSummary: "", changeReason: "Owner approved a policy clarification", important: "", effectiveAt: "" };

test("rule governance reason has strict length and content safety", () => {
  assert.equal(LIMITS.changeReasonMin, 8);
  for (const bad of ["", "short", "x".repeat(501), "<script>reason</script>", "[x](javascript:alert(1))"]) assert.equal(validateChangeReason(bad).ok, false);
  assert.equal(validateChangeReason("Policy alignment reviewed").ok, true);
});

test("draft save refuses missing audit reason before calling Supabase", async () => {
  const d = deps();
  const result = await saveRuleFlow(d, { ...valid, changeReason: "" });
  assert.equal(result.status, "error");
  assert.equal(d.calls.length, 0);
});

test("draft save sends validated reason to the database RPC", async () => {
  const d = deps();
  const result = await saveRuleFlow(d, valid);
  assert.equal(result.status, "success");
  assert.equal(d.calls[0].fn, "admin_rule_save");
  assert.equal(d.calls[0].args.p_change_reason, valid.changeReason);
});

test("publish and discard both require an audit reason and pass it to the RPC", async () => {
  const missing = deps();
  assert.equal((await ruleActionFlow(missing, { kind: "publish", versionId: U, confirm: "on" })).status, "error");
  assert.equal(missing.calls.length, 0);
  const publish = deps({ data: { already: false }, error: null });
  assert.equal((await ruleActionFlow(publish, { kind: "publish", versionId: U, confirm: "on", changeReason: valid.changeReason })).status, "success");
  assert.equal(publish.calls[0].args.p_change_reason, valid.changeReason);
  const discard = deps({ data: {}, error: null });
  assert.equal((await ruleActionFlow(discard, { kind: "discard", versionId: U, confirm: "on", changeReason: valid.changeReason })).status, "success");
  assert.equal(discard.calls[0].args.p_change_reason, valid.changeReason);
});

test("migration rechecks authorization, captures reason, and keeps audit RPC scoped", () => {
  const sql = readFileSync(new URL("../../supabase/migrations/20261221135437_phase14_2_rules_governance.sql", import.meta.url), "utf8");
  assert.match(sql, /private\.require_admin_permission\('rules\.audit'\)/);
  assert.match(sql, /current_setting\('app\.al_task_rule_change_reason', true\)/);
  assert.match(sql, /create trigger platform_rule_versions_audit[\s\S]*private\.audit_rule_change\(\)/);
  assert.match(sql, /revoke all on function public\.admin_rule_audit_history\(uuid,integer,integer\) from public, anon, authenticated, service_role/i);
  assert.match(sql, /grant execute on function public\.admin_rule_audit_history\(uuid,integer,integer\) to authenticated/i);
  assert.doesNotMatch(sql, /update public\.(wallets|campaigns|services)\b/i);
});
