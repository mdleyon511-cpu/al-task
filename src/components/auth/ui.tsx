"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";

// Central class strings: re-theme the auth screens here. They use neutral
// Tailwind utilities because the Phase 01 design tokens were not available when
// this patch was written.
export const inputClass =
  "block w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-base text-slate-900 shadow-sm placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600/30 disabled:opacity-60 aria-[invalid=true]:border-red-600";
export const buttonClass =
  "inline-flex w-full items-center justify-center rounded-lg bg-indigo-600 px-4 py-2.5 text-base font-semibold text-white shadow-sm hover:bg-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60";
export const linkClass = "font-medium text-indigo-700 underline-offset-2 hover:underline focus-visible:underline";

export function Alert({ kind, children }: { kind: "error" | "success" | "info"; children: ReactNode }) {
  const alertRef = useRef<HTMLDivElement>(null);
  const tone =
    kind === "error"
      ? "border-red-300 bg-red-50 text-red-900"
      : kind === "success"
        ? "border-green-300 bg-green-50 text-green-900"
        : "border-sky-300 bg-sky-50 text-sky-900";

  useEffect(() => {
    if (kind !== "error") return;
    const form = alertRef.current?.closest("form");
    const firstInvalid = form?.querySelector<HTMLElement>('[aria-invalid="true"]:not([disabled])');
    if (!firstInvalid) return;
    firstInvalid.focus();
    firstInvalid.scrollIntoView({ block: "center", behavior: "auto" });
  }, [kind, children]);

  return (
    <div ref={alertRef} role={kind === "error" ? "alert" : "status"} aria-atomic="true" className={`rounded-lg border px-3 py-2 text-sm ${tone}`}>
      {children}
    </div>
  );
}

export function Field({
  label, name, error, hint, children,
}: { label: string; name: string; error?: string; hint?: string; children: (p: { id: string; describedBy?: string; invalid: boolean }) => ReactNode }) {
  const id = useId();
  const fid = `${id}-${name}`;
  const describedBy = [hint ? `${fid}-hint` : null, error ? `${fid}-err` : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className="space-y-1.5">
      <label htmlFor={fid} className="block text-sm font-medium text-slate-800">{label}</label>
      {children({ id: fid, describedBy, invalid: !!error })}
      {hint ? <p id={`${fid}-hint`} className="text-xs text-slate-600">{hint}</p> : null}
      {error ? <p id={`${fid}-err`} aria-live="polite" aria-atomic="true" className="text-sm text-red-700">{error}</p> : null}
    </div>
  );
}

export function SubmitButton({ children, pendingLabel }: { children: ReactNode; pendingLabel: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={buttonClass} disabled={pending} aria-disabled={pending}>
      {pending ? pendingLabel : children}
    </button>
  );
}

export function PasswordInput({
  id, name, autoComplete, describedBy, invalid, required = true,
}: { id: string; name: string; autoComplete: string; describedBy?: string; invalid: boolean; required?: boolean }) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input
        id={id} name={name} type={show ? "text" : "password"} autoComplete={autoComplete}
        required={required} aria-invalid={invalid} aria-describedby={describedBy}
        className={`${inputClass} pr-16`} spellCheck={false} autoCapitalize="none"
      />
      <button
        type="button" onClick={() => setShow((s) => !s)} aria-pressed={show}
        aria-label={show ? "Hide password" : "Show password"}
        className="absolute inset-y-0 right-0 px-3 text-sm font-medium text-slate-700 hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 rounded-r-lg"
      >
        {show ? "Hide" : "Show"}
      </button>
    </div>
  );
}

/** Fetches a server-issued arithmetic question. The answer never reaches the browser. */
export function CaptchaField({ refreshSignal, error }: { refreshSignal: unknown; error?: string }) {
  const [question, setQuestion] = useState<string | null>(null);
  const [serial, setSerial] = useState(0); // changes on every fresh challenge -> input remounts empty
  const [failed, setFailed] = useState(false);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let alive = true;
    fetch("/api/captcha", { cache: "no-store", credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("captcha"))))
      .then((j: { question?: string }) => {
        if (!alive) return;
        setQuestion(j.question ?? null);
        setSerial((n) => n + 1);
        setFailed(!j.question);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [refreshSignal, nonce]);

  return (
    <Field label={question ? `Security question: ${question}` : "Security question"} name="captcha" error={error}
      hint={failed ? "Could not load the question. Use “New question”." : undefined}>
      {({ id, describedBy, invalid }) => (
        <div className="flex gap-2">
          <input key={serial} id={id} name="captcha" inputMode="numeric" autoComplete="off" required pattern="-?[0-9]{1,4}"
            aria-invalid={invalid} aria-describedby={describedBy} className={inputClass} placeholder="Your answer" />
          <button type="button" onClick={() => { setQuestion(null); setNonce((n) => n + 1); }}
            className="shrink-0 rounded-lg border border-slate-300 px-3 text-sm font-medium text-slate-800 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">
            New question
          </button>
        </div>
      )}
    </Field>
  );
}

/**
 * Countdown. Mount it with `key={response.stamp}` so each new server response
 * restarts it from `seconds`; no state is updated during render.
 */
export function Cooldown({ seconds, children }: { seconds: number | undefined; children: (left: number) => ReactNode }) {
  const [left, setLeft] = useState(seconds ?? 0);
  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => setLeft((l) => l - 1), 1000);
    return () => clearTimeout(t);
  }, [left]);
  return <>{children(left)}</>;
}
