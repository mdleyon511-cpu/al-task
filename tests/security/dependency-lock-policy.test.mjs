import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const lock = JSON.parse(
  await readFile(new URL("../../package-lock.json", import.meta.url), "utf8"),
);

function compareVersion(actual, minimum) {
  const parse = (value) => value.split(".").map((part) => Number.parseInt(part, 10));
  const a = parse(actual);
  const b = parse(minimum);
  for (let index = 0; index < 3; index += 1) {
    const left = a[index] ?? 0;
    const right = b[index] ?? 0;
    if (left !== right) return left - right;
  }
  return 0;
}

function lockedPackages(packageName) {
  const suffix = `/node_modules/${packageName}`;
  return Object.entries(lock.packages).filter(
    ([path]) => path === `node_modules/${packageName}` || path.endsWith(suffix),
  );
}

test("all locked js-yaml versions include the December 2026 resource-exhaustion fix", () => {
  const entries = lockedPackages("js-yaml");
  assert.ok(entries.length > 0, "js-yaml must remain represented in the lockfile");
  for (const [path, info] of entries) {
    const minimum = info.version.startsWith("3.") ? "3.15.3" : "4.3.3";
    assert.ok(
      compareVersion(info.version, minimum) >= 0,
      `${path} is ${info.version}; expected at least ${minimum}`,
    );
  }
});

test("all locked minimatch v11 instances include both December 2026 security fixes and its matcher dependency range", () => {
  const entries = lockedPackages("minimatch").filter(([, info]) => info.version.startsWith("11."));
  assert.ok(entries.length > 0, "the ESLint toolchain's minimatch v11 dependency must be locked");
  for (const [path, info] of entries) {
    assert.ok(
      compareVersion(info.version, "11.0.25") >= 0,
      `${path} is ${info.version}; expected at least 11.0.25`,
    );
  }
});

test("@isaacs/nonrecursive-glob-match is locked to the patched DFA-cache implementation", () => {
  const entries = lockedPackages("@isaacs/nonrecursive-glob-match");
  assert.ok(entries.length > 0, "the minimatch DFA implementation must be present in the lockfile");
  for (const [path, info] of entries) {
    assert.ok(
      compareVersion(info.version, "1.1.14") >= 0,
      `${path} is ${info.version}; expected at least 1.1.14`,
    );
  }
});

test("root dependency overrides pin the patched versions without upgrading unrelated application frameworks", async () => {
  const pkg = JSON.parse(
    await readFile(new URL("../../package.json", import.meta.url), "utf8"),
  );
  assert.equal(pkg.overrides["js-yaml"], "4.3.3");
  assert.equal(pkg.overrides["@isaacs/nonrecursive-glob-match"], "1.1.14");
  assert.equal(
    pkg.overrides["@typescript-eslint/typescript-estree"].minimatch,
    "11.0.25",
  );
  assert.equal(pkg.dependencies.next, "16.4.5");
  assert.equal(pkg.dependencies.react, "19.3.0");
  assert.equal(pkg.dependencies["react-dom"], "19.3.0");
});
