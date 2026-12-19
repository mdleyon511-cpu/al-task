"use client";

import Link from "next/link";
import { useActionState, useId } from "react";
import { IDLE, type ActionState } from "@/lib/common/core/flow";
import { Message, SubmitButton, cardCls, inputCls } from "@/components/phase06/ui";
import {
  addAppealEvidenceAction,
  adminTrustAction,
  createRestrictedSupportReviewAction,
  submitAccountAppealAction,
  withdrawAccountAppealAction,
  replyRestrictedSupportReviewAction
} from "@/lib/trust/actions";

export function AppealSubmitForm({ type, targetId, title }: {
  type: "verification" | "restriction";
  targetId: string;
  title: string;
}) {
  const id = useId();
  const [state, action] = useActionState<ActionState<{ appealId: string }>, FormData>(submitAccountAppealAction, IDLE);
  if (state.status === "success" && state.data?.appealId) {
    return (
      <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
        <p className="font-semibold">{state.message}</p>
        <Link className="mt-2 inline-flex font-semibold underline" href={"/account/appeals/" + state.data.appealId}>Open your appeal</Link>
      </div>
    );
  }
  return (
    <form action={action} className={cardCls + " space-y-3"}>
      <input type="hidden" name="appealType" value={type} />
      <input type="hidden" name={type === "verification" ? "verificationRequestId" : "restrictionId"} value={targetId} />
      <h3 className="font-semibold text-slate-900">{title}</h3>
      <div>
        <label htmlFor={id + "-subject"} className="block text-sm font-medium text-slate-800">Subject</label>
        <input id={id + "-subject"} name="subject" required minLength={5} maxLength={120} className={inputCls} placeholder="A short summary of your request" />
      </div>
      <div>
        <label htmlFor={id + "-message"} className="block text-sm font-medium text-slate-800">Your explanation</label>
        <textarea id={id + "-message"} name="message" required minLength={20} maxLength={3000} rows={5} className={inputCls} placeholder="Explain what happened and what you would like the reviewer to reconsider." />
      </div>
      <p className="text-xs leading-5 text-slate-500">Appeals are reviewed by a person. Include accurate information and do not share passwords, one-time codes or private keys.</p>
      <Message state={state} />
      <SubmitButton pending="Submitting appeal…">Submit appeal</SubmitButton>
    </form>
  );
}

export function AppealEvidenceForm({ appealId }: { appealId: string }) {
  const id = useId();
  const [state, action] = useActionState<ActionState, FormData>(addAppealEvidenceAction, IDLE);
  return (
    <form action={action} className={cardCls + " space-y-3"}>
      <input type="hidden" name="appealId" value={appealId} />
      <div>
        <h2 className="font-semibold text-slate-900">Additional evidence</h2>
        <p className="mt-1 text-sm text-slate-700">Add up to three PNG, JPEG or WebP images, each up to 5 MB. Files are stored privately and metadata is sanitised.</p>
      </div>
      <label htmlFor={id} className="block text-sm font-medium text-slate-800">Evidence image</label>
      <input id={id} name="evidence" type="file" accept="image/png,image/jpeg,image/webp" required className="block w-full text-sm text-slate-800 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm file:font-semibold" />
      <Message state={state} />
      <SubmitButton pending="Uploading evidence…">Add evidence</SubmitButton>
    </form>
  );
}

export function WithdrawAppealForm({ appealId }: { appealId: string }) {
  const [state, action] = useActionState<ActionState, FormData>(withdrawAccountAppealAction, IDLE);
  const id = useId();
  return (
    <form action={action} className="rounded-xl border border-slate-200 bg-white p-4">
      <input type="hidden" name="appealId" value={appealId} />
      <label htmlFor={id} className="flex items-start gap-2 text-sm text-slate-700">
        <input id={id} type="checkbox" required className="mt-0.5 h-4 w-4" />
        I understand that withdrawing closes this appeal.
      </label>
      <div className="mt-3"><Message state={state} /></div>
      <div className="mt-2"><SubmitButton tone="danger" pending="Withdrawing…">Withdraw appeal</SubmitButton></div>
    </form>
  );
}

