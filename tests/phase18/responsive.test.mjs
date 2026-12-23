import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

test("shared responsive records retain a semantic desktop table and mobile card view", () => {
  const component = read("src/components/responsive/ResponsiveRecords.tsx");
  assert.match(component, /<table className="w-full min-w-\[44rem\]/);
  assert.match(component, /hidden min-w-0 lg:block/);
  assert.match(component, /grid min-w-0 gap-3 lg:hidden/);
  assert.match(component, /<dl/);
  assert.match(component, /scope="col"/);
  assert.match(component, /role="region"/);
  assert.match(component, /tabIndex=\{0\}/);
});

test("Admin records reuse the same row renderers and retain permission checks for row actions", () => {
  const admin = read("src/components/phase06/AdminView.tsx");
  assert.match(admin, /<ResponsiveRecords/);
  assert.match(admin, /toDto\(ref, permissions, row\)/);
  assert.match(admin, /actions\.filter\(\(\{ ref \}\) => !ref\.when/);
  assert.match(admin, /ADMIN_PAGE_SIZE/);
  assert.match(admin, /paramName\(multi, panel\.id, "page"\)/);
  assert.match(admin, /min-h-11 w-full/);
});

test("Advertiser campaigns and Worker submitted tasks use mobile record cards without changing their data sources", () => {
  const campaigns = read("src/app/(dashboard)/advertiser/campaigns/page.tsx");
  const tasks = read("src/app/(dashboard)/worker/my-tasks/page.tsx");
  assert.match(campaigns, /modeCtx\("advertiser", "\/advertiser\/campaigns"\)/);
  assert.match(campaigns, /ResponsiveRecords/);
  assert.match(campaigns, /campaignStatusLabel/);
  assert.match(campaigns, /budget_total/);
  assert.match(tasks, /get_my_worker_stats/);
  assert.match(tasks, /task_submissions/);
  assert.match(tasks, /ResponsiveRecords/);
  assert.match(tasks, /rejection_reason/);
});

test("mobile navigation locks background scrolling and preserves keyboard focus handling", () => {
  const mobile = read("src/components/dashboard/MobileNav.tsx");
  assert.match(mobile, /document\.body\.style\.overflow = "hidden"/);
  assert.match(mobile, /previousOverflow/);
  assert.match(mobile, /cycleFocus/);
  assert.match(mobile, /menuKeyHandler/);
  assert.match(mobile, /triggerRef\.current\?\.focus\(\)/);
  assert.match(mobile, /h-11 w-11/);
});

test("shared controls expose at least 44px touch targets and prevent narrow card overflow", () => {
  const ui = read("src/components/phase06/ui.tsx");
  const actions = read("src/components/phase06/AdminActionForm.tsx");
  const shell = read("src/components/dashboard/DashboardShell.tsx");
  assert.match(ui, /min-h-11 w-full min-w-0/);
  assert.match(ui, /min-h-11 items-center/);
  assert.match(actions, /min-h-11 cursor-pointer/);
  assert.match(shell, /w-full min-w-0 max-w-5xl/);
});

test("responsive phase keeps dashboard and Admin route components server-renderable", () => {
  const campaigns = read("src/app/(dashboard)/advertiser/campaigns/page.tsx");
  const tasks = read("src/app/(dashboard)/worker/my-tasks/page.tsx");
  const admin = read("src/components/phase06/AdminView.tsx");
  assert.doesNotMatch(campaigns.split("\n")[0], /use client/i);
  assert.doesNotMatch(tasks.split("\n")[0], /use client/i);
  assert.doesNotMatch(admin.split("\n")[0], /use client/i);
});
