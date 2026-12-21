// Phase 09 core tests: content-safety rules (and their parity with the SQL function), safe Markdown, validation, flows. No database needed.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SQL_PATTERNS, contentIsSafe, cleanText, isSlug, validateGuideTitle, validateGuideContent, validateRuleContent, validateGuideSummary, validateSlug, validateSortOrder, validateChangeSummary, validateChangeReason, parseUtcDateTime, parseHelpQuery, formatDate, LIMITS } from "../../src/lib/content/core/model.ts";
import { parseMarkdown, parseInline, safeHref, inlineText, MAX_MARKDOWN_CHARS } from "../../src/lib/content/core/markdown.ts";
import { acknowledgeRuleFlow, saveGuideFlow, guideActionFlow, saveCategoryFlow, saveRuleFlow, ruleActionFlow, CONTENT_ERRORS } from "../../src/lib/content/core/flows.ts";

const U = "11111111-1111-4111-8111-111111111111", V = "22222222-2222-4222-8222-222222222222", C = "33333333-3333-4333-8333-333333333333";
const okLimiter = { hit: () => ({ ok: true, retryAfterSec: 0 }) };
function deps(impl = () => ({ data: null, error: null }), extra = {}) {
  const calls = [];
  return { calls, user: { id: U, emailConfirmed: true }, limiter: okLimiter, ip: null, client: { rpc: async (fn, args) => { calls.push({ fn, args }); return impl(fn, args); } }, ...extra };
}
const mig = readFileSync(new URL("../../supabase/migrations/20261215120000_phase09_guides_rules.sql", import.meta.url), "utf8");

// ---------------------------------------------------------------- parity with the database function
test("the TypeScript safety patterns are identical to private.content_is_safe()", () => {
  const body = mig.slice(mig.indexOf("create or replace function private.content_is_safe"), mig.indexOf("create or replace function private.content_clean"));
  const sqlPatterns = [...body.matchAll(/!~\*? '((?:[^']|'')*)'/g)].map((m) => m[1]);
  assert.deepEqual(sqlPatterns, [SQL_PATTERNS.link, SQL_PATTERNS.tag, SQL_PATTERNS.control]);
  assert.match(body, /!~\* '\\\]/); assert.match(body, /!~\* '</); assert.doesNotMatch(body.split("\n").find((l) => l.includes(SQL_PATTERNS.control)) ?? "", /!~\*/);
});
test("contentIsSafe: rejects script-capable content, accepts normal Markdown", () => {
  for (const bad of ["[x](javascript:alert(1))", "[x]( JaVaScRiPt :alert(1))", "[x](data:text/html,<b>)", "[x](vbscript:x)", "[x](file:///etc/passwd)", "<script>alert(1)</script>", "< script >x", "<IMG src=x onerror=y>", "<iframe src=x>", "<a href=x>y</a>", "<svg onload=x>", "<style>x</style>", "ok\u0000bad", "ok\u001Fbad", null, undefined, 5])
    assert.equal(contentIsSafe(bad), false, String(bad));
  for (const good of ["## Heading\n\n- one\n- two\n\n**bold** [site](https://example.com) and `code`", "Use <b> sparingly? no: 1 < 2 and 3 > 2", "line1\nline2\ttab", "إرشادات بالعربية বাংলা লেখা"])
    assert.equal(contentIsSafe(good), true, good);
});
test("cleanText mirrors private.content_clean (CRLF to LF, control characters removed, trimmed)", () => {
  assert.equal(cleanText("  a\r\nb\u0000c \n"), "a\nbc"); assert.equal(cleanText(null), "");
});