export function RestrictedSupportRequestForm({ modes }: { modes: readonly string[] }) {
  const id = useId();
  const [state, action] = useActionState<ActionState<{ ticketId: string; ticketNumber: string }>, FormData>(createRestrictedSupportReviewAction, IDLE);
  const workerOnly = modes.length === 1 && modes[0] === "worker";
  const advertiserOnly = modes.length === 1 && modes[0] === "advertiser";
  if (state.status === "success" && state.data?.ticketId) {
    return (
      <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
        <p className="font-semibold">{state.message}</p>
        <p className="mt-1">Reference: {state.data.ticketNumber || state.data.ticketId}</p>
        <Link className="mt-2 inline-flex font-semibold underline" href={"/account/support-review/" + state.data.ticketId}>Open Support conversation</Link>
      </div>
    );
  }
  return (
    <form action={action} className={cardCls + " space-y-3"}>
      <div>
        <h2 className="font-semibold text-slate-950">Request help from Support</h2>
        <p className="mt-1 text-sm leading-6 text-slate-600">This creates a private account-review Support ticket. It does not remove an active restriction; a reviewer will assess your request.</p>
      </div>
      <div>
        <label htmlFor={id + "-mode"} className="block text-sm font-medium text-slate-800">Account area</label>
        <select id={id + "-mode"} name="panelRole" required defaultValue={workerOnly ? "worker" : advertiserOnly ? "advertiser" : ""} disabled={workerOnly || advertiserOnly} className={inputCls}>
          {!workerOnly && !advertiserOnly ? <option value="" disabled>Choose a mode…</option> : null}
          {modes.includes("worker") ? <option value="worker">Worker</option> : null}
          {modes.includes("advertiser") ? <option value="advertiser">Advertiser</option> : null}
        </select>
        {(workerOnly || advertiserOnly) ? <input type="hidden" name="panelRole" value={workerOnly ? "worker" : "advertiser"} /> : null}
      </div>
      <div>
        <label htmlFor={id + "-subject"} className="block text-sm font-medium text-slate-800">Subject</label>
        <input id={id + "-subject"} name="subject" required minLength={5} maxLength={120} className={inputCls} />
      </div>
      <div>
        <label htmlFor={id + "-description"} className="block text-sm font-medium text-slate-800">What should Support review?</label>
        <textarea id={id + "-description"} name="description" rows={5} required minLength={20} maxLength={3000} className={inputCls} />
      </div>
      <Message state={state} />
      <SubmitButton pending="Sending request…">Send Support request</SubmitButton>
    </form>
  );
}

export function RestrictedSupportReplyForm({ ticketId }: { ticketId: string }) {
  const [state, action] = useActionState<ActionState, FormData>(replyRestrictedSupportReviewAction, IDLE);
  const id = useId();
  return (
    <form action={action} className={cardCls + " space-y-3"}>
      <input type="hidden" name="ticketId" value={ticketId} />
      <label htmlFor={id} className="block text-sm font-medium text-slate-800">Your reply</label>
      <textarea id={id} name="body" required minLength={1} maxLength={5000} rows={4} className={inputCls} />
      <Message state={state} />
      <SubmitButton pending="Sending…">Send reply</SubmitButton>
    </form>
  );
}

