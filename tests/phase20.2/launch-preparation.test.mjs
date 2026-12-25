import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  buildPublicSitemap,
  buildRobotsManifest,
  getCanonicalSiteOrigin,
} from "../../src/lib/seo/core.ts";

const read = (path) => readFile(new URL("../../" + path, import.meta.url), "utf8");

test("production canonical origin requires configured HTTPS and never trusts a request host", () => {
  assert.equal(getCanonicalSiteOrigin("https://al-task.vercel.app", "production"), "https://al-task.vercel.app");
  assert.equal(getCanonicalSiteOrigin("http://al-task.vercel.app", "production"), null);
  assert.equal(getCanonicalSiteOrigin("", "production"), null);
  assert.equal(getCanonicalSiteOrigin(null, "production"), null);
});

test("development canonical origin falls back only to the localhost default", () => {
  assert.equal(getCanonicalSiteOrigin("http://localhost:3000", "development"), "http://localhost:3000");
  assert.equal(getCanonicalSiteOrigin(null, "development"), "http://localhost:3000");
});

test("sitemap includes only the public homepage and support route", () => {
  assert.deepEqual(buildPublicSitemap("https://al-task.vercel.app"), [
    { url: "https://al-task.vercel.app/", changeFrequency: "monthly", priority: 1 },
    { url: "https://al-task.vercel.app/support", changeFrequency: "monthly", priority: 0.5 },
  ]);
  assert.deepEqual(buildPublicSitemap(null), []);
  assert.deepEqual(buildPublicSitemap("https://al-task.vercel.app/private"), []);
  assert.deepEqual(buildPublicSitemap("javascript:alert(1)"), []);
});

test("robots allows public pages, blocks private and account workflows, and links sitemap only with a configured canonical origin", () => {
  const configured = buildRobotsManifest("https://al-task.vercel.app");
  assert.deepEqual(configured.rules, [{
    userAgent: "*",
    allow: "/",
    disallow: [
      "/account", "/admin", "/advertiser", "/api", "/maintenance", "/profile",
      "/support-download", "/worker", "/login", "/signup", "/confirm-signup",
      "/forgot-password", "/reset-password", "/recover-password", "/resend-confirmation",
    ],
  }]);
  assert.equal(configured.sitemap, "https://al-task.vercel.app/sitemap.xml");
  assert.equal(buildRobotsManifest(null).sitemap, undefined);
});

test("Next.js metadata routes are wired to the canonical-origin helper", async () => {
  const sitemap = await read("src/app/sitemap.ts");
  const robots = await read("src/app/robots.ts");
  const layout = await read("src/app/layout.tsx");
  assert.match(sitemap, /buildPublicSitemap\(getCanonicalSiteOrigin\(\)\)/);
  assert.match(robots, /buildRobotsManifest\(getCanonicalSiteOrigin\(\)\)/);
  assert.match(layout, /metadataBase: canonicalSiteOrigin \? new URL\(canonicalSiteOrigin\) : undefined/);
  assert.match(layout, /alternates: \{ canonical: "\/" \}/);
});

test("public support page only displays configured contact methods and reports missing details honestly", async () => {
  const page = await read("src/app/support/page.tsx");
  const footer = await read("src/components/site/PublicSiteChrome.tsx");
  assert.match(page, /loadPublicWebsiteSettings\(\)/);
  assert.match(page, /support\.email/);
  assert.match(page, /support\.website/);
  assert.match(page, /supportPendingNotice/);
  assert.match(footer, /href="\/support"/);
});

test("request error monitoring lazily loads Node-only persistence only in the Node runtime", async () => {
  const source = await read("src/instrumentation.ts");
  assert.doesNotMatch(source, /import\s*\{\s*recordRequestError\s*\}\s*from/);
  assert.match(source, /process\.env\.NEXT_RUNTIME !== "nodejs"/);
  assert.match(source, /await import\("\.\/lib\/observability\/server"\)/);
  assert.match(source, /await recordRequestError\(error, request, context\)/);
});

test("legal publication stays blocked until Terms and Privacy content has owner approval", async () => {
  const docs = await read("docs/phase-20.2-production-launch-preparation.md");
  const signup = await read("src/app/(auth)/signup/page.tsx");
  assert.match(docs, /Terms of Service/);
  assert.match(docs, /Privacy Policy/);
  assert.match(docs, /must not be published until/);
  assert.match(signup, /No terms\/privacy checkbox: no approved legal text exists/);
});
