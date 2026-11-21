"use client";

import { useCallback, useId, useMemo, useState } from "react";
import { getNetwork, searchNetworks } from "@/lib/networks/core/catalog";
import { accountIdentifier, orderEntries, type EntryDto, type Stats } from "@/lib/networks/core/model";
import { STATUS_INFO, workerCanUnlink } from "@/lib/networks/core/status";
import { DetailsDialog } from "./DetailsDialog";
import { LinkDialog } from "./LinkDialog";
import { NetworkLogo } from "./NetworkLogo";
import { StatusBadge } from "./StatusBadge";
import { UnlinkDialog } from "./UnlinkDialog";

type Dialog = { kind: "link" | "details" | "unlink"; slug: string } | null;
const card = "flex min-w-0 flex-col rounded-2xl border border-slate-200 bg-white p-4 shadow-sm";
const btn = "rounded-lg px-3 py-2 text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2";

export function StatsRow({ stats }: { stats: Stats | null }) {
  const items: [string, string][] = [
    ["Total networks", stats ? String(stats.total) : "—"], ["Linked", stats ? String(stats.linked) : "—"], ["Available", stats ? String(stats.available) : "—"],
    ["Pending verification", stats ? String(stats.pending) : "—"], ["Verified accounts", stats ? String(stats.verified) : "—"],
  ];
  return (
    <section aria-label="Account summary">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {items.map(([label, value]) => (
          <div key={label} className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <dt className="text-xs font-semibold text-slate-700">{label}</dt>
            <dd className="mt-1 text-2xl font-bold tracking-tight text-slate-900">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function LinkedCard({ e, onDetails, onUnlink }: { e: EntryDto; onDetails: () => void; onUnlink: () => void }) {
  const net = getNetwork(e.slug)!;
  const a = e.live!;
  return (
    <li className={card} data-network={e.slug}>
      <div className="flex items-start gap-3">
        <NetworkLogo src={net.logo} name={net.name} />
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold text-slate-900">{net.name}</h3>
          <p className="break-all text-sm text-slate-800" data-identifier>{accountIdentifier(a)}</p>
        </div>
        <StatusBadge status={a.status} />
      </div>
      <p className="mt-3 text-sm text-slate-700">{STATUS_INFO[a.status].message}</p>
      <p className="mt-2 text-xs text-slate-600">One account per network: unlink it to add a different one.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={onDetails} aria-label={`View details of your ${net.name} account`} className={`${btn} border border-slate-300 text-slate-800 hover:bg-slate-50`}>View details</button>
        {workerCanUnlink(a.status) ? <button type="button" onClick={onUnlink} aria-label={`Unlink your ${net.name} account`} className={`${btn} border border-red-300 text-red-800 hover:bg-red-50`}>Unlink</button> : null}
      </div>
    </li>
  );
}

function AvailableCard({ e, onAdd }: { e: EntryDto; onAdd: () => void }) {
  const net = getNetwork(e.slug)!;
  const prev = e.last;
  const reasonId = `reason-${e.slug}`;
  return (
    <li className={card} data-network={e.slug}>
      <div className="flex items-start gap-3">
        <NetworkLogo src={net.logo} name={net.name} />
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold text-slate-900">{net.name}</h3>
          <p className="text-sm text-slate-700">{prev ? STATUS_INFO[prev.status].label : "Not linked"}</p>
        </div>
        <StatusBadge status={prev ? prev.status : null} />
      </div>
      {prev ? <p className="mt-3 text-sm text-slate-700">{STATUS_INFO[prev.status].message}</p> : null}
      <div className="mt-3">
        {e.canLink ? (
          <button type="button" onClick={onAdd} aria-label={`${prev ? "Add a replacement" : "Add"} ${net.name} account`} className={`${btn} bg-indigo-600 text-white hover:bg-indigo-700`}>{prev ? "Add replacement account" : "Add account"}</button>
        ) : (
          <>
            <button type="button" disabled aria-disabled="true" aria-describedby={reasonId} className={`${btn} cursor-not-allowed border border-slate-200 bg-slate-50 text-slate-500`}>Add account</button>
            <p id={reasonId} className="mt-1 text-xs text-slate-700">{e.disabledReason === "network_unavailable" ? `${net.name} is not available for linking right now.` : `You already have a ${net.name} account.`}</p>
          </>
        )}
      </div>
    </li>
  );
}

export function AddAccountView({ entries, stats, loadError }: { entries: EntryDto[]; stats: Stats | null; loadError: string | null }) {
  const uid = useId();
  const [query, setQuery] = useState("");
  const [dialog, setDialog] = useState<Dialog>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const withNet = useMemo(() => entries.flatMap((e) => { const network = getNetwork(e.slug); return network ? [{ ...e, network }] : []; }), [entries]);
  const shown = useMemo(() => searchNetworks(withNet, query), [withNet, query]);
  const { linked, unlinked } = orderEntries(shown);
  const close = useCallback(() => setDialog(null), []);
  const done = useCallback((message: string) => { setNotice(message); setDialog(null); }, []);
  const current = dialog ? entries.find((e) => e.slug === dialog.slug) : undefined;

  return (
    <>
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Add Account</h1>
        <p className="mt-1 text-sm text-slate-600">Connect and manage social media accounts associated with your AL Task profile.</p>
      </header>

      {notice ? (
        <div role="status" className="flex items-start justify-between gap-3 rounded-lg border border-green-300 bg-green-50 p-3 text-sm text-green-900">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="font-medium underline focus:outline-none focus-visible:ring-2 focus-visible:ring-green-800">Dismiss</button>
        </div>
      ) : null}
      {loadError ? <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">{loadError}</div> : null}

      <StatsRow stats={stats} />

      <div>
        <label htmlFor="accounts-search" className="text-sm font-medium text-slate-800">Search networks</label>
        <input id="accounts-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by network name, e.g. Instagram" autoComplete="off" maxLength={50}
          aria-describedby={`${uid}-count`} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 sm:max-w-md" />
        <p id={`${uid}-count`} role="status" className="mt-1 text-xs text-slate-600">{query.trim() ? `${shown.length} of ${withNet.length} networks match.` : `${withNet.length} networks.`}</p>
      </div>

      {shown.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-700">No network matches “{query.trim()}”. Check the spelling or clear the search.</p>
      ) : (
        <>
          <section aria-labelledby={`${uid}-linked`}>
            <h2 id={`${uid}-linked`} className="text-lg font-semibold">Linked networks <span className="text-sm font-normal text-slate-600">({linked.length})</span></h2>
            {linked.length === 0 ? (
              <p className="mt-2 rounded-2xl border border-dashed border-slate-300 bg-white p-4 text-sm text-slate-700">{query.trim() ? "None of the matching networks is linked." : "You have not linked any network yet. Choose a network below and add your first account."}</p>
            ) : (
              <ul className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {linked.map((e) => <LinkedCard key={e.slug} e={e} onDetails={() => setDialog({ kind: "details", slug: e.slug })} onUnlink={() => setDialog({ kind: "unlink", slug: e.slug })} />)}
              </ul>
            )}
          </section>
          <section aria-labelledby={`${uid}-unlinked`}>
            <h2 id={`${uid}-unlinked`} className="text-lg font-semibold">Available networks <span className="text-sm font-normal text-slate-600">({unlinked.length})</span></h2>
            {unlinked.length === 0 ? (
              <p className="mt-2 rounded-2xl border border-dashed border-slate-300 bg-white p-4 text-sm text-slate-700">{query.trim() ? "All matching networks are already linked." : "All networks are linked."}</p>
            ) : (
              <ul className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {unlinked.map((e) => <AvailableCard key={e.slug} e={e} onAdd={() => setDialog({ kind: "link", slug: e.slug })} />)}
              </ul>
            )}
          </section>
        </>
      )}
    </div>

    {/* Dialogs sit OUTSIDE the space-y container: its sibling margin would otherwise push the fixed backdrop down. */}
      {dialog?.kind === "link" && current ? <LinkDialog slug={dialog.slug} minPublicPosts={current.minPublicPosts} onClose={close} onDone={done} /> : null}
      {dialog?.kind === "details" && current?.live ? <DetailsDialog entry={current} onClose={close} onUnlink={workerCanUnlink(current.live.status) ? () => setDialog({ kind: "unlink", slug: dialog.slug }) : undefined} /> : null}
      {dialog?.kind === "unlink" && current?.live ? <UnlinkDialog slug={dialog.slug} account={current.live} onClose={close} onDone={done} /> : null}
    </>
  );
}