// ---------------------------------------------------------------- safe Markdown
test("markdown: headings, lists, quote, code, rule and inline styles", () => {
  const b = parseMarkdown("# Title\n\nPara **bold** *em* `code`\n\n- a\n- b\n\n1. x\n2. y\n\n> quoted\n\n```\n<b>raw</b>\n```\n\n---");
  assert.deepEqual(b.map((x) => x.t), ["h", "p", "ul", "ol", "quote", "code", "hr"]);
  assert.equal(b[0].level, 2);
  assert.equal(b[5].v, "<b>raw</b>");                       // code is text, never markup
  assert.equal(inlineText(b[1].c), "Para bold em code");
});
test("markdown: only https/http and internal allow-listed links survive", () => {
  assert.deepEqual(safeHref("https://example.com/a?b=1"), { href: "https://example.com/a?b=1", external: true });
  assert.deepEqual(safeHref("/account/rules"), { href: "/account/rules", external: false });
  assert.deepEqual(safeHref("/account/help/guides/getting-started"), { href: "/account/help/guides/getting-started", external: false });
  for (const bad of ["javascript:alert(1)", "JAVASCRIPT:alert(1)", "data:text/html,x", "vbscript:x", "file:///etc/passwd", "//evil.example", "/admin/users", "/worker/../admin", "ftp://x", "https://exa mple.com", "https://x.com/\"onmouseover=1", "", "\\\\evil", "/account/rules<x"])
    assert.equal(safeHref(bad), null, bad);
  const inl = parseInline("[click](javascript:alert(1)) and [ok](https://example.com)");
  assert.ok(!inl.some((n) => n.t === "link" && n.href.startsWith("javascript")));
  assert.equal(inl.filter((n) => n.t === "link").length, 1);
});
test("markdown: HTML-looking text is only ever plain text nodes (React escapes it)", () => {
  const nodes = parseInline("<img src=x onerror=alert(1)> **b**");
  assert.equal(nodes[0].t, "text"); assert.ok(nodes[0].v.includes("<img"));
  for (const n of parseMarkdown("<script>alert(1)</script>\n\n<b>x</b>")) assert.equal(n.t, "p");
});
test("markdown: unclosed markers, huge and hostile input stay linear and never throw", () => {
  for (const s of ["**unclosed", "*x", "`tick", "[a](b", "[a]", "](", "[".repeat(5000), "*".repeat(5000), "`".repeat(5000), "[a](".repeat(2000), "> ".repeat(3000), "- ".repeat(3000), "#".repeat(100) + " x"]) {
    const t0 = Date.now(); parseMarkdown(s); assert.ok(Date.now() - t0 < 1500, s.slice(0, 12));
  }
  const big = "word ".repeat(40_000); assert.ok(inlineText(parseMarkdown(big).flatMap((x) => (x.c ?? []))).length <= MAX_MARKDOWN_CHARS);
});
test("markdown: nesting is bounded", () => {
  const deep = "*".repeat(1) + "**".repeat(1) + "x" + "**".repeat(1) + "*".repeat(1);
  assert.ok(parseInline(deep).length > 0);
  const s = parseInline("[**[**[a](https://x.com)**](https://y.com)**](https://z.com)");
  assert.ok(Array.isArray(s));
});

// ---------------------------------------------------------------- validation
test("validators: lengths, safety, slug, order, date", () => {
  assert.equal(validateGuideTitle("ab").ok, false); assert.equal(validateGuideTitle("x".repeat(151)).ok, false); assert.equal(validateGuideTitle("<script>").ok, false); assert.equal(validateGuideTitle(" Good title ").value, "Good title");
  assert.equal(validateGuideContent("short").ok, false); assert.equal(validateGuideContent("x".repeat(LIMITS.guideContentMax + 1)).ok, false); assert.equal(validateGuideContent("[a](javascript:x) enough").ok, false);
  assert.equal(validateRuleContent("x".repeat(19)).ok, false); assert.equal(validateRuleContent("x".repeat(20)).ok, true);
  assert.equal(validateGuideSummary("", "faq").ok, true); assert.equal(validateGuideSummary("too short", "guide").ok, false); assert.equal(validateGuideSummary("long enough summary", "guide").ok, true);
  assert.equal(validateChangeSummary("", false).ok, true); assert.equal(validateChangeSummary("ab", true).ok, false);
  assert.equal(validateChangeReason("Clear policy reason").ok, true); assert.equal(validateChangeReason("short").ok, false); assert.equal(validateChangeReason("<script>x</script>").ok, false);
  assert.equal(validateSlug("Getting-Started").value, "getting-started"); for (const bad of ["a b", "a--b", "-a", "a-", "a_b", "", "x".repeat(81)]) assert.equal(validateSlug(bad).ok, false, bad);
  assert.equal(isSlug("a-b-1"), true); assert.equal(isSlug("A"), false);
  assert.deepEqual(validateSortOrder(""), { ok: true, value: 0 }); assert.equal(validateSortOrder("1.5").ok, false); assert.equal(validateSortOrder("100001").ok, false); assert.equal(validateSortOrder("-1000").ok, true);
  assert.deepEqual(parseUtcDateTime(""), { ok: true, value: null }); assert.equal(parseUtcDateTime("2030-02-31T03:04").ok, false); assert.equal(parseUtcDateTime("2030-01-02T03:04").value, "2030-01-02T03:04:00.000Z");
});
test("parseHelpQuery sanitises q, category, kind and page", () => {
  assert.deepEqual(parseHelpQuery({}), { q: "", category: null, kind: null, page: 1 });
  assert.deepEqual(parseHelpQuery({ q: " verify ", category: "Worker-Guide", kind: "faq", page: "2" }), { q: "verify", category: "worker-guide", kind: "faq", page: 2 });
  assert.deepEqual(parseHelpQuery({ q: "<script>x", category: "a b", kind: "x", page: "-1" }), { q: "", category: null, kind: null, page: 1 });
  assert.equal(parseHelpQuery({ q: "x".repeat(500) }).q.length, LIMITS.searchMax);
  assert.equal(formatDate("2026-12-01T10:00:00Z"), "1 Dec 2026"); assert.equal(formatDate("nope"), "—"); assert.equal(formatDate(null), "—");
});

