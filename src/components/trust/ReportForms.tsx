"use client";

import { useActionState, useId } from "react";
import { IDLE, type ActionState } from "@/lib/common/core/flow";
import { Message, SubmitButton, cardCls, inputCls } from "@/components/phase06/ui";
import { submitAccountReportAction } from "@/lib/trust/actions";

export function AccountReportForm() {
 const id=useId();
 const [state,action]=useActionState<ActionState<{reportId:string}>,FormData>(submitAccountReportAction,IDLE);
 if(state.status==="success"&&state.data?.reportId) return <div role="status" className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-sm text-emerald-900"><p className="font-semibold">{state.message}</p><p className="mt-1 text-xs">Report reference: <code>{state.data.reportId}</code></p></div>;
 return <form action={action} className={cardCls+" space-y-4"}>
  <div><label htmlFor={id+"-username"} className="block text-sm font-medium text-slate-800">AL Task username</label><input id={id+"-username"} name="username" required minLength={3} maxLength={31} autoCapitalize="none" autoCorrect="off" placeholder="@username" className={inputCls}/><p className="mt-1 text-xs text-slate-500">Enter the exact AL Task username, with or without @.</p></div>
  <div><label htmlFor={id+"-category"} className="block text-sm font-medium text-slate-800">What is the concern?</label><select id={id+"-category"} name="category" required defaultValue="" className={inputCls}><option value="" disabled>Choose a category…</option><option value="impersonation">Impersonation</option><option value="spam">Spam or misleading activity</option><option value="fraud">Fraud or deceptive conduct</option><option value="harassment">Harassment</option><option value="other">Other concern</option></select></div>
  <div><label htmlFor={id+"-details"} className="block text-sm font-medium text-slate-800">What happened?</label><textarea id={id+"-details"} name="details" required minLength={20} maxLength={2000} rows={5} className={inputCls} placeholder="Describe the specific activity you observed. Please report only what you know."/></div>
  <p className="rounded-lg bg-slate-50 p-3 text-xs leading-5 text-slate-600">Reports are confidential and reviewed by a person. A report or number of reports never automatically bans or restricts an account.</p>
  <label className="flex items-start gap-2 text-xs text-slate-700"><input type="checkbox" required className="mt-0.5 h-4 w-4"/>I confirm this report is made in good faith and the details are accurate to the best of my knowledge.</label><Message state={state}/><SubmitButton pending="Submitting report…">Submit confidential report</SubmitButton>
 </form>;
}
