import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

test("pending submit actions announce progress through a persistent live region", () => {
  const ui = read("src/components/phase06/ui.tsx");
  assert.match(ui, /data-pending=\{pending \|\| undefined\}/);
  assert.match(ui, /role="status" aria-live="polite" aria-atomic="true">\{pending \? pendingLabel : ""\}/);
  assert.match(ui, /disabled=\{pending \|\| disabled\}/);
});

test("success and review states are polite status messages while errors remain assertive alerts", () => {
  const ui = read("src/components/phase06/ui.tsx");
  assert.match(ui, /role=\{good \|\| warn \? "status" : "alert"\}/);
  assert.match(ui, /aria-live=\{good \|\| warn \? "polite" : "assertive"\}/);
  assert.match(ui, /data-feedback-state=\{good \? "success" : warn \? "warning" : "error"\}/);
  assert.match(ui, /firstInvalid\.focus\(\)/);
  assert.match(ui, /scrollIntoView/);
});

test("shared empty state has consistent visual and screen-reader status semantics", () => {
  const ui = read("src/components/phase06/ui.tsx");
  assert.match(ui, /role="status" aria-live="polite" aria-atomic="true" data-feedback-state="empty"/);
  assert.match(ui, /border-dashed border-slate-300 bg-white p-8 text-center/);
});

test("dashboard and account error boundaries share a safe, labelled retry state", () => {
  const ui = read("src/components/phase06/ui.tsx");
  const dashboard = read("src/app/(dashboard)/error.tsx");
  const accounts = read("src/app/(dashboard)/worker/accounts/error.tsx");
  assert.match(ui, /section role="alert" aria-labelledby=\{titleId\} aria-atomic="true" data-feedback-state="error"/);
  assert.match(ui, /onClick=\{onRetry\}/);
  assert.match(ui, /min-h-11/);
  assert.match(dashboard, /import \{ ErrorState \} from "@\/components\/phase06\/ui"/);
  assert.match(dashboard, /reference=\{error\.digest\}/);
  assert.match(dashboard, /onRetry=\{reset\}/);
  assert.match(dashboard, /Back to account/);
  assert.match(accounts, /import \{ ErrorState \} from "@\/components\/phase06\/ui"/);
  assert.match(accounts, /title="Accounts could not be loaded"/);
  assert.match(accounts, /onRetry=\{reset\}/);
  assert.doesNotMatch(dashboard + accounts, /error\.message/);
});

test("dashboard loading routes use one accessible reduced-motion skeleton", () => {
  const parts = read("src/components/dashboard/parts.tsx");
  assert.match(parts, /section aria-label="Loading page" aria-busy="true"/);
  assert.match(parts, /role="status" aria-live="polite" aria-atomic="true">Loading page…/);
  assert.match(parts, /motion-safe:animate-pulse/);
  for (const path of [
    "src/app/(dashboard)/advertiser/loading.tsx",
    "src/app/(dashboard)/worker/loading.tsx",
    "src/app/(dashboard)/worker/accounts/loading.tsx",
  ]) {
    assert.match(read(path), /PageSkeleton/);
  }
});

test("confirmation controls remain explicit and unlink remains inside the accessible modal", () => {
  const announcement = read("src/components/notifications/NotificationForms.tsx");
  const admin = read("src/components/phase06/AdminActionForm.tsx");
  const unlink = read("src/components/networks/UnlinkDialog.tsx");
  assert.match(announcement, /function AnnouncementControl[\s\S]*type="checkbox"[\s\S]*disabled=\{!sure\}/);
  assert.match(admin, /name="confirm_action" value="confirmed" required/);
  assert.match(unlink, /<Modal titleId=\{titleId\} onClose=\{onClose\}/);
  assert.match(unlink, /name="confirm" value="yes"/);
  assert.match(unlink, /Unlink account/);
});