export function TrustAdminForm({ kind, appealId, reportId, restrictionId, reviewers = [], currentReviewerId, permissions = [] }: {
  kind: "assign-appeal" | "note-appeal" | "decide-appeal" | "assign-report" | "note-report" | "resolve-report" | "restrict-account" | "lift-restriction";
  appealId?: string;
  reportId?: string;
  restrictionId?: string;
  reviewers?: Array<{ user_id: string; username: string | null }>;
  currentReviewerId?: string | null;
  permissions?: readonly string[];
}) {
  const id = useId();
  const [state, action] = useActionState<ActionState, FormData>(adminTrustAction, IDLE);
  const isRestriction = kind === "restrict-account";
  const isLift = kind === "lift-restriction";
  const isDecision = kind === "decide-appeal";
  const isResolve = kind === "resolve-report";
  return (
    <form action={action} className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <input type="hidden" name="kind" value={kind} />
      {appealId ? <input type="hidden" name="appealId" value={appealId} /> : null}
      {reportId ? <input type="hidden" name="reportId" value={reportId} /> : null}
      {restrictionId ? <input type="hidden" name="restrictionId" value={restrictionId} /> : null}

      {kind === "assign-appeal" || kind === "assign-report" ? (
        <div>
          <label htmlFor={id + "-reviewer"} className="block text-sm font-medium text-slate-800">Assign to reviewer</label>
          <select id={id + "-reviewer"} name="reviewerId" required defaultValue={currentReviewerId ?? ""} className={inputCls}>
            <option value="" disabled>Choose a reviewer…</option>
            {reviewers.map((reviewer) => <option key={reviewer.user_id} value={reviewer.user_id}>{reviewer.username || reviewer.user_id.slice(0, 8)}</option>)}
          </select>
        </div>
      ) : null}

      {kind === "note-appeal" || kind === "note-report" ? (
        <div>
          <label htmlFor={id + "-note"} className="block text-sm font-medium text-slate-800">Internal reviewer note</label>
          <textarea id={id + "-note"} name="body" required minLength={3} maxLength={1500} rows={4} className={inputCls} />
        </div>
      ) : null}

      {isDecision || isResolve ? (
        <>
          <div>
            <label htmlFor={id + "-decision"} className="block text-sm font-medium text-slate-800">{isDecision ? "Appeal decision" : "Report outcome"}</label>
            <select id={id + "-decision"} name="decision" required defaultValue="" className={inputCls}>
              <option value="" disabled>Choose an outcome…</option>
              {isDecision ? <><option value="approve">Approve appeal</option><option value="reject">Reject appeal</option></> : <><option value="dismissed">Dismiss report</option><option value="action_taken">Record follow-up action</option></>}
            </select>
          </div>
          <div>
            <label htmlFor={id + "-reason"} className="block text-sm font-medium text-slate-800">{isDecision ? "Reason shown to the user" : "Resolution shown to the reporter"}</label>
            <textarea id={id + "-reason"} name={isDecision ? "publicReason" : "resolution"} required minLength={10} maxLength={500} rows={4} className={inputCls} />
          </div>
          <div>
            <label htmlFor={id + "-internal"} className="block text-sm font-medium text-slate-800">Optional internal note</label>
            <textarea id={id + "-internal"} name="internalNote" maxLength={1500} rows={3} className={inputCls} />
          </div>
          <label className="flex items-start gap-2 text-xs leading-5 text-slate-600"><input type="checkbox" required className="mt-0.5 h-4 w-4" />I reviewed the available evidence and confirm this human decision.</label>
        </>
      ) : null}

      {isRestriction ? (
        <>
          <div>
            <label htmlFor={id + "-username"} className="block text-sm font-medium text-slate-800">AL Task username</label>
            <input id={id + "-username"} name="username" required minLength={3} maxLength={30} className={inputCls} />
          </div>
          <div>
            <label htmlFor={id + "-level"} className="block text-sm font-medium text-slate-800">Restriction level</label>
            <select id={id + "-level"} name="level" defaultValue="restricted" className={inputCls}><option value="restricted">Restricted</option><option value="suspended">Suspended</option></select>
          </div>
          <div>
            <label htmlFor={id + "-duration"} className="block text-sm font-medium text-slate-800">Duration (days)</label>
            <select id={id + "-duration"} name="durationDays" defaultValue="7" className={inputCls}><option value="1">1 day</option><option value="3">3 days</option><option value="7">7 days</option><option value="14">14 days</option><option value="30">30 days</option><option value="60">60 days</option><option value="90">90 days</option></select>
          </div>
          <div>
            <label htmlFor={id + "-public"} className="block text-sm font-medium text-slate-800">Reason shown to the user</label>
            <textarea id={id + "-public"} name="publicReason" required minLength={10} maxLength={500} rows={3} className={inputCls} />
          </div>
          <div>
            <label htmlFor={id + "-internal"} className="block text-sm font-medium text-slate-800">Internal evidence / case notes</label>
            <textarea id={id + "-internal"} name="internalReason" maxLength={1000} rows={3} className={inputCls} />
          </div>
          {permissions.includes("users.manage") ? (
            <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3">
              <label className="flex items-start gap-2 text-sm text-amber-950"><input type="checkbox" name="permanent" value="true" className="mt-0.5 h-4 w-4" />Permanent restriction (requires Super Admin emergency/legal authority).</label>
              <label className="flex items-start gap-2 text-sm text-amber-950"><input type="checkbox" name="emergency" value="true" className="mt-0.5 h-4 w-4" />This is a documented urgent safety/legal exception.</label>
              <label htmlFor={id + "-basis"} className="block text-xs font-medium text-amber-950">Emergency or legal basis (20–500 characters)</label>
              <textarea id={id + "-basis"} name="emergencyBasis" maxLength={500} rows={3} className={inputCls} />
            </div>
          ) : null}
          <p className="text-xs leading-5 text-slate-500">A report alone is not evidence. Review the case first. Temporary restriction is limited to 1–90 days. Permanent restriction is reserved for documented urgent exceptions.</p>
        </>
      ) : null}

      {isLift ? (
        <div>
          <label htmlFor={id + "-lift"} className="block text-sm font-medium text-slate-800">Reason for lifting the restriction</label>
          <textarea id={id + "-lift"} name="reason" required minLength={5} maxLength={500} rows={3} className={inputCls} />
        </div>
      ) : null}

      <Message state={state} />
      <SubmitButton tone={(isDecision && true) || (isResolve && true) ? "neutral" : isLift ? "primary" : isRestriction ? "danger" : "primary"} pending="Saving…">
        {kind === "assign-appeal" || kind === "assign-report" ? "Assign reviewer"
          : kind === "note-appeal" || kind === "note-report" ? "Save internal note"
          : isDecision ? "Save appeal decision"
          : isResolve ? "Save report outcome"
          : isLift ? "Lift restriction"
          : "Apply account restriction"}
      </SubmitButton>
    </form>
  );
}
