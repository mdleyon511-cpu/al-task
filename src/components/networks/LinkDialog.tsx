"use client";

import { useActionState, useEffect, useId, useState, type FormEvent } from "react";
import { useFormStatus } from "react-dom";
import { linkAccountAction } from "@/lib/networks/actions";
import { getNetwork, supportsProfileUrl } from "@/lib/networks/core/catalog";
import { IDLE, type ActionState } from "@/lib/networks/core/flows";
import { validateSubmission, type FieldErrors } from "@/lib/networks/core/validation";
import { Modal } from "./Modal";
import { NetworkLogo } from "./NetworkLogo";

const input = "mt-1 block w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600";

function Submit() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} aria-disabled={pending} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60">
      {pending ? "Submitting…" : "Submit account"}
    </button>
  );
}

export function LinkDialog({ slug, minPublicPosts, onClose, onDone }: { slug: string; minPublicPosts: number | null; onClose: () => void; onDone: (message: string) => void }) {
  const net = getNetwork(slug);
  const uid = useId();
  const [state, formAction] = useActionState<ActionState, FormData>(linkAccountAction, IDLE);
  const [clientErrors, setClientErrors] = useState<FieldErrors | null>(null);
  const [values, setValues] = useState({ username: "", url: "", confirmPhoto: false, confirmPublic: false });

  useEffect(() => { if (state.status === "success") onDone(state.message); }, [state, onDone]);
  if (!net) return null;

  const errors: FieldErrors = clientErrors ?? (state.status === "error" ? state.fieldErrors ?? {} : {});
  const formError = !clientErrors && state.status === "error" ? state.message : null;
  const showUrl = supportsProfileUrl(net);
  const titleId = `${uid}-title`;
  const err = (k: keyof FieldErrors) => (errors[k] ? `${uid}-${k}-err` : undefined);

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    const r = validateSubmission({ networkSlug: slug, username: values.username, url: values.url, confirmPhoto: values.confirmPhoto, confirmPublic: values.confirmPublic });
    if (!r.ok) { e.preventDefault(); setClientErrors(r.errors); } else setClientErrors(null);
  }

  return (
    <Modal titleId={titleId} onClose={onClose} fallbackFocusId="accounts-search">
      <div className="flex items-center gap-3">
        <NetworkLogo src={net.logo} name={net.name} />
        <div className="min-w-0">
          <h2 id={titleId} className="text-lg font-bold text-slate-900">Add {net.name} account</h2>
          <p className="text-sm text-slate-600">One account per network.</p>
        </div>
      </div>

      <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-800">
        <p className="font-semibold">Before you submit</p>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          <li>Enter only the <strong>public</strong> username or profile link of an account you own.</li>
          <li>The profile needs a profile photo and must be public{minPublicPosts && minPublicPosts > 0 ? `, with at least ${minPublicPosts} public posts` : ""}.</li>
          <li>AL Task <strong>never</strong> asks for your password, login codes, recovery codes or cookies. Do not enter them anywhere.</li>
          <li>A link alone is not proof of ownership: your account is checked after you submit it.</li>
        </ul>
      </div>

      <form action={formAction} onSubmit={onSubmit} noValidate className="mt-4 space-y-4">
        <input type="hidden" name="networkSlug" value={slug} />
        {formError ? <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">{formError}</p> : null}
        {clientErrors ? <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">Please correct the highlighted fields.</p> : null}

        <div>
          <label htmlFor={`${uid}-username`} className="text-sm font-medium text-slate-800">Username</label>
          <input id={`${uid}-username`} name="username" type="text" data-autofocus autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={100}
            value={values.username} onChange={(e) => setValues({ ...values, username: e.target.value })}
            placeholder={net.usernamePlaceholder} aria-invalid={errors.username ? true : undefined} aria-describedby={[`${uid}-username-hint`, err("username")].filter(Boolean).join(" ")}
            className={`${input} ${errors.username ? "border-red-500" : "border-slate-300"}`} />
          <p id={`${uid}-username-hint`} className="mt-1 text-xs text-slate-600">{net.usernameHint}</p>
          {errors.username ? <p id={err("username")} className="mt-1 text-sm text-red-800">{errors.username}</p> : null}
        </div>

        {showUrl ? (
          <div>
            <label htmlFor={`${uid}-url`} className="text-sm font-medium text-slate-800">Public profile link <span className="font-normal text-slate-600">(optional if you entered a username)</span></label>
            <input id={`${uid}-url`} name="url" type="url" inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={2048}
              value={values.url} onChange={(e) => setValues({ ...values, url: e.target.value })}
              placeholder={net.urlPlaceholder} aria-invalid={errors.url ? true : undefined} aria-describedby={err("url")}
              className={`${input} ${errors.url ? "border-red-500" : "border-slate-300"}`} />
            {errors.url ? <p id={err("url")} className="mt-1 text-sm text-red-800">{errors.url}</p> : null}
          </div>
        ) : <p className="text-sm text-slate-600">{net.name} has no public profile link, so only the username is needed.</p>}

        <fieldset aria-describedby={err("confirm")} className="space-y-2">
          <legend className="text-sm font-medium text-slate-800">Please confirm</legend>
          <label className="flex items-start gap-2 text-sm text-slate-800">
            <input type="checkbox" name="confirmPhoto" checked={values.confirmPhoto} onChange={(e) => setValues({ ...values, confirmPhoto: e.target.checked })} className="mt-0.5 h-4 w-4 rounded border-slate-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600" />
            <span>This account has a profile photo.</span>
          </label>
          <label className="flex items-start gap-2 text-sm text-slate-800">
            <input type="checkbox" name="confirmPublic" checked={values.confirmPublic} onChange={(e) => setValues({ ...values, confirmPublic: e.target.checked })} className="mt-0.5 h-4 w-4 rounded border-slate-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600" />
            <span>This profile is public.</span>
          </label>
          {errors.confirm ? <p id={err("confirm")} className="text-sm text-red-800">{errors.confirm}</p> : null}
        </fieldset>

        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">Cancel</button>
          <Submit />
        </div>
      </form>
    </Modal>
  );
}
