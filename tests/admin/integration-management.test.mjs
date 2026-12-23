import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SECTIONS, sectionBySlug } from "../../src/lib/admin/core/sections.ts";
import { decideAdminAccess } from "../../src/lib/admin/core/access.ts";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const read = (path) => readFileSync(resolve(root, path), "utf8");

test("integration health section reuses the existing Super Admin-only permission", () => {
  const section = sectionBySlug("integrations");
  assert.ok(section);
  assert.deepEqual(section.viewAny, ["email.smtp_manage"]);
  assert.equal(SECTIONS.some((item) => item.slug === "integrations"), true);
  assert.equal(decideAdminAccess(new Set(["email.smtp_manage"]), section).kind, "allow");
  assert.equal(decideAdminAccess(new Set(["settings.manage"]), section).kind, "redirect");
});

test("integration page is server-gated and does not render credentials into the browser", () => {
  const page = read("src/components/phase06/SectionView.tsx");
  const panel = read("src/components/phase15/IntegrationManagementPanel.tsx");
  assert.match(page, /requireAdmin\(slug/);
  assert.match(page, /sec\.id === "integrations"/);
  assert.match(panel, /\/api\/admin\/integrations\/health/);
  assert.doesNotMatch(panel, /SUPABASE_SERVICE_ROLE_KEY|SMTP_PASSWORD|SMTP_USER|GITHUB_TOKEN|YOUTUBE_API_KEY/);
  assert.match(panel, /Only known, fixed endpoints/);
  assert.match(panel, /network password, OTP, cookie or session token is never collected/i);
});

test("health endpoint requires same origin, verified user and database-loaded permission before checks", () => {
  const route = read("src/app/api/admin/integrations/health/route.ts");
  assert.match(route, /request\.headers\.get\("origin"\)/);
  assert.match(route, /x-al-task-action/);
  assert.match(route, /new URL\(origin\)\.origin !== new URL\(request\.url\)\.origin/);
  assert.match(route, /supabase\.auth\.getUser\(\)/);
  assert.match(route, /user\.email_confirmed_at/);
  assert.match(route, /loadAdminPermissions\(supabase, user\.id\)/);
  assert.match(route, /permissions\.has\("email\.smtp_manage"\)/);
  assert.match(route, /limiter\.hit\("integration-health:" \+ user\.id, 3, 5 \* 60_000\)/);
  assert.doesNotMatch(route, /request\.json|request\.text/);
});

test("live health checks cover Auth, session-scoped database, private Storage, SMTP and CoinGecko", () => {
  const health = read("src/lib/integrations/health.ts");
  assert.match(health, /supabase\.auth\.getUser\(\)/);
  assert.match(health, /from\("profiles"\)\.select\("id"\)\.eq\("id", userId\)/);
  assert.match(health, /storage\.from\("profile-avatars"\)\.list\(userId, \{ limit: 1 \}\)/);
  assert.match(health, /verifySmtpConnection/);
  assert.match(health, /fetchTrxUsdPrice/);
  assert.ok(health.includes("https://api.github.com/rate_limit"));
  assert.ok(health.includes("https://www.googleapis.com/youtube/v3/channels"));
  assert.ok(health.includes("https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile"));
  assert.match(health, /getIntegrationConfiguration/);
  assert.match(health, /YouTube Data API v3/);
  assert.match(health, /GitHub REST API/);
  assert.match(health, /Bluesky AT Protocol AppView/);
  assert.match(health, /Promise\.all\(checks\)/);
  assert.doesNotMatch(health, /console\.(log|error)\([^)]*error\.message/);
});

test("SMTP verification is a non-sending check and uses the same strict TLS transport as delivery", () => {
  const smtp = read("src/lib/email/smtp.ts");
  assert.match(smtp, /export async function verifySmtpConnection/);
  assert.match(smtp, /await transporter\.verify\(\)/);
  assert.match(smtp, /function createSmtpTransport/);
  assert.match(smtp, /minVersion: "TLSv1\.2"/);
  assert.match(smtp, /rejectUnauthorized: true/);
  assert.match(smtp, /transporter\.close\(\)/);
  assert.doesNotMatch(smtp, /console\.(log|error|warn)/);
});

test("the existing TRX quote flow uses the fixed approved adapter", () => {
  const server = read("src/lib/phase06/server.ts");
  const adapter = read("src/lib/integrations/core/trx-price.ts");
  assert.match(server, /fetchTrxUsdPrice/);
  assert.match(adapter, /https:\/\/api\.coingecko\.com\/api\/v3\/simple\/price/);
  assert.match(adapter, /redirect: "error"/);
  assert.match(adapter, /maxAttempts/);
  assert.match(adapter, /timeoutMs/);
  assert.doesNotMatch(server, /fetch\("https:\/\/api\.coingecko\.com/);
});

test("rotation runbook and provider restrictions are documented", () => {
  const docs = read("docs/phase-15.4-integration-management.md");
  assert.match(docs, /Credential rotation runbook/);
  assert.match(docs, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(docs, /SMTP_PASSWORD/);
  assert.match(docs, /No social-network password/i);
  assert.match(docs, /no database migration is required/i);
});
