"use client";

import Link from "next/link";
import { useActionState, useId } from "react";
import { IDLE, type ActionState } from "@/lib/common/core/flow";
import { Message, SubmitButton, cardCls, inputCls } from "@/components/phase06/ui";
import {
  addAppealEvidenceAction,
  adminTrustAction,
  submitAccountAppealAction,
  withdrawAccountAppealAction
} from "@/lib/trust/actions";

export function AppealSubmitForm({ type, verificationRequestId, title }: {
  type: "network_verification" | "account_restriction";
  verificationRequestId?: string;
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
      {verificationRequestId ? <input type="hidden" name="verificationRequestId" value={verificationRequestId} /> : null}
      <h3 className="font-semibold text-slate-900">{title}</h3>
      <p className="text-sm text-slate-700">Explain what happened and what you would like the reviewer to reconsider. Include accurate information only.</p>
      <label htmlFor={id + "-reason"} className="block text-sm font-medium text-slate-800">Your explanation</label>
      <textarea id={id + "-reason"} name="reason" required minLength={20} maxLength={4000} rows={5} className={inputCls} placeholder="Please explain the situation (20–4,000 characters)." />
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
        <h2 className="font-semibold text-slate-900">Add supporting evidence</h2>
        <p className="mt-1 text-sm text-slate-700">Add one PNG, JPEG or WebP image (maximum 5 MB). Images are stored privately and are visible only to you and authorised reviewers.</p>
      </div>
      <label htmlFor={id} className="block text-sm font-medium text-slate-800">Evidence image</label>
      <input id={id} name="evidence" type="file" accept="image/png,image/jpeg,image/webp" required className="block w-full text-sm text-slate-800 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm file:font-semibold" />
      <Message state={state} />
      <SubmitButton pending="Uploading evidence…">Upload evidence</SubmitButton>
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

export type TrustReviewer = { id: string; username: string };

export function TrustAdminActionForm({ kind, appealId, reviewers = [], decision }: {
  kind: "assign" | "note" | "status" | "verification_evidence" | "decide";
  appealId: string;
  reviewers?: TrustReviewer[];
  decision?: "approved" | "rejected";
}) {
  const id = useId();
  const [state, action] = useActionState<ActionState, FormData>(adminTrustAction, IDLE);
  return (
    <form action={action} className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="appealId" value={appealId} />
      {kind === "assign" ? (
        <div>
          <label htmlFor={id + "-reviewer"} className="block text-sm font-medium text-slate-800">Assign to reviewer</label>
          <select id={id + "-reviewer"} name="reviewerId" required defaultValue="" className={inputCls}>
            <option value="" disabled>Choose a reviewer…</option>
            {reviewers.map(r => <option key={r.id} value={r.id}>{r.username}</option>)}
          </select>
        </div>
      ) : null}
      {kind === "note" ? (
        <div>
          <label htmlFor={id + "-note"} className="block text-sm font-medium text-slate-800">Internal reviewer note</label>
          <textarea id={id + "-note"} name="note" rows={4} required minLength={3} maxLength={2000} className={inputCls} placeholder="This note is visible only to authorised reviewers." />
        </div>
      ) : null}
      {kind === "status" ? (
        <>
          <div>
            <label htmlFor={id + "-status"} className="block text-sm font-medium text-slate-800">Appeal status</label>
            <select id={id + "-status"} name="status" defaultValue="in_review" className={inputCls}>
              <option value="in_review">In review</option>
              <option value="waiting_for_user">Waiting for user</option>
            </select>
          </div>
          <div>
            <label htmlFor={id + "-message"} className="block text-sm font-medium text-slate-800">Message shown to the user</label>
            <textarea id={id + "-message"} name="publicMessage" rows={3} maxLength={1200} className={inputCls} placeholder="Required when waiting for the user." />
          </div>
        </>
      ) : null}
      {kind === "verification_evidence" ? (
        <>
          <p className="text-sm text-slate-700">Record only facts you directly verified from the public account. These facts are checked against the original verification requirements.</p>
          <div>
            <label htmlFor={id + "-observed"} className="block text-sm font-medium text-slate-800">Observed account identifier</label>
            <input id={id + "-observed"} name="observedIdentifier" required maxLength={200} className={inputCls} />
          </div>
          <div>
            <label htmlFor={id + "-posts"} className="block text-sm font-medium text-slate-800">Public posts / items observed</label>
            <input id={id + "-posts"} name="publicPostCount" required type="number" min={0} max={10000000} step={1} className={inputCls} />
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="flex items-center gap-2 text-sm text-slate-800"><input name="photoPresent" type="checkbox" value="yes" className="h-4 w-4" />Profile photo is present</label>
            <label className="flex items-center gap-2 text-sm text-slate-800"><input name="profilePublic" type="checkbox" value="yes" className="h-4 w-4" />Profile is public</label>
          </div>
          <label className="flex items-start gap-2 text-xs text-slate-700"><input type="checkbox" required className="mt-0.5 h-4 w-4" />I personally reviewed this account and entered truthful evidence.</label>
        </>
      ) : null}
      {kind === "decide" ? (
        <>
          <input type="hidden" name="decision" value={decision} />
          <p className="text-sm font-semibold text-slate-900">{decision === "approved" ? "Approve appeal" : "Reject appeal"}</p>
          <label htmlFor={id + "-decision"} className="block text-sm font-medium text-slate-800">Decision reason shown to the user</label>
          <textarea id={id + "-decision"} name="decisionReason" rows={4} required minLength={8} maxLength={1200} className={inputCls} />
          <label className="flex items-start gap-2 text-xs text-slate-700"><input type="checkbox" required className="mt-0.5 h-4 w-4" />I reviewed the evidence and confirm this human decision.</label>
        </>
      ) : null}
      <Message state={state} />
      <SubmitButton tone={kind === "decide" && decision === "rejected" ? "danger" : "primary"} pending="Saving review…">
        {kind === "assign" ? "Assign reviewer" : kind === "note" ? "Save internal note" : kind === "status" ? "Update status" : kind === "verification_evidence" ? "Record reviewed evidence" : decision === "approved" ? "Approve appeal" : "Reject appeal"}
      </SubmitButton>
    </form>
  );
}
