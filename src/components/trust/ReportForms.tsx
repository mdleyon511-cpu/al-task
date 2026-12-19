"use client";

import { useActionState, useId } from "react";
import { IDLE, type ActionState } from "@/lib/common/core/flow";
import { Message, SubmitButton, cardCls, inputCls } from "@/components/phase06/ui";
import { adminAccountReportAction, submitAccountReportAction } from "@/lib/trust/report-actions";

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
        <label htmlFor={id + "-username"} className="block text-sm font-medium text-slate-800">Account username</label>
        <input id={id + "-username"} name="username" required minLength={3} maxLength={31} autoCapitalize="none" autoCorrect="off" placeholder="@username" className={inputCls} />
        <p className="mt-1 text-xs text-slate-500">Enter the exact AL Task username, with or without @.</p>
      </div>
      <div>
        <label htmlFor={id + "-category"} className="block text-sm font-medium text-slate-800">What is the concern?</label>
        <select id={id + "-category"} name="category" required defaultValue="" className={inputCls}>
          <option value="" disabled>Choose a category…</option>
          <option value="impersonation">Impersonation</option>
          <option value="spam">Spam or misleading activity</option>
          <option value="harassment">Harassment</option>
          <option value="scam">Scam or deceptive conduct</option>
          <option value="other">Other concern</option>
        </select>
      </div>
      <div>
        <label htmlFor={id + "-details"} className="block text-sm font-medium text-slate-800">What happened?</label>
        <textarea id={id + "-details"} name="details" required minLength={20} maxLength={2000} rows={5} className={inputCls} placeholder="Describe the specific activity and why it concerns you. Please report only what you observed." />
      </div>
      <p className="rounded-lg bg-slate-50 p-3 text-xs leading-5 text-slate-600">
        Reports are confidential and reviewed by a person. A report or number of reports never automatically bans an account. Submitting false or repeated reports can lead to review of your own reporting activity.
      </p>
      <label className="flex items-start gap-2 text-xs text-slate-700"><input type="checkbox" required className="mt-0.5 h-4 w-4" />I confirm this report is made in good faith and the details are accurate to the best of my knowledge.</label>
      <Message state={state} />
      <SubmitButton pending="Submitting report…">Submit confidential report</SubmitButton>
    </form>
  );
}

export type ReportReviewer = { id: string; username: string };

export function AccountReportAdminForm({ reportId, reviewers = [], showAssign = true, showReview = true }: {
  reportId: string; reviewers?: ReportReviewer[]; showAssign?: boolean; showReview?: boolean;
}) {
  return (
    <div className="space-y-3">
      {showAssign ? <ReportAssignForm reportId={reportId} reviewers={reviewers} /> : null}
      {showReview ? <ReportReviewForm reportId={reportId} /> : null}
    </div>
  );
}

function ReportAssignForm({ reportId, reviewers }: { reportId: string; reviewers: ReportReviewer[] }) {
  const id = useId();
  const [state, action] = useActionState<ActionState, FormData>(adminAccountReportAction, IDLE);
  return (
    <form action={action} className="rounded-xl border border-slate-200 bg-white p-4">
      <input type="hidden" name="kind" value="assign" />
      <input type="hidden" name="reportId" value={reportId} />
      <label htmlFor={id + "-reviewer"} className="block text-sm font-medium text-slate-800">Assign report to reviewer</label>
      <select id={id + "-reviewer"} name="reviewerId" required defaultValue="" className={inputCls}>
        <option value="" disabled>Choose reviewer…</option>
        {reviewers.map(reviewer => <option key={reviewer.id} value={reviewer.id}>{reviewer.username}</option>)}
      </select>
      <div className="mt-3"><Message state={state} /></div>
      <div className="mt-2"><SubmitButton pending="Assigning…">Assign reviewer</SubmitButton></div>
    </form>
  );
}

function ReportReviewForm({ reportId }: { reportId: string }) {
  const id = useId();
  const [state, action] = useActionState<ActionState, FormData>(adminAccountReportAction, IDLE);
  return (
    <form action={action} className="rounded-xl border border-slate-200 bg-white p-4">
      <input type="hidden" name="kind" value="review" />
      <input type="hidden" name="reportId" value={reportId} />
      <label htmlFor={id + "-status"} className="block text-sm font-medium text-slate-800">Review outcome</label>
      <select id={id + "-status"} name="status" defaultValue="in_review" className={inputCls}>
        <option value="in_review">Keep under review</option>
        <option value="actioned">Action recorded</option>
        <option value="dismissed">Dismiss report</option>
      </select>
      <label htmlFor={id + "-note"} className="mt-3 block text-sm font-medium text-slate-800">Resolution note</label>
      <textarea id={id + "-note"} name="resolutionNote" rows={4} maxLength={1200} className={inputCls} placeholder="Required for a final actioned or dismissed outcome." />
      <p className="mt-2 text-xs leading-5 text-slate-500">Recording a report outcome does not change the reported account’s status. Any restriction requires a separate evidence-based human review.</p>
      <div className="mt-3"><Message state={state} /></div>
      <div className="mt-2"><SubmitButton pending="Saving review…">Save report review</SubmitButton></div>
    </form>
  );
}
