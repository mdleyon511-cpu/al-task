import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadDashboardChromeData } from "../../src/lib/dashboard/core/data.ts";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const read = (path) => readFileSync(resolve(root, path), "utf8");

test("dashboard shell starts unread-count and profile reads concurrently", async () => {
  const started = [];
  const resultPromise = loadDashboardChromeData(
    async () => {
      started.push("unread");
      return 7;
    },
    async () => {
      started.push("profile");
      return { status: "ok", data: null };
    },
  );

  // Both independent readers must be invoked before this function yields.
  assert.deepEqual(started, ["unread", "profile"]);
  assert.deepEqual(await resultPromise, {
    unread: 7,
    profile: { status: "ok", data: null },
  });
});

test("a profile section error remains visible while the unread badge safely defaults to zero", async () => {
  const result = await loadDashboardChromeData(
    async () => 0,
    async () => ({ status: "error", message: "Your profile could not be loaded. Please try again." }),
  );
  assert.equal(result.unread, 0);
  assert.equal(result.profile.status, "error");
  assert.match(result.profile.message, /could not be loaded/);
});

test("RootLayout starts independent public-settings and cookie reads in parallel", () => {
  const layout = read("src/app/layout.tsx");
  assert.match(
    layout,
    /const \[settings, cookieStore\] = await Promise\.all\(\[\s*loadPublicWebsiteSettings\(\),\s*cookies\(\),?\s*\]\)/,
  );
  assert.match(layout, /loadDocumentPreferences\(settings\.website\)/);
});

test("authenticated dashboard shell uses the parallel loader and retains server-side access gating", () => {
  const shell = read("src/components/dashboard/ModeShell.tsx");
  assert.match(shell, /await requireMode\(mode, MODE_HOME\[mode\]\)/);
  assert.match(shell, /loadDashboardChromeData\(/);
  assert.match(shell, /unreadCount\(/);
  assert.match(shell, /loadProfile\(db, userId\)/);
});

test("Next.js Cache Components and Partial Prefetching remain enabled", () => {
  const config = read("next.config.ts");
  assert.match(config, /cacheComponents:\s*true/);
  assert.match(config, /partialPrefetching:\s*true/);
});

test("bundle analysis is available through the installed Next.js CLI without an extra runtime dependency", () => {
  const pkg = JSON.parse(read("package.json"));
  const lock = JSON.parse(read("package-lock.json"));
  assert.match(pkg.dependencies.next, /^\\d+\\.\\d+\\.\\d+$/);
  assert.equal(lock.packages["node_modules/next"]?.version, pkg.dependencies.next);
  assert.equal(pkg.scripts.analyze, "next analyze");
});

test("sensitive, personalized and operational API handlers keep explicit no-store responses", () => {
  const routes = [
    "src/app/api/admin/email/smtp-test/route.ts",
    "src/app/api/admin/integrations/health/route.ts",
    "src/app/api/admin/background-jobs/retry/route.ts",
    "src/app/api/captcha/route.ts",
    "src/app/api/cron/announcements/route.ts",
    "src/app/api/cron/background-jobs/route.ts",
    "src/app/api/cron/email-delivery/route.ts",
    "src/app/admin/evidence/route.ts",
    "src/app/support-download/route.ts",
  ];

  for (const path of routes) {
    const source = read(path);
    assert.match(source, /Cache-Control/);
    assert.match(source, /no-store/);
  }
});
