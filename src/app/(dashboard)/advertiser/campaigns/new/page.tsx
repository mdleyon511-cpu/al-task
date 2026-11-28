import { CampaignBuilder } from "@/components/phase06/CampaignBuilder";
import { modeCtx, money, walletOf } from "@/lib/phase06/pages";

export const metadata = { title: "New campaign — AL Task" };

export default async function NewCampaignPage() {
  const { db, userId } = await modeCtx("advertiser", "/advertiser/campaigns/new");
  const [nets, svcs, tpls, w] = await Promise.all([
    db.from("networks").select("id,slug,name,is_enabled").eq("is_enabled", true),
    db.from("services").select("id,network_id,service_name,service_slug,service_category,advertiser_price_per_1000,worker_reward_per_1000,platform_commission_per_1000,is_enabled").eq("is_enabled", true),
    db.from("service_instruction_templates").select("service_id,instructions").eq("is_active", true),
    walletOf(db, userId),
  ]);
  if (nets.error || svcs.error) return <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">The catalogue could not be loaded. Please try again.</p>;
  const templates: Record<string, string> = {};
  for (const t of (tpls.data ?? []) as Array<{ service_id: string; instructions: string }>) templates[t.service_id] = t.instructions;
  return (
    <div className="space-y-6">
      <header><h1 className="text-2xl font-bold tracking-tight">New campaign</h1><p className="mt-1 text-sm text-slate-600">Choose a network, then a service. The total is charged from your wallet when you launch.</p></header>
      <CampaignBuilder networks={nets.data ?? []} services={svcs.data ?? []} templates={templates} requestId={crypto.randomUUID()} balanceText={w ? money(w.available_balance) : null} />
    </div>
  );
}
