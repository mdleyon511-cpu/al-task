import { Suspense } from "react";
import { AccountNotice, ActionLink, PageSkeleton, SoonBadge, WalletCard } from "@/components/dashboard/parts";
import { requireMode } from "@/lib/dashboard/access";
import { loadAdvertiserOverview } from "@/lib/dashboard/core/data";
import { welcomeName } from "@/lib/dashboard/core/format";

export const metadata = { title: "Advertiser dashboard — AL Task" };

export default function AdvertiserDashboardPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <AdvertiserOverview />
    </Suspense>
  );
}

// Phase 04 = shell only: no campaign creation/editing, payment or task launching.
async function AdvertiserOverview() {
  const { db, userId } = await requireMode("advertiser", "/advertiser");
  const d = await loadAdvertiserOverview(db, userId);
  const name = welcomeName(d.profile.status === "ok" ? d.profile.data?.username : null);
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Advertiser overview, {name}</h1>
        <p className="mt-1 text-sm text-slate-600">Campaign tools arrive in a later phase.</p>
      </header>
      <AccountNotice profile={d.profile} />
      <div className="grid gap-4 sm:grid-cols-2">
        <WalletCard wallet={d.wallet} actions={<><ActionLink href="/advertiser/add-funds" label="Add Funds" /><ActionLink href="/advertiser/campaigns/new" label="New campaign" /></>} />
        {[["Campaigns", "Create and manage your campaigns."], ["Reports", "Results and spending for your campaigns."]].map(([t, s]) => (
          <section key={t} className="rounded-2xl border border-dashed border-slate-300 bg-white p-5" aria-label={t}>
            <h2 className="text-base font-semibold text-slate-900">{t}</h2>
            <p className="mt-1 text-sm text-slate-600">{s}</p>
            <p className="mt-3"><SoonBadge /></p>
          </section>
        ))}
      </div>
    </div>
  );
}
