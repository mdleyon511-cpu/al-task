"use client";

import Link from "next/link";
import { useActionState, useId, useState } from "react";
import { IDLE, type ActionState } from "@/lib/common/core/flow";
import { acknowledgeRuleAction, guideAction, ruleAction, saveCategoryAction, saveGuideAction, saveRuleAction } from "@/lib/content/actions";
import { AUDIENCES, LIMITS } from "@/lib/content/core/model";
import { FieldError, Message, SubmitButton, cardCls, fieldErrors, inputCls } from "@/components/phase06/ui";
import { SafeMarkdown } from "./SafeMarkdown";

type S = ActionState<unknown>;
export type Row = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
const toLocal = (iso: unknown) => (typeof iso === "string" && iso ? new Date(iso).toISOString().slice(0, 16) : "");
const dataId = (s: S): string => (s.status === "success" ? str((s as { data?: { id?: string } }).data?.id) : "");

// ---------------------------------------------------------------- user: acknowledgement of ONE exact rule version
export function AcknowledgeForm({ versionId, acknowledgedAt, title }: { versionId: string; acknowledgedAt: string | null; title: string }) {
  const [state, action] = useActionState<S, FormData>(acknowledgeRuleAction, IDLE);
  const done = !!acknowledgedAt || state.status === "success";
  if (done) {
    return <p role="status" className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900">
      You acknowledged this version{acknowledgedAt ? ` on ${new Date(acknowledgedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}` : ""}. Thank you.</p>;
  }
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="versionId" value={versionId} />
      <Message state={state} />
      <SubmitButton pending="Saving…">I have read and acknowledge: {title}</SubmitButton>
      <p className="text-xs text-slate-600">Your acknowledgement is recorded for this exact version only. A later version will ask again.</p>
    </form>
  );
}

