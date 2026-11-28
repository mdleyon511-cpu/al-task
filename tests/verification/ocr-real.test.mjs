// Real OCR through the tesseract CLI on a screenshot rendered by Chromium. SKIPPED when tesseract or Playwright is missing.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { matchScreenshot } from "../../src/lib/verification/core/ocr.ts";
import { generateCode, hashCode, codeMatchesHash } from "../../src/lib/verification/core/code.ts";
import { validateImage } from "../../src/lib/verification/core/image.ts";

const hasTess = spawnSync("tesseract", ["--version"]).status === 0;
let pw = null;
for (const base of [process.cwd() + "/", "/opt/npm-tools/node_modules/"]) { try { pw = createRequire(base + "x.js")("playwright"); break; } catch { /* next */ } }
const opts = { skip: hasTess && pw ? false : "SKIPPED: tesseract CLI and/or Playwright not available" };

const cliEngine = { async recognize(bytes) {
  const d = mkdtempSync(join(tmpdir(), "ocr-")); writeFileSync(join(d, "i.png"), bytes);
  const t = spawnSync("tesseract", [join(d, "i.png"), join(d, "o"), "tsv"], { encoding: "utf8" });
  if (t.status !== 0) throw new Error("tesseract failed");
  const rows = readFileSync(join(d, "o.tsv"), "utf8").split("\n").slice(1).map((l) => l.split("\t")).filter((c) => c.length === 12 && c[11].trim());
  const conf = rows.length ? rows.reduce((s, c) => s + Number(c[10]), 0) / rows.length : 0;
  return { text: rows.map((c) => c[11]).join(" "), confidence: conf };
} };

async function shot(lines, w = 900, h = 400) {
  const b = await pw.chromium.launch(); const p = await b.newPage({ viewport: { width: w, height: h } });
  await p.setContent(`<body style="margin:0;background:#fff;font:34px Arial,sans-serif;padding:30px;color:#111">${lines.map((l) => `<p>${l}</p>`).join("")}</body>`);
  const buf = await p.screenshot({ type: "png" }); await b.close(); return new Uint8Array(buf);
}

test("real OCR: reads the code and username from a profile-like screenshot", opts, async () => {
  const code = generateCode(); const h = hashCode(code);
  const img = await shot(["samdev_42", "Builder of things", `Verify: ${code}`]);
  assert.ok(validateImage(img).ok);
  const m = await matchScreenshot(cliEngine, img, "image/png", (t) => codeMatchesHash(t, h), "samdev_42");
  assert.equal(m.status, "ok"); assert.equal(m.codeFound, true, JSON.stringify(m)); assert.equal(m.usernameFound, true);
});
test("real OCR: another user's code / missing username are NOT matched", opts, async () => {
  const mine = hashCode(generateCode());
  const img = await shot(["someone_else", `Verify: ${generateCode()}`]);
  const m = await matchScreenshot(cliEngine, img, "image/png", (t) => codeMatchesHash(t, mine), "samdev_42");
  assert.equal(m.codeFound, false); assert.equal(m.usernameFound, false);
});
test("real OCR: a blank/unreadable image is 'unclear', never a match", opts, async () => {
  const img = await shot(["&nbsp;"]);
  const m = await matchScreenshot(cliEngine, img, "image/png", () => true, "samdev_42");
  assert.equal(m.status, "unclear"); assert.equal(m.codeFound, false, "a blank image never matches, even with a permissive matcher");
});
