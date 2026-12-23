"use client";

import Link from "next/link";

import { useActionState, useId, useMemo, useState } from "react";
import { launchCampaignAction } from "@/lib/campaigns/actions";
import { IDLE, type ActionState } from "@/lib/common/core/flow";
import { buildNetworkCards, quoteFor, targetHosts, type NetworkRow, type ServiceRow } from "@/lib/campaigns/core/model";
import { formatUsd } from "@/lib/dashboard/core/money";
import { MAX_CAMPAIGN_UNITS } from "@/lib/pricing/core/pricing";
import { NetworkLogo } from "@/components/networks/NetworkLogo";
import { getNetwork } from "@/lib/networks/core/catalog";
import { FieldError, Message, SubmitButton, cardCls, fieldErrors, inputCls } from "./ui";

type S = ActionState<unknown>;
export type TemplateInfo = Record<string, string>; // service id -> worker-facing instructions (read-only for the advertiser)

export function CampaignBuilder({ networks, services, templates, requestId, balanceText }: { networks: NetworkRow[]; services: ServiceRow[]; templates: TemplateInfo; requestId: string; balanceText: string | null }) {
  const uid = useId();
  const [query, setQuery] = useState("");
  const [slug, setSlug] = useState<string | null>(null);
  const [serviceId, setServiceId] = useState<string | null>(null);
  const [qty, setQty] = useState("100");
  const [state, action] = useActionState<S, FormData>(launchCampaignAction, IDLE);
  const fe = fieldErrors(state);

  const cards = useMemo(() => buildNetworkCards(networks, services, query), [networks, services, query]);
  const card = cards.find((c) => c.slug === slug) ?? null;
  const service = card?.services.find((s) => s.id === serviceId) ?? null;
  const n = /^\d{1,6}$/.test(qty.trim()) ? Number(qty.trim()) : NaN;
  const quote = service ? quoteFor(service, n) : null;

  if (state.status === "success") {
    return <div className={cardCls}><Message state={state} /><Link href="/advertiser/campaigns" className="mt-4 inline-block text-sm font-semibold text-indigo-700 underline">Go to my campaigns</Link></div>;
  }

  return (
    <form action={action} className="space-y-6">
      <input type="hidden" name="requestId" value={requestId} />
      <input type="hidden" name="serviceId" value={serviceId ?? ""} />
      <Message state={state} />

      <section aria-labelledby={`${uid}-n`}>
        <h2 id={`${uid}-n`} className="text-base font-bold text-slate-900">1. Choose a network</h2>
        <label htmlFor={`${uid}-q`} className="sr-only">Search networks</label>
        <input id={`${uid}-q`} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search networks" className={`${inputCls} max-w-sm`} />
        {cards.length === 0 ? <p className="mt-3 text-sm text-slate-700">No network matches your search.</p> : (
          <ul className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {cards.map((c) => {
              const def = getNetwork(c.slug);
              const selected = c.slug === slug;
              return (
                <li key={c.slug} className={`rounded-xl border p-4 ${selected ? "border-indigo-600 ring-2 ring-indigo-200" : "border-slate-200"} bg-white`}>
                  <div className="flex items-center gap-3">
                    {def ? <NetworkLogo src={def.logo} name={def.name} /> : null}
                    <p className="font-semibold text-slate-900">{c.name}</p>
                  </div>
                  <button type="button" disabled={!c.viewLabel} aria-pressed={selected} onClick={() => { setSlug(c.slug); setServiceId(null); }}
                    className="mt-3 w-full rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-sm font-semibold text-indigo-900 hover:bg-indigo-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-50 disabled:text-slate-500">
                    {c.viewLabel ?? "No services yet"}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {card ? (
        <section aria-labelledby={`${uid}-s`}>
          <h2 id={`${uid}-s`} className="text-base font-bold text-slate-900">2. Choose a service on {card.name}</h2>
          <FieldError id={`${uid}-se`} text={fe.service} />
          <div role="group" aria-labelledby={`${uid}-s`} aria-describedby={fe.service ? `${uid}-se` : undefined} tabIndex={-1} data-focus-invalid={fe.service ? "true" : undefined}>
            <ul className="grid gap-2 sm:grid-cols-2">
            {card.services.map((s) => (
              <li key={s.id}>
                <button type="button" aria-pressed={s.id === serviceId} onClick={() => setServiceId(s.id)}
                  className={`w-full rounded-xl border p-3 text-left text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 ${s.id === serviceId ? "border-indigo-600 bg-indigo-50" : "border-slate-200 bg-white hover:bg-slate-50"}`}>
                  <span className="font-semibold text-slate-900">{s.service_name}</span>
                  <span className="mt-0.5 block text-xs text-slate-600">per 1,000: {formatUsd(quoteFor(s, 1000).ok ? (quoteFor(s, 1000) as { value: { breakdown: { total: bigint } } }).value.breakdown.total : 0n)}</span>
                </button>
              </li>
            ))}
            </ul>
          </div>
        </section>
      ) : null}

      {service && card ? (
        <section aria-labelledby={`${uid}-d`} className={cardCls}>
          <h2 id={`${uid}-d`} className="text-base font-bold text-slate-900">3. Details</h2>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor={`${uid}-u`} className="text-sm font-medium text-slate-800">Link to the {card.name} content</label>
              <input id={`${uid}-u`} name="targetUrl" type="url" required placeholder={`https://${targetHosts(card.slug)[0] ?? "example.com"}/…`} className={inputCls} aria-invalid={!!fe.targetUrl} aria-describedby={fe.targetUrl ? `${uid}-ue` : undefined} />
              <FieldError id={`${uid}-ue`} text={fe.targetUrl} />
            </div>
            <div>
              <label htmlFor={`${uid}-qty`} className="text-sm font-medium text-slate-800">Quantity (1 – {MAX_CAMPAIGN_UNITS.toLocaleString("en-US")})</label>
              <input id={`${uid}-qty`} name="quantity" inputMode="numeric" required value={qty} onChange={(e) => setQty(e.target.value)} className={inputCls} aria-invalid={!!fe.quantity} aria-describedby={fe.quantity ? `${uid}-qe` : undefined} />
              <FieldError id={`${uid}-qe`} text={fe.quantity} />
            </div>
          </div>
          <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-800">
            <p className="font-semibold">Instructions workers will see</p>
            <p className="mt-1 whitespace-pre-line">{templates[service.id] ?? "Standard instructions for this service."}</p>
            <p className="mt-2 text-xs text-slate-600">Workers send a screenshot as proof. Instructions are set by AL Task for each service and cannot be edited per campaign.</p>
          </div>

          <div className="mt-4 rounded-lg border border-slate-200 p-3" aria-live="polite">
            <p className="text-sm font-semibold text-slate-900">Cost breakdown</p>
            {quote && quote.ok ? (
              <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                <dt className="text-slate-700">Advertiser cost (charged now)</dt><dd className="text-right font-semibold">{formatUsd(quote.value.breakdown.total)}</dd>
                <dt className="text-slate-700">Worker reward pool</dt><dd className="text-right">{formatUsd(quote.value.breakdown.workerPool)}</dd>
                <dt className="text-slate-700">AL Task revenue</dt><dd className="text-right">{formatUsd(quote.value.breakdown.revenue)}</dd>
                <dt className="font-semibold text-slate-900">Total charge</dt><dd className="text-right font-bold text-slate-900">{formatUsd(quote.value.breakdown.total)}</dd>
              </dl>
            ) : <p className="mt-1 text-sm text-slate-700">{quote && !quote.ok ? quote.message : "Enter a quantity to see the cost."}</p>}
            {balanceText ? <p className="mt-2 text-xs text-slate-600">Wallet balance: {balanceText}</p> : null}
          </div>

          <div className="mt-4 flex items-start gap-2">
            <input id={`${uid}-c`} type="checkbox" name="confirm" required aria-invalid={!!fe.confirm} aria-describedby={fe.confirm ? `${uid}-ce` : undefined} className="mt-1 h-4 w-4" />
            <label htmlFor={`${uid}-c`} className="text-sm text-slate-800">I understand the total is charged from my wallet when I launch, the campaign cannot be edited afterwards, and a cancelled campaign is <strong>not refunded</strong>.</label>
          </div>
          <FieldError id={`${uid}-ce`} text={fe.confirm} />
          <div className="mt-4"><SubmitButton pending="Launching…" disabled={!quote || !quote.ok}>Launch campaign</SubmitButton></div>
        </section>
      ) : null}
    </form>
  );
}
