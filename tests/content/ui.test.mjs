// Phase 09 UI tests: the real content components rendered to HTML with react-dom/server.
// Skipped (and says so) when typescript / react-dom cannot be resolved (set TEST_NODE_MODULES in a bare sandbox).
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire, register } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)); const root = resolve(here, "..", "..");
const fallback = process.env.TEST_NODE_MODULES;
const resolveFrom = (() => { for (const b of [join(root, "package.json"), fallback && join(fallback, "x.js")].filter(Boolean)) { try { const r = createRequire(b); r.resolve("typescript"); r.resolve("react-dom/server"); return b; } catch { /* next */ } } return null; })();
const skip = resolveFrom ? false : "typescript / react-dom not resolvable here";
let React, html, F, S;
if (!skip) {
  register("./loader.mjs", { parentURL: pathToFileURL(here + "/").href, data: { resolveFrom, src: join(root, "src"), stubs: join(root, "tests", "support", "stubs") } });
  React = (await import("react")).default ?? (await import("react"));
  const server = await import("react-dom/server"); html = (el) => (server.renderToStaticMarkup ?? server.default.renderToStaticMarkup)(el);
  F = await import(pathToFileURL(join(root, "src/components/content/ContentForms.tsx")).href);
  S = await import(pathToFileURL(join(root, "src/components/content/SafeMarkdown.tsx")).href);
}
const h = (...a) => React.createElement(...a);
const tagWith = (out, name) => (out.match(/<(?:input|textarea|select)\b[^>]*>/g) ?? []).find((x) => new RegExp(`\\bname="${name}"`).test(x)) ?? "";
const ID = "22222222-2222-4222-8222-222222222222";

