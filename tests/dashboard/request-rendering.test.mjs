import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));

test("Worker dashboard enters request-time rendering before reading the authenticated session", () => {
  const source = readFileSync(resolve(root, "src/app/(dashboard)/worker/page.tsx"), "utf8");
  assert.match(source, /import\s*\{\s*connection\s*\}\s*from\s*["']next\/server["']/);
  const connectionAt = source.indexOf("await connection()");
  const sessionAt = source.indexOf('requireMode("worker", "/worker")');
  assert.ok(connectionAt >= 0, "request-time connection guard is present");
  assert.ok(sessionAt > connectionAt, "connection guard runs before the authenticated session read");
});
