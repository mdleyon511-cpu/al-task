"use client";

import { useActionState, useId } from "react";
import { IDLE, type ActionState } from "@/lib/common/core/flow";
import { Message, SubmitButton, cardCls, inputCls } from "@/components/phase06/ui";
import { adminAccountReportAction } from "@/lib/trust/report-actions";
import { submitAccountReportAction } from "@/lib/trust/actions";

export function AccountReportForm() {
  const id = useId();
  const [state, action] = useActionState<ActionState<{ reportId: string }>, FormData>(submitAccountReportAction, IDLE);
  if (state.status === "success" && state.data?.reportId) {
    return (
      <div role="status" className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-sm text-emerald-900">
        <p className="font-semibold">{state.message}</p>
        <p className="mt-1 text-xs">Report reference: <code>{state.data.reportId}</code></p>
      </div>
    );
  }
  return (
    <form action={action} className={cardCls + " space-y-4"}>
      <div>
        <label htmlFor={id + "-username"} className="block text-sm font-medium text-slate-800">AL Task username</label>
        <input id={id + "-username"} name="username" required minLength={3} maxLength={31} autoCapitalize="none" autoCorrect="off" placeholder="@username" className={inputCls} />
        <p className="mt-1 text-xs text-slate-500">Enter the exact AL Task username, with or without @.</p>
      </div>
      <div>
        <label htmlFor={id + "-category"} className="block text-sm font-medium text-slate-800">What is the concern?</label>
        <select id={id + "-category"} name="category" required defaultValue="" className={inputCls}>
          <option value="" disabled>Choose a category…</option>
          <option value="impersonation">Impersonation</option>
          <option value="spam">Spam or misleading activity</option>
          <option value="fraud">Fraud or deceptive conduct</option>
          <option value="harassment">Harassment</option>
          <option value="other">Other concern</option>
        </select>
      </div>
      <div>
        <label htmlFor={id + "-details"} className="block text-sm font-medium text-slate-800">What happened?</label>
        <textarea id={id + "-details"} name="details" required minLength={20} maxLength={2000} rows={5} className={inputCls} placeholder="Describe the specific activity you observed. Please report only what you know." />
      </div>
      <p className="rounded-lg bg-slate-50 p-3 text-xs leading-5 text-slate-600">Reports are confidential and reviewed by a person. A report or number of reports never automatically bans or restricts an account.</p>
      <label className="flex items-start gap-2 text-xs text-slate-700"><input type="checkbox" required className="mt-0.5 h-4 w-4" />I confirm this report is made in good faith and the details are accurate to the best of my knowledge.</label>
      <Message state={state} />
      <SubmitButton pending="Submitting report…">Submit confidential report</SubmitButton>
    </form>
  );
}

export function AccountReportAdminForms({ reportId, reviewers, currentAssignedTo }: {
  reportId: string;
  reviewers: Array<{ user_id: string; username: string | null }>;
  currentAssignedTo: string | null;
}) {
  const id = useId();
  const [state, action] = useActionState<ActionState, FormData>(adminAccountReportAction, IDLE);
  const [reviewState, reviewAction] = useActionState<ActionState, FormData>(adminAccountReportAction, IDLE);
  return (
    <div className="space-y-3">
      <form action={action} className={cardCls + " space-y-3"}>
        <input type="hidden" name="kind" value="assign" />
        <input type="hidden" name="reportId" value={reportId} />
        <label htmlFor={id + "-reviewer"} className="block text-sm font-medium text-slate-800">Assign report to reviewer</label>
        <select id={id + "-reviewer"} name="reviewerId" required defaultValue={currentAssignedTo ?? ""} className={inputCls}>
          <option value="" disabled>Choose a reviewer…</option>
          {reviewers.map((r) => <option key={r.user_id} value={r.user_id}>{r.username || r.user_id.slice(0, 8)}</option>)}
        </select>
        <Message state={state} />
        <SubmitButton pending="Assigning…">Assign reviewer</SubmitButton>
      </form>
      <form action={reviewAction} className={cardCls + " space-y-3"}>
        <input type="hidden" name="kind" value="review" />
        <input type="hidden" name="reportId" value={reportId} />
        <label htmlFor={id + "-decision"} className="block text-sm font-medium text-slate-800">Review outcome</label>
        <select id={id + "-decision"} name="decision" required defaultValue="" className={inputCls}>
          <option value="" disabled>Choose an outcome…</option>
          <option value="dismissed">Dismiss report</option>
          <option value="action_taken">Record follow-up action</option>
        </select>
        <label htmlFor={id + "-resolution"} className="block text-sm font-medium text-slate-800">Resolution shown to the reporter</label>
        <textarea id={id + "-resolution"} name="resolutionNote" required minLength={10} maxLength={500} rows={4} className={inputCls} />
        <label htmlFor={id + "-internal"} className="block text-sm font-medium text-slate-800">Optional internal note</label>
        <textarea id={id + "-internal"} name="internalNote" maxLength={1500} rows={3} className={inputCls} />
        <p className="text-xs leading-5 text-slate-500">Recording a report outcome does not change the reported account’s status. Any restriction requires a separate evidence-based human review.</p>
        <Message state={reviewState} />
        <SubmitButton pending="Saving review…">Save report review</SubmitButton>
      </form>
    </div>
  );
}