test("SafeMarkdown: renders headings, lists, emphasis and safe links; escapes everything else", { skip }, () => {
  const out = html(h(S.SafeMarkdown, { source: "## Title\n\nHello **bold** [site](https://example.com) and [rules](/account/rules)\n\n- one\n- two" }));
  assert.match(out, /<h3[^>]*>Title<\/h3>/); assert.match(out, /<strong>bold<\/strong>/); assert.match(out, /<ul[^>]*><li[^>]*>one<\/li><li[^>]*>two<\/li><\/ul>/);
  assert.match(out, /<a href="https:\/\/example.com\/"[^>]*rel="noopener noreferrer nofollow"/); assert.match(out, /<a href="\/account\/rules"/);
});
test("SafeMarkdown: script, event handlers, javascript: and data: links never reach the output as markup", { skip }, () => {
  const out = html(h(S.SafeMarkdown, { source: "<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[x](javascript:alert(1)) [y](data:text/html,hi) [z](//evil.example) [w](/admin/users)\n\n```\n<b>code</b>\n```" }));
  assert.doesNotMatch(out, /<script|<img|<[^>]*onerror=|href="javascript|href="data:|href="\/\/evil|href="\/admin/i);
  assert.match(out, /&lt;script&gt;/); assert.match(out, /&lt;b&gt;code&lt;\/b&gt;/);
});
test("SafeMarkdown: empty and very large input render without throwing", { skip }, () => {
  assert.equal(html(h(S.SafeMarkdown, { source: "" })).includes("<div"), true);
  assert.ok(html(h(S.SafeMarkdown, { source: "word ".repeat(30000) })).length > 1000);
});
test("AcknowledgeForm: asks for the exact version, names it, and explains the scope", { skip }, () => {
  const out = html(h(F.AcknowledgeForm, { versionId: ID, acknowledgedAt: null, title: "AL Task Rules" }));
  assert.match(out, new RegExp(`name="versionId" value="${ID}"`)); assert.match(out, /I have read and acknowledge: AL Task Rules/); assert.match(out, /this exact version only/);
  assert.doesNotMatch(out, /user_?id|name="userId"/i);
});
test("AcknowledgeForm: an already acknowledged version shows a status and no submit button", { skip }, () => {
  const out = html(h(F.AcknowledgeForm, { versionId: ID, acknowledgedAt: "2026-12-01T10:00:00Z", title: "AL Task Rules" }));
  assert.match(out, /role="status"/); assert.match(out, /1 Dec 2026/); assert.doesNotMatch(out, /<button/); assert.doesNotMatch(out, /<form/);
});
const cats = [{ id: "33333333-3333-4333-8333-333333333333", name: "Worker Guide", published: true }, { id: "44444444-4444-4444-8444-444444444444", name: "Hidden", published: false }];
test("GuideForm (new): labelled fields, preview toggle, slug editable, HTML warning", { skip }, () => {
  const out = html(h(F.GuideForm, { categories: cats, canSave: true }));
  for (const label of ["Title \\*", "Slug \\(web address\\) \\*", "Category \\*", "Content \\*", "Change note"]) assert.match(out, new RegExp(`<label[^>]*>${label}`), label);
  assert.match(out, /aria-pressed="false"[^>]*>Preview/); assert.match(out, /Hidden \(unpublished\)/); assert.match(out, /HTML is not allowed/); assert.match(out, /Save draft/);
  assert.match(tagWith(out, "slug"), /\brequired/); assert.doesNotMatch(out, /name="(userId|role|createdBy|permission)"/);
});
test("GuideForm (published guide): slug is locked and the revision is carried for the conflict check", { skip }, () => {
  const out = html(h(F.GuideForm, { guide: { id: ID, slug: "worker-guide", revision: 7, neverPublished: false }, draft: { title: "T", content: "C", category_id: cats[0].id }, categories: cats, canSave: true }));
  assert.match(out, /name="revision" value="7"/); assert.match(out, /type="hidden" name="slug" value="worker-guide"/); assert.match(out, /locked because the guide was already published/);
});
test("GuideForm without permission offers no save button", { skip }, () => {
  const out = html(h(F.GuideForm, { categories: cats, canSave: false })); assert.doesNotMatch(out, /Save draft/); assert.match(out, /do not have permission/);
});
test("GuideControl: destructive actions render a required confirmation checkbox", { skip }, () => {
  const out = html(h(F.GuideControl, { id: ID, kind: "archive", label: "Archive guide", tone: "danger", confirm: "I confirm that users will no longer see this guide." }));
  assert.match(tagWith(out, "confirm"), /type="checkbox"/); assert.match(tagWith(out, "confirm"), /\brequired/); assert.match(out, /name="kind" value="archive"/); assert.match(out, /Archive guide/);
});
test("RuleControl: publishing needs confirmation and an effective date field; discard has none", { skip }, () => {
  const pub = html(h(F.RuleControl, { versionId: ID, kind: "publish", label: "Publish version", tone: "primary", confirm: "I confirm.", revision: 2, withDate: true }));
  assert.match(pub, /type="datetime-local"/); assert.match(tagWith(pub, "confirm"), /\brequired/); assert.match(pub, /name="revision" value="2"/);
  const dis = html(h(F.RuleControl, { versionId: ID, kind: "discard", label: "Discard draft", tone: "danger", confirm: "I confirm." }));
  assert.doesNotMatch(dis, /datetime-local/);
});
test("RuleForm: important-change checkbox, UTC date, change summary, preview", { skip }, () => {
  const out = html(h(F.RuleForm, {}));
  assert.match(out, /Important change: notify all users when published/); assert.match(out, /Effective from \(UTC, optional\)/); assert.match(out, /What changed/); assert.match(out, /aria-pressed="false"[^>]*>Preview/); assert.match(tagWith(out, "slug"), /\brequired/);
});
test("CategoryForm: name, slug, order and visibility", { skip }, () => {
  const out = html(h(F.CategoryForm, { c: { id: ID, name: "Wallet", slug: "wallet", description: "d", sort_order: 5, is_published: true } }));
  assert.match(out, /name="name"[^>]*value="Wallet"|value="Wallet"[^>]*name="name"/); assert.match(out, /name="published"[^>]*checked/); assert.match(out, /Save category/);
});