// ---------------------------------------------------------------- admin: guide editor with live preview
export type CategoryOpt = { id: string; name: string; published: boolean };
export function GuideForm({ guide, draft, categories, canSave }: { guide?: Row; draft?: Row; categories: CategoryOpt[]; canSave: boolean }) {
  const uid = useId();
  const [state, action] = useActionState<S, FormData>(saveGuideAction, IDLE);
  const [content, setContent] = useState(str(draft?.content));
  const [preview, setPreview] = useState(false);
  const fe = fieldErrors(state);
  const savedId = dataId(state);
  const neverPublished = !guide || guide.neverPublished === true;
  return (
    <form action={action} className={`${cardCls} space-y-4`}>
      {guide ? <><input type="hidden" name="id" value={str(guide.id)} /><input type="hidden" name="revision" value={str(guide.revision)} /></> : null}
      <Message state={state} />
      {savedId && !guide ? <p className="text-sm"><Link className="font-semibold text-indigo-700 underline" href={`/admin/guides/${savedId}`}>Open the saved draft</Link></p> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor={`${uid}-ti`} className="text-sm font-medium text-slate-800">Title *</label>
          <input id={`${uid}-ti`} name="title" required minLength={LIMITS.titleMin} maxLength={LIMITS.guideTitleMax} defaultValue={str(draft?.title)} aria-invalid={!!fe.title} aria-describedby={`${uid}-ti-e`} className={inputCls} />
          <FieldError id={`${uid}-ti-e`} text={fe.title} />
        </div>
        <div>
          <label htmlFor={`${uid}-sl`} className="text-sm font-medium text-slate-800">Slug (web address) *</label>
          {neverPublished
            ? <input id={`${uid}-sl`} name="slug" required maxLength={LIMITS.slugMax} defaultValue={str(guide?.slug)} pattern="[a-z0-9]+(-[a-z0-9]+)*" aria-invalid={!!fe.slug} aria-describedby={`${uid}-sl-e`} className={`${inputCls} font-mono`} />
            : <><input type="hidden" name="slug" value={str(guide?.slug)} /><p className={`${inputCls} bg-slate-50 font-mono`}>{str(guide?.slug)}</p></>}
          <FieldError id={`${uid}-sl-e`} text={fe.slug} />
          <p className="mt-1 text-xs text-slate-600">{neverPublished ? "Lowercase letters, digits and hyphens. It cannot be changed after the first publication." : "The web address is locked because the guide was already published."}</p>
        </div>
        <div>
          <label htmlFor={`${uid}-ca`} className="text-sm font-medium text-slate-800">Category *</label>
          <select id={`${uid}-ca`} name="categoryId" required defaultValue={str(draft?.category_id ?? guide?.categoryId)} aria-invalid={!!fe.categoryId} className={inputCls}>
            <option value="" disabled>Choose…</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}{c.published ? "" : " (unpublished)"}</option>)}
          </select>
          <FieldError id={`${uid}-ca-e`} text={fe.categoryId} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor={`${uid}-ki`} className="text-sm font-medium text-slate-800">Type</label>
            <select id={`${uid}-ki`} name="kind" defaultValue={str(draft?.kind) || "guide"} className={inputCls}><option value="guide">Guide</option><option value="faq">FAQ entry</option></select>
          </div>
          <div>
            <label htmlFor={`${uid}-au`} className="text-sm font-medium text-slate-800">Audience</label>
            <select id={`${uid}-au`} name="audience" defaultValue={str(draft?.audience) || "all"} className={inputCls}>{AUDIENCES.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select>
          </div>
        </div>
      </div>
      <div>
        <label htmlFor={`${uid}-su`} className="text-sm font-medium text-slate-800">Summary (guides: 10–300 characters; FAQ: optional)</label>
        <input id={`${uid}-su`} name="summary" maxLength={LIMITS.summaryMax} defaultValue={str(draft?.summary)} aria-invalid={!!fe.summary} aria-describedby={`${uid}-su-e`} className={inputCls} />
        <FieldError id={`${uid}-su-e`} text={fe.summary} />
      </div>
      <div>
        <div className="flex items-center justify-between">
          <label htmlFor={`${uid}-co`} className="text-sm font-medium text-slate-800">Content * (Markdown: ## headings, lists, **bold**, [links](https://…))</label>
          <button type="button" onClick={() => setPreview((p) => !p)} aria-pressed={preview} className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">{preview ? "Edit" : "Preview"}</button>
        </div>
        <textarea id={`${uid}-co`} name="content" required rows={16} maxLength={LIMITS.guideContentMax} value={content} onChange={(e) => setContent(e.target.value)} hidden={preview}
          aria-invalid={!!fe.content} aria-describedby={`${uid}-co-e`} className={`${inputCls} font-mono`} />
        {preview ? <div className="mt-1 min-h-40 rounded-lg border border-slate-300 bg-white p-4" aria-live="polite"><SafeMarkdown source={content} /></div> : null}
        <FieldError id={`${uid}-co-e`} text={fe.content} />
        <p className="mt-1 text-xs text-slate-600">HTML is not allowed and is rejected. The preview shows exactly what users will see.</p>
      </div>
      <div>
        <label htmlFor={`${uid}-no`} className="text-sm font-medium text-slate-800">Change note (optional, shown in version history)</label>
        <input id={`${uid}-no`} name="changeNote" maxLength={LIMITS.noteMax} defaultValue={str(draft?.change_note)} aria-describedby={`${uid}-no-e`} className={inputCls} />
        <FieldError id={`${uid}-no-e`} text={fe.changeNote} />
      </div>
      {canSave ? <SubmitButton pending="Saving…">Save draft</SubmitButton> : <p className="text-sm text-slate-700">You do not have permission to edit guides.</p>}
    </form>
  );
}

/** One action with an explicit confirmation checkbox where the action changes what users see. */
export function GuideControl({ id, kind, label, tone = "neutral", confirm, revision, versionId }: { id: string; kind: "publish" | "discard" | "archive" | "restore" | "restore_version"; label: string; tone?: "primary" | "danger" | "neutral"; confirm?: string; revision?: unknown; versionId?: string }) {
  const uid = useId();
  const [state, action] = useActionState<S, FormData>(guideAction, IDLE);
  const fe = fieldErrors(state);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="id" value={id} /><input type="hidden" name="kind" value={kind} />
      {revision !== undefined ? <input type="hidden" name="revision" value={str(revision)} /> : null}
      {versionId ? <input type="hidden" name="versionId" value={versionId} /> : null}
      <Message state={state} />
      {confirm ? <div><label className="flex items-start gap-2 text-xs text-slate-800"><input id={`${uid}-c`} type="checkbox" name="confirm" required aria-describedby={`${uid}-c-e`} className="mt-0.5" /> <span>{confirm}</span></label><FieldError id={`${uid}-c-e`} text={fe.confirm} /></div> : null}
      <SubmitButton tone={tone} pending="Working…">{label}</SubmitButton>
    </form>
  );
}

