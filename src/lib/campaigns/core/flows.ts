// Advertiser flows: launch, cancel, Pro request. Pure module, injected deps.
// Atomicity (wallet charge + campaign row + snapshots) is done by the database function launch_campaign; this layer never touches balances.
import { fail, gate, isUuid, mapError, ok, firstRow, GENERIC, type ActionState, type BaseDeps } from "../../common/core/flow.ts";
import { computeProCost, ERROR_TEXT } from "../../pricing/core/pricing.ts";
import { formatUsd } from "../../dashboard/core/money.ts";
import { isProCategory, parseQuantity, quoteFor, validateTargetUrl, type ServiceRow } from "./model.ts";

export interface ReadClient {
  from(table: string): { select(cols: string): { eq(col: string, v: string): { maybeSingle(): PromiseLike<{ data: unknown; error: { message?: string; code?: string } | null }> } } };
}
export type CampaignDeps = BaseDeps & { read: ReadClient };

export const CAMPAIGN_ERRORS: Readonly<Record<string, string>> = {
  invalid_quantity: "Enter a quantity between 1 and 10,000.",
  service_unavailable: "This service is not available right now.",
  instruction_template_missing: "This service is not ready for campaigns yet. Please choose another service.",
  request_id_conflict: "This request was already used. Please reload the page and try again.",
  campaign_not_found: "This campaign was not found.",
  invalid_pro_category: "Choose one of the Pro campaign categories.",
  network_unavailable: "This network is not available right now.",
};
const LIMIT = { max: 20, windowMs: 10 * 60_000 };

export type LaunchRaw = { serviceId?: unknown; targetUrl?: unknown; quantity?: unknown; requestId?: unknown; confirm?: unknown; country?: unknown; city?: unknown };

export async function launchCampaignFlow(d: CampaignDeps, raw: LaunchRaw): Promise<ActionState<{ campaignId: string; total: string }>> {
  const b = await gate(d, "campaign-launch", LIMIT); if (b) return b;
  if (!isUuid(raw.serviceId)) return fail("Choose a service.", { service: "Choose a service." });
  if (!isUuid(raw.requestId)) return fail("Please reload the page and try again.");
  const qty = parseQuantity(raw.quantity);
  if (qty === null) return fail(ERROR_TEXT.too_many, { quantity: "Enter a whole number from 1 to 10,000." });
  if (!(raw.confirm === true || raw.confirm === "on" || raw.confirm === "true")) return fail("Please confirm that the cost is charged now and cannot be refunded.", { confirm: "Required." });
  try {
    // The service row is read with the USER's session (RLS lists only enabled services); the DB re-reads it inside the transaction.
    const s = await d.read.from("services").select("id,network_id,service_name,service_slug,service_category,advertiser_price_per_1000,worker_reward_per_1000,platform_commission_per_1000,is_enabled").eq("id", raw.serviceId).maybeSingle();
    const svc = s.data as ServiceRow | null;
    if (s.error || !svc || !svc.is_enabled) return fail(CAMPAIGN_ERRORS.service_unavailable);
    const n = await d.read.from("networks").select("slug").eq("id", svc.network_id).maybeSingle();
    const slug = (n.data as { slug?: string } | null)?.slug;
    if (n.error || !slug) return fail(GENERIC);
    const url = validateTargetUrl(raw.targetUrl, slug);
    if (!url.ok) return fail(url.error, { targetUrl: url.error });
    const q = quoteFor(svc, qty);
    if (!q.ok) return fail(q.message);
    const country = typeof raw.country === "string" && /^[A-Za-z]{2}$/.test(raw.country.trim()) ? raw.country.trim().toUpperCase() : null;
    const r = await d.client.rpc("launch_campaign", { p_service_id: svc.id, p_target_url: url.url, p_quantity: qty, p_country_code: country, p_city: null, p_gender: null, p_request_id: raw.requestId });
    if (r.error) return fail(mapError(r.error, CAMPAIGN_ERRORS));
    return ok(`Campaign launched. ${formatUsd(q.value.breakdown.total)} was charged from your wallet.`, { campaignId: String(r.data), total: formatUsd(q.value.breakdown.total) });
  } catch (e) { d.onError?.(e); return fail(GENERIC); }
}

