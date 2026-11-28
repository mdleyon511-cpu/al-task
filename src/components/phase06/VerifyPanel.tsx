"use client";

import { useActionState, useId } from "react";
import { startVerificationAction, submitScreenshotAction } from "@/lib/verification/actions";
import { IDLE, type StartState, type SubmitState } from "@/lib/verification/core/pipeline";
import { Message, SubmitButton, cardCls, inputCls } from "./ui";

export function VerifyPanel({ accountId, networkName, accountLabel, attemptsRemaining, inManualReview, codeFormatHint, manualOnly }: {
  accountId: string; networkName: string; accountLabel: string; attemptsRemaining: number; inManualReview: boolean; codeFormatHint: string; manualOnly: boolean;
}) {
  const uid = useId();
  const [start, startAction] = useActionState<StartState, FormData>(startVerificationAction, IDLE);
  const [shot, shotAction] = useActionState<SubmitState, FormData>(submitScreenshotAction, IDLE);
  const remaining = start.status === "code" ? start.attemptsRemaining : shot.status === "retry" ? (shot.attemptsRemaining ?? attemptsRemaining) : attemptsRemaining;
  const done = inManualReview || shot.status === "verified" || shot.status === "manual_review";

  if (done) {
    return (
      <section className={cardCls} aria-label="Verification status">
        <Message state={shot.status === "idle" ? { status: "manual_review", message: "This account is waiting for manual review by our team. You do not need to do anything else." } : shot} />
      </section>
    );
  }
  return (
    <div className="space-y-5">
      <section className={cardCls} aria-labelledby={`${uid}-s1`}>
        <h2 id={`${uid}-s1`} className="text-base font-bold text-slate-900">Step 1 — Get your code</h2>
        <p className="mt-1 text-sm text-slate-700">Put the code in the <strong>bio / description</strong> of your public {networkName} profile ({accountLabel}). {codeFormatHint}</p>
        <form action={startAction} className="mt-3 space-y-3">
          <input type="hidden" name="accountId" value={accountId} />
          <Message state={start.status === "code" ? { status: "idle" } : start} />
          <SubmitButton pending="Creating code…">{start.status === "code" ? "Get a new code" : "Get my code"}</SubmitButton>
        </form>
        {start.status === "code" ? (
          <div className="mt-4 rounded-xl border border-indigo-200 bg-indigo-50 p-4" role="status">
            <p className="text-xs font-semibold uppercase tracking-wide text-indigo-900">Your code (shown only now)</p>
            <p className="mt-1 select-all font-mono text-xl font-bold tracking-wider text-indigo-950">{start.code}</p>
            <p className="mt-2 text-xs text-indigo-900">Valid until {new Date(start.expiresAt).toLocaleString()}. If you leave this page, get a new code. AL Task stores only a one-way hash of it.</p>
          </div>
        ) : null}
      </section>

      <section className={cardCls} aria-labelledby={`${uid}-s2`}>
        <h2 id={`${uid}-s2`} className="text-base font-bold text-slate-900">Step 2 — Upload a screenshot</h2>
        <p className="mt-1 text-sm text-slate-700">Take a screenshot that clearly shows your profile name and the bio with the code. {manualOnly
          ? `${networkName} cannot be checked automatically, so our team reviews your screenshot manually.`
          : `We check the public ${networkName} profile automatically. You have ${remaining} automatic ${remaining === 1 ? "attempt" : "attempts"} left; after 3 unsuccessful attempts the account goes to manual review.`}</p>
        <form action={shotAction} className="mt-3 space-y-3">
          <input type="hidden" name="accountId" value={accountId} />
          <Message state={shot} />
          <div>
            <label htmlFor={`${uid}-f`} className="text-sm font-medium text-slate-800">Screenshot</label>
            <input id={`${uid}-f`} name="screenshot" type="file" accept="image/png,image/jpeg,image/webp" required className={inputCls} />
            <p className="mt-1 text-xs text-slate-600">PNG, JPEG or WebP, 200–8000 px, up to 5 MB. It is stored privately and only AL Task reviewers can see it. Never include passwords, login codes or cookies.</p>
          </div>
          <SubmitButton pending="Checking…">Upload and verify</SubmitButton>
        </form>
      </section>
    </div>
  );
}