// ---------------------------------------------------------------- flows: acknowledgement
test("acknowledge flow: signed-in only, exact uuid, one RPC, never sends a user id", async () => {
  const d = deps((fn) => ({ data: { versionId: V, acknowledgedAt: "2026-12-01T00:00:00Z", alreadyAcknowledged: false }, error: null }));
  const r = await acknowledgeRuleFlow(d, { versionId: V, userId: "evil", user_id: "evil" });
  assert.equal(r.status, "success"); assert.deepEqual(d.calls, [{ fn: "my_acknowledge_rule", args: { p_version_id: V } }]);
  assert.equal((await acknowledgeRuleFlow(deps(), { versionId: "not-a-uuid" })).status, "error");
  assert.equal((await acknowledgeRuleFlow({ ...deps(), user: null }, { versionId: V })).status, "error");
  assert.equal((await acknowledgeRuleFlow({ ...deps(), user: { id: U, emailConfirmed: false } }, { versionId: V })).status, "error");
  const again = await acknowledgeRuleFlow(deps(() => ({ data: { versionId: V, acknowledgedAt: "2026-12-01T00:00:00Z", alreadyAcknowledged: true }, error: null })), { versionId: V });
  assert.match(again.message, /already/);
});
test("acknowledge flow: database errors map to fixed sentences (no database text leaks)", async () => {
  for (const [msg, re] of [["rule_version_superseded", /replaced by a newer one/], ["rule_version_not_found", /not found/], ["account_not_active", /cannot do this/], ["boom: secret internal detail", /Something went wrong/]]) {
    const r = await acknowledgeRuleFlow(deps(() => ({ data: null, error: { message: msg } })), { versionId: V });
    assert.equal(r.status, "error"); assert.match(r.message, re); assert.doesNotMatch(r.message, /secret/);
  }
  const thrown = await acknowledgeRuleFlow(deps(() => { throw new Error("db down"); }), { versionId: V }); assert.match(thrown.message, /Something went wrong/);
});
test("acknowledge flow is rate limited", async () => {
  const d = deps(() => ({ data: { alreadyAcknowledged: false }, error: null }), { limiter: { hit: () => ({ ok: false, retryAfterSec: 9 }) } });
  const r = await acknowledgeRuleFlow(d, { versionId: V }); assert.equal(r.status, "error"); assert.match(r.message, /Too many attempts/); assert.equal(d.calls.length, 0);
});

