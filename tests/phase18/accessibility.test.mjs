import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

test("shared action feedback announces validation and moves focus to the first invalid field", () => {
  const ui = read("src/components/phase06/ui.tsx");
  assert.match(ui, /aria-live="polite" aria-atomic="true"/);
  assert.match(ui, /role=\{good \|\| warn \? "status" : "alert"\}/);
  assert.match(ui, /querySelector<HTMLElement>/);
  assert.match(ui, /firstInvalid\.focus\(\)/);
  assert.match(ui, /scrollIntoView/);
  assert.match(ui, /closest\("\[data-form-scope\]"\)/);
});

test("authentication errors keep hints and field errors associated and focus invalid controls", () => {
  const auth = read("src/components/auth/ui.tsx");
  assert.match(auth, /role=\{kind === "error" \? "alert" : "status"\}/);
  assert.match(auth, /firstInvalid\.focus\(\)/);
  assert.match(auth, /aria-live="polite" aria-atomic="true"/);
  assert.match(auth, /hint \? /);
  assert.match(auth, /error \? /);
});

test("Admin dynamic forms connect checkbox, select, textarea and text errors to their controls", () => {
  const admin = read("src/components/phase06/AdminActionForm.tsx");
  assert.match(admin, /id=\{id\} type="checkbox"[\s\S]*aria-invalid=\{!!fe\[f\.name\]\}/);
  assert.match(admin, /<select[\s\S]*aria-invalid=\{!!fe\[f\.name\]\}/);
  assert.match(admin, /<textarea[\s\S]*aria-invalid=\{!!fe\[f\.name\]\}/);
  assert.match(admin, /<input id=\{id\}[\s\S]*aria-invalid=\{!!fe\[f\.name\]\}/);
  assert.match(admin, /FieldError/);
});

test("Worker, Advertiser and Wallet forms expose invalid state and error descriptions", () => {
  const task = read("src/components/phase06/TaskPanels.tsx");
  const campaign = read("src/components/phase06/CampaignBuilder.tsx");
  const pro = read("src/components/phase06/AdvertiserForms.tsx");
  const wallet = read("src/components/phase06/WalletForms.tsx");
  assert.match(task, /aria-invalid=\{!!fe\.file\}/);
  assert.match(task, /aria-invalid=\{!!fe\.category\}/);
  assert.match(campaign, /aria-invalid=\{!!fe\.targetUrl\}/);
  assert.match(campaign, /aria-invalid=\{!!fe\.quantity\}/);
  assert.match(campaign, /aria-invalid=\{!!fe\.confirm\}/);
  assert.match(pro, /aria-invalid=\{!!fe\.description\}/);
  assert.match(wallet, /aria-invalid=\{!!fe\.txHash\}/);
  assert.match(wallet, /aria-invalid=\{!!fe\.amount\}/);
  assert.match(wallet, /aria-invalid=\{!!fe\.address\}/);
});

test("accessible modal has a name, modal semantics, a focus fallback and a keyboard trap", () => {
  const modal = read("src/components/networks/Modal.tsx");
  assert.match(modal, /role="dialog" aria-modal="true" aria-labelledby=\{titleId\} tabIndex=\{-1\}/);
  assert.match(modal, /first \?\? panel\.current/);
  assert.match(modal, /items\.length === 0/);
  assert.match(modal, /cycleFocus\(/);
  assert.match(modal, /e\.key === "Escape"/);
  assert.match(modal, /o\.focus\(\)/);
  assert.match(modal, /getClientRects\(\)\.length > 0/);
});

test("mobile dashboard navigation filters hidden controls and preserves focus and scroll behavior", () => {
  const mobile = read("src/components/dashboard/MobileNav.tsx");
  assert.match(mobile, /role="dialog" aria-modal="true"/);
  assert.match(mobile, /aria-label=\{translate\(locale, "menu"\)\}/);
  assert.match(mobile, /item\.getClientRects\(\)\.length > 0/);
  assert.match(mobile, /document\.body\.style\.overflow = "hidden"/);
  assert.match(mobile, /cycleFocus\(/);
  assert.match(mobile, /menuKeyHandler/);
  assert.match(mobile, /triggerRef\.current\?\.focus\(\)/);
});

test("global keyboard focus is visible and forced-colors users retain a system focus outline", () => {
  const css = read("src/app/globals.css");
  assert.match(css, /:focus-visible\s*\{\s*outline: 3px solid/);
  assert.match(css, /@media \(forced-colors: active\)/);
  assert.match(css, /outline: 2px solid Highlight/);
  assert.match(css, /prefers-reduced-motion: reduce/);
});

test("status and language controls remain labelled and keyboard reachable", () => {
  const locale = read("src/components/i18n/LanguageSwitcher.tsx");
  const support = read("src/components/support/SupportForms.tsx");
  assert.match(locale, /<label htmlFor=\{inputId\} className="sr-only"/);
  assert.match(locale, /role="status" aria-live="polite"/);
  assert.match(support, /aria-invalid=\{!!\(local \?\? error\)\}/);
});

test("Admin website settings fields and confirmation checkboxes announce errors", () => {
  const settings = read("src/components/phase06/WebsiteSettingsPanel.tsx");
  assert.ok(settings.includes('aria-invalid={!!errors.platform_name}'));
  assert.ok(settings.includes('aria-describedby={errors.public_announcement_title ? "website-public_announcement_title-error" : undefined}'));
  assert.ok(settings.includes('aria-invalid={!!errors.confirm_maintenance}'));
  assert.ok(settings.includes('FieldError id="website-confirm_maintenance-error"'));
  assert.ok(settings.includes('aria-invalid={!!errors.confirm_public_announcement}'));
});

test("campaign service choice reports an accessible group-level validation error", () => {
  const campaign = read("src/components/phase06/CampaignBuilder.tsx");
  assert.ok(campaign.includes('role="group"'));
  assert.ok(campaign.includes('aria-describedby={fe.service ? \`\${uid}-se\` : undefined}'));
  assert.ok(campaign.includes('data-focus-invalid={fe.service ? "true" : undefined}'));
  assert.ok(campaign.includes('<ul className="grid gap-2 sm:grid-cols-2">'));
});

test("wallet deposit amount outside the submit form is within the shared focus recovery scope", () => {
  const wallet = read("src/components/phase06/WalletForms.tsx");
  const ui = read("src/components/phase06/ui.tsx");
  assert.ok(wallet.includes('className="space-y-5" data-form-scope'));
  assert.ok(wallet.includes('aria-invalid={!!fe.amount}'));
  assert.ok(ui.includes('closest("[data-form-scope]")'));
});
