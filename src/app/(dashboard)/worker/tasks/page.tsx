import Link from "next/link";
import { Empty, cardCls, inputCls } from "@/components/phase06/ui";
import { modeCtx, money } from "@/lib/phase06/pages";
import { EMPTY_TASKS_TEXT, PAGE_SIZE, filtersToArgs, pageCount, parseTaskFilters } from "@/lib/tasks/core/model";
import { NETWORKS } from "@/lib/networks/core/catalog";

export const metadata = { title: "Find tasks — AL Task" };
type SP = Promise<Record<string, string | string[] | undefined>>;

export default async function FindTasksPage({ searchParams }: { searchParams: SP }) {
  const { db } = await modeCtx("worker", "/worker/tasks");
  const f = parseTaskFilters(await searchParams, NETWORKS.map((n) => n.slug));
  const { data, error } = await db.rpc("search_available_tasks", filtersToArgs(f));
  const rows = (error ? [] : data ?? []) as Array<Record<string, unknown>>;
  const total = rows.length ? Number(rows[0].total_count) : 0;
  const pages = pageCount(total);
  const qs = (page: number) => { const p = new URLSearchParams(); if (f.network) p.set("network", f.network); if (f.category) p.set("category", f.category); if (f.q) p.set("q", f.q); if (page > 1) p.set("page", String(page)); const s = p.toString(); return `/worker/tasks${s ? `?${s}` : ""}`; };

  return (
    <div className="space-y-6">
      <header><h1 className="text-2xl font-bold tracking-tight">Find tasks</h1><p className="mt-1 text-sm text-slate-600">Tasks for your verified networks. Start one, follow the instructions and send a screenshot as proof.</p></header>
      <form method="get" className={`${cardCls} grid gap-3 sm:grid-cols-4`} role="search">
        <div className="sm:col-span-2"><label htmlFor="q" className="text-sm font-medium text-slate-800">Search</label><input id="q" name="q" defaultValue={f.q} maxLength={60} className={inputCls} /></div>
        <div><label htmlFor="network" className="text-sm font-medium text-slate-800">Network</label>
          <select id="network" name="network" defaultValue={f.network ?? ""} className={inputCls}><option value="">All networks</option>{NETWORKS.map((n) => <option key={n.slug} value={n.slug}>{n.name}</option>)}</select></div>
        <div className="flex items-end"><button type="submit" className="min-h-11 w-full rounded-lg bg-indigo-600 px-4 py-2 text-sm sm:w-auto font-semibold text-white hover:bg-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">Apply filters</button></div>
      </form>
      {error ? <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">Tasks could not be loaded. Please try again.</p>
        : rows.length === 0 ? <Empty>{EMPTY_TASKS_TEXT}</Empty> : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {rows.map((r) => (
            <li key={String(r.campaign_id)} className={cardCls}>
              <p className="text-xs font-medium uppercase tracking-wide text-slate-600">{String(r.network_name ?? "")}</p>
              <p className="mt-0.5 text-base font-semibold text-slate-900">{String(r.service_name ?? "")}</p>
              <p className="mt-2 text-sm text-slate-700">Reward: <strong>{money(r.reward_per_task)}</strong> · {Number(r.remaining_slots)} slot{Number(r.remaining_slots) === 1 ? "" : "s"} left</p>
              <Link href={`/worker/tasks/${String(r.campaign_id)}`} className="mt-3 inline-flex min-h-11 items-center rounded-lg bg-indigo-600 px-3 py-2 text-sm font-semibold text-white hover:bg-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">View task</Link>
            </li>
          ))}
        </ul>)}
      {pages > 1 ? <nav aria-label="Pages" className="flex items-center gap-3 text-sm">
        {f.page > 1 ? <Link href={qs(f.page - 1)} className="underline">Previous</Link> : null}
        <span>Page {f.page} of {pages} ({PAGE_SIZE} per page)</span>
        {f.page < pages ? <Link href={qs(f.page + 1)} className="underline">Next</Link> : null}
      </nav> : null}
    </div>
  );
}
