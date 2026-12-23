"use client";

import { useActionState, useId, useState } from "react";
import { cancelCampaignAction, createProRequestAction } from "@/lib/campaigns/actions";
import { IDLE, type ActionState } from "@/lib/common/core/flow";
import { PRO_CATEGORIES } from "@/lib/campaigns/core/model";
import { computeProCost } from "@/lib/pricing/core/pricing";
import { formatUsd } from "@/lib/dashboard/core/money";
import { FieldError, Message, SubmitButton, cardCls, fieldErrors, inputCls } from "./ui";

type S = ActionState<unknown>;

export function CancelCampaignForm({ campaignId }: { campaignId: string }) {
  const uid = useId();
  const [state, action] = useActionState<S, FormData>(cancelCampaignAction, IDLE);
  return (
    <details className={cardCls}>
      <summary className="cursor-pointer text-sm font-semibold text-red-800">Cancel this campaign</summary>
      <form action={action} className="mt-3 space-y-3">
        <input type="hidden" name="campaignId" value={campaignId} />
        <Message state={state} />
        <div className="flex items-start gap-2">
          <input id={`${uid}-c`} type="checkbox" name="confirm" required aria-invalid={!!fieldErrors(state).confirm} aria-describedby={fieldErrors(state).confirm ? `${uid}-ce` : undefined} className="mt-1 h-4 w-4" />
          <label htmlFor={`${uid}-c`} className="text-sm text-slate-800">Cancelling is final. Work in progress is released and the amount you paid is <strong>not refunded</strong>.</label>
        </div>
        <FieldError id={`${uid}-ce`} text={fieldErrors(state).confirm} />
        <SubmitButton tone="danger" pending="Cancelling…">Cancel campaign</SubmitButton>
      </form>
    </details>
  );
}

export function ProRequestForm({ requestId }: { requestId: string }) {
  const uid = useId();
  const [state, action] = useActionState<S, FormData>(createProRequestAction, IDLE);
  const [qty, setQty] = useState("100");
  const [cat, setCat] = useState("instagram");
  const fe = fieldErrors(state);
  const n = /^\d{1,6}$/.test(qty.trim()) ? Number(qty.trim()) : NaN;
  const cost = computeProCost(n);
  if (state.status === "success") return <div className={cardCls}><Message state={state} /></div>;
  return (
    <form action={action} className={`${cardCls} space-y-4`}>
      <input type="hidden" name="requestId" value={requestId} />
      <Message state={state} />
      <div>
        <label htmlFor={`${uid}-cat`} className="text-sm font-medium text-slate-800">Category</label>
        <select id={`${uid}-cat`} name="category" value={cat} onChange={(e) => setCat(e.target.value)} aria-invalid={!!fe.category} aria-describedby={fe.category ? `${uid}-cate` : undefined} className={inputCls}>
          {PRO_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </select>
        <FieldError id={`${uid}-cate`} text={fe.category} />
      </div>
      <div>
        <label htmlFor={`${uid}-t`} className="text-sm font-medium text-slate-800">Title</label>
        <input id={`${uid}-t`} name="title" required maxLength={120} aria-invalid={!!fe.title} aria-describedby={fe.title ? `${uid}-te` : undefined} className={inputCls} />
        <FieldError id={`${uid}-te`} text={fe.title} />
      </div>
      <div>
        <label htmlFor={`${uid}-d`} className="text-sm font-medium text-slate-800">What should workers do?</label>
        <textarea id={`${uid}-d`} name="description" rows={4} required maxLength={2000} aria-invalid={!!fe.description} aria-describedby={fe.description ? `${uid}-de` : undefined} className={inputCls} />
        <FieldError id={`${uid}-de`} text={fe.description} />
      </div>
      <div>
        <label htmlFor={`${uid}-p`} className="text-sm font-medium text-slate-800">What proof must workers send?</label>
        <textarea id={`${uid}-p`} name="proofRequirements" rows={2} required maxLength={1000} aria-invalid={!!fe.proofRequirements} aria-describedby={fe.proofRequirements ? `${uid}-pe` : undefined} className={inputCls} />
        <FieldError id={`${uid}-pe`} text={fe.proofRequirements} />
      </div>
      <div>
        <label htmlFor={`${uid}-u`} className="text-sm font-medium text-slate-800">{cat === "android_app_download" ? "Google Play link" : "Link"}</label>
        <input id={`${uid}-u`} name="targetUrl" type="url" required aria-invalid={!!fe.targetUrl} aria-describedby={fe.targetUrl ? `${uid}-ue` : undefined} className={inputCls} />
        <FieldError id={`${uid}-ue`} text={fe.targetUrl} />
      </div>
      <div>
        <label htmlFor={`${uid}-q`} className="text-sm font-medium text-slate-800">Number of accounts (multiples of 100)</label>
        <input id={`${uid}-q`} name="quantity" inputMode="numeric" required value={qty} onChange={(e) => setQty(e.target.value)} aria-invalid={!!fe.quantity} aria-describedby={fe.quantity ? `${uid}-qe` : undefined} className={inputCls} />
        <FieldError id={`${uid}-qe`} text={fe.quantity} />
      </div>
      <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-800" aria-live="polite">
        Price: $5 per 100 accounts. {cost.ok ? <>Total if approved: <strong>{formatUsd(cost.value.total)}</strong>.</> : null} Nothing is charged now: an Admin reviews the request first and your wallet is charged only on approval. The reward for workers is set by AL Task.
      </p>
      <SubmitButton pending="Sending…">Send for review</SubmitButton>
    </form>
  );
}
