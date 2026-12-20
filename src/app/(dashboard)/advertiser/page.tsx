import Link from "next/link";
import { Suspense } from "react";
import { AccountNotice, ActionLink, PageSkeleton, WalletCard } from "@/components/dashboard/parts";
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

async function AdvertiserOverview() {
  const { db, userId } = await requireMode("advertiser", "/advertiser");
  const d = await loadAdvertiserOverview(db, userId);
  const name = welcomeName(d.profile.status === "ok" ? d.profile.data?.username : null);

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Advertiser overview, {name}</h1>
        <p className="mt-1 text-sm text-slate-600">Manage launched campaigns and review their results.</p>
      </header>
      <AccountNotice profile={d.profile} />
      <div className="grid gap-4 sm:grid-cols-2">
        <WalletCard wallet={d.wallet} actions={<><ActionLink href="/advertiser/add-funds" label="Add Funds" /><ActionLink href="/advertiser/campaigns/new" label="New campaign" /></>} />
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" aria-label="Campaigns">
          <h2 className="text-base font-semibold text-slate-900">Campaigns</h2>
          <p className="mt-1 text-sm text-slate-600">View campaign status, delivery progress and launch history.</p>
          <p className="mt-3"><Link href="/advertiser/campaigns" className="text-sm font-semibold text-indigo-700 underline-offset-2 hover:underline">Manage campaigns</Link></p>
        </section>
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" aria-label="Reports">
          <h2 className="text-base font-semibold text-slate-900">Reports</h2>
          <p className="mt-1 text-sm text-slate-600">Review campaign spending, network performance and task outcomes.</p>
          <p className="mt-3"><Link href="/advertiser/analytics" className="text-sm font-semibold text-indigo-700 underline-offset-2 hover:underline">View analytics</Link></p>
        </section>
      </div>
    </div>
  );
}