export function CategoryForm({ c }: { c?: Row }) {
  const uid = useId();
  const [state, action] = useActionState<S, FormData>(saveCategoryAction, IDLE);
  const fe = fieldErrors(state);
  return (
    <form action={action} className={`${cardCls} space-y-3`}>
      {c ? <input type="hidden" name="id" value={str(c.id)} /> : null}
      <Message state={state} />
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label htmlFor={`${uid}-n`} className="text-sm font-medium text-slate-800">Name *</label><input id={`${uid}-n`} name="name" required maxLength={LIMITS.nameMax} defaultValue={str(c?.name)} aria-invalid={!!fe.name} aria-describedby={`${uid}-n-e`} className={inputCls} /><FieldError id={`${uid}-n-e`} text={fe.name} /></div>
        <div><label htmlFor={`${uid}-s`} className="text-sm font-medium text-slate-800">Slug *</label><input id={`${uid}-s`} name="slug" required maxLength={LIMITS.slugMax} defaultValue={str(c?.slug)} aria-invalid={!!fe.slug} aria-describedby={`${uid}-s-e`} className={`${inputCls} font-mono`} /><FieldError id={`${uid}-s-e`} text={fe.slug} /></div>
      </div>
      <div><label htmlFor={`${uid}-d`} className="text-sm font-medium text-slate-800">Description</label><input id={`${uid}-d`} name="description" maxLength={LIMITS.descriptionMax} defaultValue={str(c?.description)} aria-describedby={`${uid}-d-e`} className={inputCls} /><FieldError id={`${uid}-d-e`} text={fe.description} /></div>
      <div className="flex flex-wrap items-end gap-4">
        <div><label htmlFor={`${uid}-o`} className="text-sm font-medium text-slate-800">Order</label><input id={`${uid}-o`} name="sortOrder" inputMode="numeric" defaultValue={str(c?.sort_order ?? 0)} aria-describedby={`${uid}-o-e`} className={`${inputCls} w-28`} /><FieldError id={`${uid}-o-e`} text={fe.sortOrder} /></div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="published" defaultChecked={c?.is_published === true} /> Visible to users</label>
        <SubmitButton pending="Saving…">{c ? "Save category" : "Add category"}</SubmitButton>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- admin: rules
export function RuleForm({ rule, draft, current }: { rule?: Row; draft?: Row; current?: Row }) {
  const uid = useId();
  const [state, action] = useActionState<S, FormData>(saveRuleAction, IDLE);
  const [content, setContent] = useState(str(draft?.content ?? current?.content));
  const [preview, setPreview] = useState(false);
  const fe = fieldErrors(state);
  const ruleId = state.status === "success" ? str((state as { data?: { ruleId?: string } }).data?.ruleId) : "";
  return (
    <form action={action} className={`${cardCls} space-y-4`}>
      {rule ? <input type="hidden" name="ruleId" value={str(rule.id)} /> : null}
      {draft ? <input type="hidden" name="revision" value={str(draft.revision)} /> : null}
      <Message state={state} />
      {ruleId && !rule ? <p className="text-sm"><Link className="font-semibold text-indigo-700 underline" href={`/admin/al-task-rules/${ruleId}`}>Open the saved draft</Link></p> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <div><label htmlFor={`${uid}-t`} className="text-sm font-medium text-slate-800">Title *</label><input id={`${uid}-t`} name="title" required minLength={LIMITS.titleMin} maxLength={LIMITS.ruleTitleMax} defaultValue={str(draft?.title ?? current?.title ?? rule?.title)} aria-invalid={!!fe.title} aria-describedby={`${uid}-t-e`} className={inputCls} /><FieldError id={`${uid}-t-e`} text={fe.title} /></div>
        {rule ? <input type="hidden" name="slug" value={str(rule.slug)} />
          : <div><label htmlFor={`${uid}-s`} className="text-sm font-medium text-slate-800">Slug *</label><input id={`${uid}-s`} name="slug" required maxLength={LIMITS.slugMax} pattern="[a-z0-9]+(-[a-z0-9]+)*" aria-invalid={!!fe.slug} aria-describedby={`${uid}-s-e`} className={`${inputCls} font-mono`} /><FieldError id={`${uid}-s-e`} text={fe.slug} /></div>}
      </div>
      <div>
        <div className="flex items-center justify-between">
          <label htmlFor={`${uid}-c`} className="text-sm font-medium text-slate-800">Rule text * (Markdown)</label>
          <button type="button" onClick={() => setPreview((p) => !p)} aria-pressed={preview} className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">{preview ? "Edit" : "Preview"}</button>
        </div>
        <textarea id={`${uid}-c`} name="content" required rows={18} maxLength={LIMITS.ruleContentMax} value={content} onChange={(e) => setContent(e.target.value)} hidden={preview} aria-invalid={!!fe.content} aria-describedby={`${uid}-c-e`} className={`${inputCls} font-mono`} />
        {preview ? <div className="mt-1 min-h-40 rounded-lg border border-slate-300 bg-white p-4" aria-live="polite"><SafeMarkdown source={content} /></div> : null}
        <FieldError id={`${uid}-c-e`} text={fe.content} />
      </div>
      <div>
        <label htmlFor={`${uid}-cs`} className="text-sm font-medium text-slate-800">What changed{rule ? " *" : " (optional for the first version)"}</label>
        <input id={`${uid}-cs`} name="changeSummary" maxLength={LIMITS.changeSummaryMax} defaultValue={str(draft?.change_summary)} aria-invalid={!!fe.changeSummary} aria-describedby={`${uid}-cs-e`} className={inputCls} />
        <FieldError id={`${uid}-cs-e`} text={fe.changeSummary} />
        <p className="mt-1 text-xs text-slate-600">Shown to users in the version history and in the important-change notification.</p>
      </div>
      <div>
        <label htmlFor={`${uid}-reason`} className="text-sm font-medium text-slate-800">Reason for this change *</label>
        <textarea id={`${uid}-reason`} name="changeReason" required minLength={LIMITS.changeReasonMin} maxLength={LIMITS.changeReasonMax} rows={3} aria-invalid={!!fe.changeReason} aria-describedby={`${uid}-reason-e`} className={inputCls} placeholder="Explain why this rule change is needed." />
        <FieldError id={`${uid}-reason-e`} text={fe.changeReason} />
        <p className="mt-1 text-xs text-slate-600">Internal audit record only. This is separate from the public “What changed” summary.</p>
      </div>
      <div className="flex flex-wrap items-end gap-6">
        <div><label htmlFor={`${uid}-e`} className="text-sm font-medium text-slate-800">Effective from (UTC, optional)</label><input id={`${uid}-e`} name="effectiveAt" type="datetime-local" defaultValue={toLocal(draft?.effective_at)} aria-describedby={`${uid}-e-e`} className={inputCls} /><FieldError id={`${uid}-e-e`} text={fe.effectiveAt} /><p className="mt-1 text-xs text-slate-600">Empty = effective as soon as it is published.</p></div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="important" defaultChecked={draft?.is_important === true} /> Important change: notify all users when published</label>
      </div>
      <SubmitButton pending="Saving…">Save draft</SubmitButton>
    </form>
  );
}

export function RuleControl({ versionId, kind, label, tone = "neutral", confirm, revision, withDate, effectiveAt }: { versionId: string; kind: "publish" | "discard"; label: string; tone?: "primary" | "danger" | "neutral"; confirm: string; revision?: unknown; withDate?: boolean; effectiveAt?: unknown }) {
  const uid = useId();
  const [state, action] = useActionState<S, FormData>(ruleAction, IDLE);
  const fe = fieldErrors(state);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="versionId" value={versionId} /><input type="hidden" name="kind" value={kind} />
      {revision !== undefined ? <input type="hidden" name="revision" value={str(revision)} /> : null}
      <Message state={state} />
      {withDate ? <div><label htmlFor={`${uid}-d`} className="text-xs font-medium text-slate-800">Effective from (UTC)</label><input id={`${uid}-d`} name="effectiveAt" type="datetime-local" defaultValue={toLocal(effectiveAt)} aria-describedby={`${uid}-d-e`} className={inputCls} /><FieldError id={`${uid}-d-e`} text={fe.effectiveAt} /></div> : null}
      <div><label htmlFor={`${uid}-reason`} className="text-xs font-medium text-slate-800">Reason for this action *</label><textarea id={`${uid}-reason`} name="changeReason" required minLength={LIMITS.changeReasonMin} maxLength={LIMITS.changeReasonMax} rows={3} aria-invalid={!!fe.changeReason} aria-describedby={`${uid}-reason-e`} className={inputCls} placeholder="Explain why you are publishing or discarding this draft." /><FieldError id={`${uid}-reason-e`} text={fe.changeReason} /></div>
      <div><label className="flex items-start gap-2 text-xs text-slate-800"><input type="checkbox" name="confirm" required aria-describedby={`${uid}-c-e`} className="mt-0.5" /> <span>{confirm}</span></label><FieldError id={`${uid}-c-e`} text={fe.confirm} /></div>
      <SubmitButton tone={tone} pending="Working…">{label}</SubmitButton>
    </form>
  );
}