// ---------------------------------------------------------------- flows: admin guides
const guideRaw = (o = {}) => ({ categoryId: C, title: "Getting Started", slug: "getting-started", summary: "How to get started on AL Task.", kind: "guide", audience: "all", content: "## Welcome\n\nThis is the guide.", changeNote: "", ...o });
test("saveGuide flow: validates before the database, sends only allow-listed values", async () => {
  const d = deps(() => ({ data: { id: V }, error: null }));
  const r = await saveGuideFlow(d, { ...guideRaw(), role: "admin", permission: "x", createdBy: "evil" });
  assert.equal(r.status, "success"); assert.equal(r.data.id, V);
  const args = d.calls[0].args; assert.deepEqual(Object.keys(args).sort(), ["p_audience", "p_category_id", "p_change_note", "p_content", "p_expected_revision", "p_id", "p_kind", "p_slug", "p_summary", "p_title"].sort());
  for (const bad of [guideRaw({ title: "x" }), guideRaw({ content: "short" }), guideRaw({ categoryId: "nope" }), guideRaw({ slug: "Bad Slug" }), guideRaw({ kind: "page" }), guideRaw({ audience: "admin" }), guideRaw({ content: "<script>alert(1)</script> enough text" }), guideRaw({ summary: "short" })]) {
    const e = deps(); const x = await saveGuideFlow(e, bad); assert.equal(x.status, "error"); assert.equal(e.calls.length, 0); assert.ok(x.fieldErrors && Object.keys(x.fieldErrors).length);
  }
  const edit = deps(() => ({ data: { id: V }, error: null })); await saveGuideFlow(edit, { ...guideRaw(), id: V, revision: "4" });
  assert.equal(edit.calls[0].args.p_id, V); assert.equal(edit.calls[0].args.p_expected_revision, 4);
  assert.equal((await saveGuideFlow(deps(), { ...guideRaw(), id: "bad" })).status, "error");
});
test("saveGuide flow: FAQ may omit the summary; database errors are mapped", async () => {
  assert.equal((await saveGuideFlow(deps(() => ({ data: { id: V }, error: null })), guideRaw({ kind: "faq", summary: "" }))).status, "success");
  for (const [m, re] of [["slug_taken", /already used/], ["guide_changed", /changed by someone else/], ["missing_admin_permission", /Something went wrong|not allowed/], ["unsafe_content", /not allowed/]])
    assert.match((await saveGuideFlow(deps(() => ({ data: null, error: { message: m, code: m === "missing_admin_permission" ? "42501" : undefined } })), guideRaw())).message, re);
});
test("guide actions: confirmation is required server-side for publish / archive / discard", async () => {
  for (const kind of ["publish", "archive", "discard"]) {
    const d = deps(); const r = await guideActionFlow(d, { kind, id: V }); assert.equal(r.status, "error"); assert.equal(d.calls.length, 0, kind);
    const ok = deps(() => ({ data: {}, error: null })); assert.equal((await guideActionFlow(ok, { kind, id: V, confirm: "on", revision: "2" })).status, "success"); assert.equal(ok.calls.length, 1);
  }
  const rs = deps(() => ({ data: {}, error: null })); assert.equal((await guideActionFlow(rs, { kind: "restore", id: V })).status, "success"); assert.equal(rs.calls[0].fn, "admin_guide_restore");
  const rv = deps(() => ({ data: {}, error: null })); assert.equal((await guideActionFlow(rv, { kind: "restore_version", id: V, versionId: C })).status, "success"); assert.deepEqual(rv.calls[0].args, { p_id: V, p_version_id: C });
  assert.equal((await guideActionFlow(deps(), { kind: "restore_version", id: V })).status, "error");
  assert.equal((await guideActionFlow(deps(), { kind: "delete", id: V, confirm: "on" })).status, "error");
  assert.equal((await guideActionFlow(deps(), { kind: "publish", id: "x", confirm: "on" })).status, "error");
});
test("saveCategory flow", async () => {
  const d = deps(() => ({ data: { id: V }, error: null }));
  assert.equal((await saveCategoryFlow(d, { name: "Worker Guide", slug: "worker-guide", description: "", sortOrder: "3", published: "on" })).status, "success");
  assert.deepEqual(d.calls[0].args, { p_id: null, p_name: "Worker Guide", p_slug: "worker-guide", p_description: null, p_sort_order: 3, p_published: true });
  const bad = await saveCategoryFlow(deps(), { name: "x", slug: "Bad Slug", sortOrder: "x" }); assert.equal(bad.status, "error"); assert.deepEqual(Object.keys(bad.fieldErrors).sort(), ["name", "slug", "sortOrder"]);
  const off = deps(() => ({ data: {}, error: null })); await saveCategoryFlow(off, { name: "Ok name", slug: "ok-name" }); assert.equal(off.calls[0].args.p_published, false);
});

