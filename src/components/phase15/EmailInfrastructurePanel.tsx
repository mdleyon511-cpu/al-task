import Link from "next/link";
import type { SmtpPublicStatus } from "@/lib/email/core/config";
import { SmtpTestButton } from "./SmtpTestButton";

function maskEmail(value: string): string {
  const parts = value.split("@");
  const name = parts[0];
  const domain = parts[1];
  if (!name || !domain) return "your verified address";
  return name.slice(0, 1) + (name.length > 1 ? "•••" : "") + "@" + domain;
}
function EnvList({ values, tone }: { values: string[]; tone: "amber" | "rose" }) {
  if (values.length === 0) return null;
  const style = tone === "rose" ? "border-rose-200 bg-rose-50 text-rose-800" : "border-amber-200 bg-amber-50 text-amber-900";
  return <div className="mt-3 flex flex-wrap gap-2">{values.map((value) => <code key={value} className={"rounded-lg border px-2.5 py-1 text-xs font-semibold " + style}>{value}</code>)}</div>;
}

export function EmailInfrastructurePanel({ status, adminEmail }: { status: SmtpPublicStatus; adminEmail: string }) {
  const ready = status.configured;
  const readyBadge = "border-emerald-300/30 bg-emerald-300/10 text-emerald-100";
  const pendingBadge = "border-amber-300/30 bg-amber-300/10 text-amber-100";
  return (
    <div className="mt-5 space-y-5">
      <section className="relative overflow-hidden rounded-3xl border border-slate-800 bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950 p-6 text-white shadow-sm sm:p-8">
        <div aria-hidden="true" className="pointer-events-none absolute -right-12 -top-20 h-64 w-64 rounded-full border border-indigo-300/10" />
        <div aria-hidden="true" className="pointer-events-none absolute -right-2 -top-10 h-44 w-44 rounded-full border border-indigo-300/10" />
        <div className="relative">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-[11px] font-bold uppercase tracking-[0.22em] text-indigo-200">Mail delivery · Phase 15.1</span>
            <span className={"inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold " + (ready ? readyBadge : pendingBadge)}>
              <span className={"h-2 w-2 rounded-full " + (ready ? "bg-emerald-300" : "bg-amber-300")} />
              {ready ? "Credentials ready" : "Setup required"}
            </span>
          </div>
          <div className="mt-5 flex items-start gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-white/10 bg-white/10">
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-6 w-6 text-indigo-100">
                <path d="m3 6 9 7 9-7M4.5 5h15A1.5 1.5 0 0 1 21 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5v-11A1.5 1.5 0 0 1 4.5 5Z" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </div>
            <div>
              <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">Email infrastructure</h2>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-300">A private, server-side SMTP connection for AL Task platform messages. Provider credentials stay in deployment secrets and are never stored in the database or sent to the browser.</p>
            </div>
          </div>
          <div className="mt-7 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-2xl border border-white/10 bg-white/[0.06] p-4"><p className="text-xs text-slate-400">SMTP host</p><p className="mt-1 break-all text-sm font-semibold text-white">{status.host ?? "Not configured"}</p></div>
            <div className="rounded-2xl border border-white/10 bg-white/[0.06] p-4"><p className="text-xs text-slate-400">Connection</p><p className="mt-1 text-sm font-semibold text-white">{status.port ? String(status.port) + (status.port === 465 ? " · Implicit TLS" : " · STARTTLS required") : "TLS configuration pending"}</p></div>
            <div className="rounded-2xl border border-white/10 bg-white/[0.06] p-4"><p className="text-xs text-slate-400">Sender identity</p><p className="mt-1 break-all text-sm font-semibold text-white">{status.fromEmail ?? "Not configured"}</p>{status.fromName ? <p className="mt-1 text-xs text-slate-300">{status.fromName}</p> : null}</div>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.3fr)_minmax(300px,0.7fr)]">
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-indigo-700">Connection setup</p><h3 className="mt-1 text-lg font-semibold text-slate-950">Server environment</h3><p className="mt-1 text-sm leading-6 text-slate-600">Add these values in your deployment platform’s server-side environment settings, then redeploy. Do not add the password to source control.</p></div>
            <span className="rounded-xl bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-800">Server only</span>
          </div>
          <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {[
              ["SMTP_HOST", "Your provider's SMTP hostname"],
              ["SMTP_PORT", "465 or 587 only"],
              ["SMTP_USER", "SMTP login username"],
              ["SMTP_PASSWORD", "Provider-generated SMTP password"],
              ["SMTP_FROM_EMAIL", "Verified sender address"],
              ["SMTP_FROM_NAME", "AL Task"],
            ].map(([name, hint]) => <div key={name} className="rounded-xl border border-slate-200 bg-slate-50/80 p-3"><code className="text-xs font-bold text-slate-900">{name}</code><p className="mt-1 text-xs text-slate-500">{hint}</p></div>)}
          </div>
          {status.missing.length ? <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4"><p className="text-sm font-semibold text-amber-950">Waiting for required settings</p><p className="mt-1 text-xs leading-5 text-amber-900">These variable names are not present in the server environment. Their values are never read into this page.</p><EnvList values={status.missing} tone="amber" /></div> : null}
          {status.invalid.length ? <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-4"><p className="text-sm font-semibold text-rose-950">Some settings need correction</p><p className="mt-1 text-xs leading-5 text-rose-900">Check the format of these values in your deployment environment.</p><EnvList values={status.invalid} tone="rose" /></div> : null}
          {ready ? <div className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4"><div className="flex items-center gap-2 text-sm font-semibold text-emerald-950"><span className="h-2 w-2 rounded-full bg-emerald-500" />All required environment values are present</div><p className="mt-1 text-xs leading-5 text-emerald-900">The server can now attempt TLS negotiation, authentication and a controlled test send. This status checks configuration format only; it does not claim that the provider is reachable.</p><div className="mt-4"><SmtpTestButton recipientLabel={maskEmail(adminEmail)} /></div></div> : null}
        </section>

        <div className="space-y-5">
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-indigo-700">Security controls</p><h3 className="mt-1 text-lg font-semibold text-slate-950">Built into the connection</h3>
            <ul className="mt-4 space-y-3 text-sm text-slate-700">
              {[
                "SMTP secrets are read only by server-side code.",
                "Only TLS ports 465 and 587 are accepted.",
                "TLS 1.2 or newer and certificate checks are enforced.",
                "The test recipient is the signed-in verified Admin.",
                "Database-enforced five-minute cooldown per Admin.",
                "Provider errors and credentials are not returned to the browser.",
              ].map((item) => <li key={item} className="flex gap-2.5"><span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-emerald-700"><svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="h-3.5 w-3.5"><path d="m4 10 4 4 8-8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg></span><span className="leading-5">{item}</span></li>)}
            </ul>
          </section>
          <section className="rounded-2xl border border-indigo-100 bg-indigo-50/70 p-5">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-indigo-800">Separate configuration</p><h3 className="mt-1 text-base font-semibold text-slate-950">Supabase Auth email</h3>
            <p className="mt-2 text-sm leading-6 text-slate-700">Signup confirmation, resend confirmation and password reset messages are sent by Supabase Auth. This app SMTP connection does not change those project-level Auth settings.</p>
            <Link href="https://supabase.com/docs/guides/auth/auth-smtp" target="_blank" rel="noreferrer" className="mt-3 inline-flex items-center gap-1 text-sm font-semibold text-indigo-800 underline decoration-indigo-300 underline-offset-4 hover:text-indigo-950">Supabase custom SMTP guide <span aria-hidden="true">↗</span></Link>
          </section>
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h3 className="text-sm font-semibold text-slate-950">Before production sending</h3><p className="mt-2 text-sm leading-6 text-slate-600">Verify your sending domain with the provider and publish its recommended SPF, DKIM and DMARC DNS records. A successful SMTP test confirms server acceptance, not inbox placement.</p></section>
        </div>
      </div>
    </div>
  );
}