export async function cancelCampaignFlow(d: CampaignDeps, raw: { campaignId?: unknown; confirm?: unknown }): Promise<ActionState> {
  const b = await gate(d, "campaign-cancel", LIMIT); if (b) return b;
  if (!isUuid(raw.campaignId)) return fail("This campaign was not found.");
  if (!(raw.confirm === true || raw.confirm === "on" || raw.confirm === "true")) return fail("Please confirm that cancelling is final and not refunded.", { confirm: "Required." });
  try {
    const r = await d.client.rpc("cancel_campaign", { p_campaign_id: raw.campaignId });
    if (r.error) return fail(mapError(r.error, CAMPAIGN_ERRORS));
    return ok("Campaign cancelled. No refund is issued for a cancelled campaign.");
  } catch (e) { d.onError?.(e); return fail(GENERIC); }
}

export type ProRaw = { category?: unknown; title?: unknown; description?: unknown; proofRequirements?: unknown; targetUrl?: unknown; quantity?: unknown; requestId?: unknown };
const clean = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim().slice(0, max + 1) : "");

export async function createProRequestFlow(d: CampaignDeps, raw: ProRaw): Promise<ActionState<{ requestId: string }>> {
  const b = await gate(d, "pro-request", { max: 10, windowMs: 10 * 60_000 }); if (b) return b;
  if (!isProCategory(raw.category)) return fail("Choose a category.", { category: "Choose a category." });
  if (!isUuid(raw.requestId)) return fail("Please reload the page and try again.");
  const title = clean(raw.title, 120), description = clean(raw.description, 2000), proof = clean(raw.proofRequirements, 1000);
  const errors: Record<string, string> = {};
  if (title.length < 3 || title.length > 120) errors.title = "Enter a title (3 to 120 characters).";
  if (description.length < 10 || description.length > 2000) errors.description = "Describe the task (10 to 2000 characters).";
  if (proof.length < 5 || proof.length > 1000) errors.proofRequirements = "Say what proof a worker must send (5 to 1000 characters).";
  const qty = typeof raw.quantity === "string" && /^[0-9]{1,6}$/.test(raw.quantity.trim()) ? Number(raw.quantity.trim()) : typeof raw.quantity === "number" ? raw.quantity : NaN;
  const cost = computeProCost(qty);
  if (!cost.ok) errors.quantity = ERROR_TEXT[cost.error];
  const url = typeof raw.targetUrl === "string" ? raw.targetUrl.trim() : "";
  let target: string | null = null;
  if (url) {
    try { const u = new URL(url); if (u.protocol !== "https:" || u.username || u.password || /\s/.test(url) || url.length > 2048) throw new Error(); target = url; } catch { errors.targetUrl = "Enter a valid https:// link, or leave it empty."; }
  } else if (raw.category !== "android_app_download") errors.targetUrl = "Enter the link for this request.";
  else errors.targetUrl = "Enter the app's Google Play link.";
  if (Object.keys(errors).length || !cost.ok) return fail("Please correct the highlighted fields.", errors);
  try {
    const r = await d.client.rpc("create_pro_campaign_request", {
      p_category: raw.category, p_title: title, p_description: description, p_proof_requirements: proof, p_target_url: target, p_quantity: qty, p_request_id: raw.requestId,
    });
    if (r.error) return fail(mapError(r.error, CAMPAIGN_ERRORS));
    return ok(`Request sent for review. ${formatUsd(cost.value.total)} is charged only if an Admin approves it.`, { requestId: String(firstRow(r.data) ?? raw.requestId) });
  } catch (e) { d.onError?.(e); return fail(GENERIC); }
}