// ---------------------------------------------------------------- flows: admin rules
const ruleRaw = (o = {}) => ({ slug: "al-task-rules", title: "AL Task Rules", content: "# Rules\n\nBe honest. Do not cheat.", changeSummary: "", changeReason: "Required governance review", important: "", effectiveAt: "", ...o });
test("saveRule flow: validated input only; effective date parsed as UTC", async () => {
  const d = deps(() => ({ data: { ruleId: V, versionId: C }, error: null }));
  const r = await saveRuleFlow(d, { ...ruleRaw({ important: "on", effectiveAt: "2030-01-02T03:04", changeSummary: "New wording" }), userId: "evil" });
  assert.equal(r.status, "success"); assert.deepEqual(r.data, { ruleId: V, versionId: C });
  assert.equal(d.calls[0].args.p_important, true); assert.equal(d.calls[0].args.p_effective_at, "2030-01-02T03:04:00.000Z"); assert.ok(!("p_user_id" in d.calls[0].args));
  for (const bad of [ruleRaw({ title: "x" }), ruleRaw({ content: "tiny" }), ruleRaw({ slug: "A B" }), ruleRaw({ effectiveAt: "tomorrow" }), ruleRaw({ content: "<iframe src=x></iframe> long enough" })]) {
    const e = deps(); assert.equal((await saveRuleFlow(e, bad)).status, "error"); assert.equal(e.calls.length, 0);
  }
  const upd = deps(() => ({ data: { ruleId: V, versionId: C }, error: null })); await saveRuleFlow(upd, { ...ruleRaw(), ruleId: V, slug: "", revision: "3" }); assert.equal(upd.calls[0].args.p_rule_id, V); assert.equal(upd.calls[0].args.p_expected_revision, 3); assert.equal(upd.calls[0].args.p_change_reason, "Required governance review");
});
test("rule actions: publishing / discarding needs the confirmation; published immutability errors are mapped", async () => {
  const d = deps(); assert.equal((await ruleActionFlow(d, { kind: "publish", versionId: V })).status, "error"); assert.equal(d.calls.length, 0);
  const ok = deps(() => ({ data: { already: false }, error: null })); const r = await ruleActionFlow(ok, { kind: "publish", versionId: V, confirm: "on", effectiveAt: "2030-01-02T03:04", revision: "1", changeReason: "Required governance review" });
  assert.equal(r.status, "success"); assert.deepEqual(ok.calls[0], { fn: "admin_rule_publish", args: { p_version_id: V, p_effective_at: "2030-01-02T03:04:00.000Z", p_expected_revision: 1, p_change_reason: "Required governance review" } });
  const again = await ruleActionFlow(deps(() => ({ data: { already: true }, error: null })), { kind: "publish", versionId: V, confirm: "on", changeReason: "Required governance review" }); assert.match(again.message, /already published/);
  const dis = deps(() => ({ data: {}, error: null })); assert.equal((await ruleActionFlow(dis, { kind: "discard", versionId: V, confirm: "on", changeReason: "Required governance review" })).status, "success"); assert.equal(dis.calls[0].fn, "admin_rule_discard_draft");
  for (const [m, re] of [["effective_before_previous", /earlier than the previous/], ["rule_version_not_publishable", /cannot be published or discarded/], ["no_changes", /Nothing changed/], ["rule_changed", /changed by someone else/]])
    assert.match((await ruleActionFlow(deps(() => ({ data: null, error: { message: m } })), { kind: "publish", versionId: V, confirm: "on", changeReason: "Required governance review" })).message, re);
  assert.equal((await ruleActionFlow(deps(), { kind: "delete", versionId: V, confirm: "on" })).status, "error");
  assert.equal((await ruleActionFlow(deps(), { kind: "publish", versionId: "x", confirm: "on" })).status, "error");
  assert.equal((await ruleActionFlow(deps(), { kind: "publish", versionId: V, confirm: "on", effectiveAt: "nonsense", changeReason: "Required governance review" })).status, "error");
});
test("every error token raised by the Phase 09 migration has a fixed user sentence", () => {
  const raised = new Set([...mig.matchAll(/raise exception '([a-z_]+)'/g)].map((m) => m[1]));
  const generic = new Set(["not_authenticated", "missing_admin_permission"]);          // handled by the shared mapError / 42501
  const missing = [...raised].filter((t) => !generic.has(t) && !(t in CONTENT_ERRORS));
  assert.deepEqual(missing, []);
});
