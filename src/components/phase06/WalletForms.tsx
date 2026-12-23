"use client";

import { useActionState, useId, useState } from "react";
import { addFundsAction, requestQuoteAction, withdrawAction } from "@/lib/wallet/actions";
import { IDLE, type ActionState } from "@/lib/common/core/flow";
import { QUICK_AMOUNTS, previewWithdrawal, type PaymentMethod } from "@/lib/wallet/core/model";
import { formatUsd } from "@/lib/dashboard/core/money";
import { FieldError, Message, SubmitButton, cardCls, fieldErrors, inputCls } from "./ui";

type S = ActionState<unknown>;
type Quote = { quoteId: string; asset: string; requiredAmount: string; rate: string; source: string; expiresAt: string };
export type MethodDto = Pick<PaymentMethod, "id" | "code" | "asset" | "display_name" | "deposit_address" | "min_amount" | "max_amount" | "withdrawal_min_gross" | "withdrawal_network_fee">;

export function AddFundsForm({ methods }: { methods: MethodDto[] }) {
  const uid = useId();
  const [methodId, setMethodId] = useState(methods[0]?.id ?? "");
  const [amount, setAmount] = useState("");
  const [state, action] = useActionState<S, FormData>(addFundsAction, IDLE);
  const [qState, qAction] = useActionState<S, FormData>(requestQuoteAction, IDLE);
  const fe = fieldErrors(state);
  const m = methods.find((x) => x.id === methodId);
  const quote = qState.status === "success" ? ((qState as { data?: Quote }).data ?? null) : null;
  const isTrx = m?.asset === "TRX";

  if (methods.length === 0) return <div className={cardCls}><p className="text-sm text-slate-800">Deposits are not available yet: no payment method has been enabled by AL Task. Please check back later.</p></div>;
  if (state.status === "success") return <div className={cardCls}><Message state={state} /></div>;

  return (
    <div className="space-y-5" data-form-scope>
      <section className={cardCls}>
        <h2 className="text-base font-bold text-slate-900">1. Method and amount</h2>
        <div className="mt-3 space-y-3">
          <div>
            <label htmlFor={`${uid}-m`} className="text-sm font-medium text-slate-800">Payment method</label>
            <select id={`${uid}-m`} value={methodId} onChange={(e) => setMethodId(e.target.value)} className={inputCls}>
              {methods.map((x) => <option key={x.id} value={x.id}>{x.display_name}</option>)}
            </select>
          </div>
          <div>
            <p className="text-sm font-medium text-slate-800">Quick amounts</p>
            <div className="mt-1 flex flex-wrap gap-2">
              {QUICK_AMOUNTS.map((a) => (
                <button key={a} type="button" onClick={() => setAmount(String(a))} aria-pressed={amount === String(a)}
                  className={`rounded-lg border px-3 py-1.5 text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 ${amount === String(a) ? "border-indigo-600 bg-indigo-50 text-indigo-900" : "border-slate-300 bg-white text-slate-800 hover:bg-slate-50"}`}>${a}</button>
              ))}
            </div>
          </div>
          <div>
            <label htmlFor={`${uid}-a`} className="text-sm font-medium text-slate-800">Amount in USD ($5 – $500)</label>
            <input id={`${uid}-a`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={!!fe.amount} aria-describedby={fe.amount ? `${uid}-ae` : undefined} className={inputCls} />
          </div>
        </div>
      </section>

      {isTrx ? (
        <section className={cardCls}>
          <h2 className="text-base font-bold text-slate-900">2. Get a TRX quote</h2>
          <p className="mt-1 text-sm text-slate-700">The TRX amount is calculated from a live price that is recorded with your request. Send the exact amount before the quote expires.</p>
          <form action={qAction} className="mt-3 space-y-3">
            <input type="hidden" name="methodId" value={methodId} />
            <input type="hidden" name="amount" value={amount} />
            <Message state={qState} />
            <SubmitButton tone="neutral" pending="Getting quote…">Get TRX quote</SubmitButton>
          </form>
          {quote ? <dl className="mt-3 grid grid-cols-2 gap-1 text-sm"><dt>Send exactly</dt><dd className="text-right font-mono font-bold">{quote.requiredAmount} TRX</dd><dt>Rate</dt><dd className="text-right">1 TRX = ${quote.rate} ({quote.source})</dd><dt>Quote expires</dt><dd className="text-right">{new Date(quote.expiresAt).toLocaleTimeString()}</dd></dl> : null}
        </section>
      ) : null}

      <section className={cardCls}>
        <h2 className="text-base font-bold text-slate-900">{isTrx ? "3" : "2"}. Pay and confirm</h2>
        {m?.deposit_address ? (
          <div className="mt-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
            <p className="font-semibold">Send to this {m.display_name} address:</p>
            <p className="mt-1 select-all break-all font-mono text-sm">{m.deposit_address}</p>
            <p className="mt-2 text-xs">Check the network before sending. Funds sent on the wrong network cannot be recovered.</p>
          </div>
        ) : <p className="mt-2 text-sm text-slate-700">This method has no deposit address yet.</p>}
        <form action={action} className="mt-3 space-y-3">
          <input type="hidden" name="methodId" value={methodId} />
          <input type="hidden" name="amount" value={amount} />
          <input type="hidden" name="quoteId" value={quote?.quoteId ?? ""} />
          <Message state={state} />
          <FieldError id={`${uid}-ae`} text={fe.amount} />
          <FieldError id={`${uid}-qe`} text={fe.quote} />
          <div>
            <label htmlFor={`${uid}-h`} className="text-sm font-medium text-slate-800">Transaction hash</label>
            <input id={`${uid}-h`} name="txHash" required autoComplete="off" spellCheck={false} aria-invalid={!!fe.txHash} className={`${inputCls} font-mono`} aria-describedby={fe.txHash ? `${uid}-he` : undefined} />
            <FieldError id={`${uid}-he`} text={fe.txHash} />
          </div>
          <p className="text-xs text-slate-600">Your balance is credited only after an Admin verifies the payment on the blockchain.</p>
          <SubmitButton pending="Sending…" disabled={!m?.deposit_address}>Submit deposit request</SubmitButton>
        </form>
      </section>
    </div>
  );
}

export function WithdrawForm({ methods, requestId, availableText }: { methods: MethodDto[]; requestId: string; availableText: string }) {
  const uid = useId();
  const [methodId, setMethodId] = useState(methods[0]?.id ?? "");
  const [amount, setAmount] = useState("");
  const [state, action] = useActionState<S, FormData>(withdrawAction, IDLE);
  const fe = fieldErrors(state);
  const m = methods.find((x) => x.id === methodId);
  const prev = m && amount ? previewWithdrawal(m, amount) : null;
  if (methods.length === 0) return <div className={cardCls}><p className="text-sm text-slate-800">Withdrawals are not available yet: no withdrawal method has been enabled by AL Task.</p></div>;
  if (state.status === "success") return <div className={cardCls}><Message state={state} /></div>;
  return (
    <form action={action} className={`${cardCls} space-y-4`}>
      <input type="hidden" name="requestId" value={requestId} />
      <Message state={state} />
      <p className="text-sm text-slate-700">Available: <strong>{availableText}</strong>. Withdrawals are paid manually by an Admin. AL Task charges <strong>$0</strong> platform fee; the network fee is deducted from your withdrawal. If a request is rejected, the amount is returned minus a $1 penalty.</p>
      <div>
        <label htmlFor={`${uid}-m`} className="text-sm font-medium text-slate-800">Method</label>
        <select id={`${uid}-m`} name="methodId" value={methodId} onChange={(e) => setMethodId(e.target.value)} className={inputCls}>
          {methods.map((x) => <option key={x.id} value={x.id}>{x.display_name}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor={`${uid}-a`} className="text-sm font-medium text-slate-800">Amount in USD</label>
        <input id={`${uid}-a`} name="amount" inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} className={inputCls} aria-invalid={!!fe.amount} aria-describedby={fe.amount ? `${uid}-ae` : undefined} />
        <FieldError id={`${uid}-ae`} text={fe.amount} />
        {prev ? (prev.ok ? <p className="mt-1 text-xs text-slate-700" aria-live="polite">Network fee {formatUsd(prev.value.fee)} · you receive <strong>{formatUsd(prev.value.net)}</strong></p> : <p className="mt-1 text-xs text-red-700" aria-live="polite">{prev.error}</p>) : null}
      </div>
      <div>
        <label htmlFor={`${uid}-w`} className="text-sm font-medium text-slate-800">Your wallet address</label>
        <input id={`${uid}-w`} name="address" required autoComplete="off" spellCheck={false} className={`${inputCls} font-mono`} aria-invalid={!!fe.address} aria-describedby={fe.address ? `${uid}-we` : undefined} />
        <FieldError id={`${uid}-we`} text={fe.address} />
        <p className="mt-1 text-xs text-slate-600">Double-check it. Payments to a wrong address cannot be reversed.</p>
      </div>
      <SubmitButton pending="Requesting…">Request withdrawal</SubmitButton>
    </form>
  );
}
