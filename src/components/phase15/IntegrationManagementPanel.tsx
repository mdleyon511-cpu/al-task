"use client";

import { useState } from "react";
import type { IntegrationHealthResult, IntegrationHealthItem } from "@/lib/integrations/health";

type Props = { smtpConfigured: boolean; storageServiceConfigured: boolean; githubTokenConfigured: boolean; youtubeApiKeyConfigured: boolean };
type ApiResponse = IntegrationHealthResult | { message?: string };
const INITIAL: IntegrationHealthItem[] = [
  { id: "supabase-auth", name: "Supabase Auth", status: "not_configured", summary: "Run a live check to verify the current Admin session.", durationMs: null },
  { id: "supabase-database", name: "Supabase Database", status: "not_configured", summary: "Run a session-scoped database check.", durationMs: null },
  { id: "supabase-storage", name: "Supabase Storage", status: "not_configured", summary: "Run a private-bucket access check.", durationMs: null },
  { id: "smtp", name: "Application SMTP", status: "not_configured", summary: "Run a TLS/authentication check without sending a message.", durationMs: null },
  { id: "bluesky", name: "Bluesky AT Protocol AppView", status: "not_configured", summary: "Run a read-only check against the official public AppView.", durationMs: null },
  { id: "github-api", name: "GitHub REST API", status: "not_configured", summary: "Run a read-only rate-limit endpoint check.", durationMs: null },
  { id: "youtube-api", name: "YouTube Data API v3", status: "not_configured", summary: "Requires the server-side YouTube API key.", durationMs: null },
  { id: "coingecko", name: "CoinGecko TRX/USD API", status: "not_configured", summary: "Run a read-only check against the approved public price endpoint.", durationMs: null },
];

function Status({ item }: { item: IntegrationHealthItem }) {
  const styles = item.status === "healthy"
    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
    : item.status === "failed"
      ? "border-rose-200 bg-rose-50 text-rose-800"
      : "border-amber-200 bg-amber-50 text-amber-900";
  const label = item.status === "healthy" ? "Healthy" : item.status === "failed" ? "Check failed" : "Setup required";
  return <span className={"inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold " + styles}>{label}</span>;
}

export function IntegrationManagementPanel({ smtpConfigured, storageServiceConfigured, githubTokenConfigured, youtubeApiKeyConfigured }: Props) {
  const [checks, setChecks] = useState<IntegrationHealthItem[]>(INITIAL);
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function runChecks() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/admin/integrations/health", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "x-al-task-action": "integration-health" },
      });
      const body = await response.json() as ApiResponse;
      if (!response.ok || !("checks" in body) || !Array.isArray(body.checks)) {
        setError("message" in body && typeof body.message === "string" ? body.message : "The health check could not be completed.");
      } else {
        setChecks(body.checks);
        setCheckedAt(body.checkedAt);
      }
    } catch {
      setError("The health service could not be reached. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-5 space-y-5">
      <section className="relative overflow-hidden rounded-3xl border border-slate-800 bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950 p-6 text-white shadow-sm sm:p-8">
        <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-20 h-64 w-64 rounded-full border border-indigo-300/10" />
        <div className="relative flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
          <div className="max-w-2xl">
            <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-indigo-200">Platform operations · Phase 15.4</p>
            <h2 className="mt-3 text-2xl font-semibold tracking-tight sm:text-3xl">External services, one clear view.</h2>
            <p className="mt-2 text-sm leading-6 text-slate-300">Live checks run only when an authorised Admin requests them. Secrets, access tokens, request headers and provider responses are never shown here.</p>
          </div>
          <button type="button" onClick={runChecks} disabled={busy} className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-slate-950 shadow-sm transition hover:bg-indigo-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:cursor-wait disabled:opacity-60">
            {busy ? <span aria-hidden="true" className="h-4 w-4 animate-spin rounded-full border-2 border-slate-400 border-t-slate-950" /> : null}
            {busy ? "Checking services…" : "Run health checks"}
          </button>
        </div>
        <div className="relative mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <div className="rounded-2xl border border-white/10 bg-white/[0.06] p-4"><p className="text-xs text-slate-400">SMTP configuration</p><p className="mt-1 text-sm font-semibold">{smtpConfigured ? "Environment ready" : "Setup required"}</p></div>
          <div className="rounded-2xl border border-white/10 bg-white/[0.06] p-4"><p className="text-xs text-slate-400">Private Storage service key</p><p className="mt-1 text-sm font-semibold">{storageServiceConfigured ? "Configured" : "Setup required"}</p></div>
          <div className="rounded-2xl border border-white/10 bg-white/[0.06] p-4"><p className="text-xs text-slate-400">GitHub REST token</p><p className="mt-1 text-sm font-semibold">{githubTokenConfigured ? "Configured" : "Optional · Anonymous quota"}</p></div>
          <div className="rounded-2xl border border-white/10 bg-white/[0.06] p-4"><p className="text-xs text-slate-400">YouTube Data API key</p><p className="mt-1 text-sm font-semibold">{youtubeApiKeyConfigured ? "Configured" : "Required for automatic checks"}</p></div>
          <div className="rounded-2xl border border-white/10 bg-white/[0.06] p-4"><p className="text-xs text-slate-400">Bluesky AppView</p><p className="mt-1 text-sm font-semibold">Official public API · No key</p></div>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-indigo-700">Live service checks</p><h3 className="mt-1 text-lg font-semibold text-slate-950">Connection status</h3><p className="mt-1 text-sm leading-6 text-slate-600">SMTP verification does not send an email. The separate Email Infrastructure page contains the controlled test-send action.</p></div>
          {checkedAt ? <p className="text-xs text-slate-500">Checked {new Date(checkedAt).toLocaleString()}</p> : <p className="text-xs text-slate-500">No live check run yet</p>}
        </div>
        <div className="mt-5 divide-y divide-slate-100">
          {checks.map((item) => (
            <div key={item.id} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h4 className="text-sm font-semibold text-slate-900">{item.name}</h4><Status item={item} /></div><p className="mt-1 text-sm leading-5 text-slate-600">{item.summary}</p></div>
              <p className="shrink-0 text-xs tabular-nums text-slate-500">{item.durationMs === null ? "—" : item.durationMs + " ms"}</p>
            </div>
          ))}
        </div>
        {error ? <p role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">{error}</p> : null}
      </section>

      <section className="rounded-2xl border border-amber-200 bg-amber-50/70 p-5">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-amber-800">Network verification policy</p>
        <h3 className="mt-1 text-base font-semibold text-slate-950">Official APIs only for automatic checks</h3>
        <p className="mt-2 text-sm leading-6 text-slate-700">Bluesky uses its public AT Protocol AppView, GitHub uses the official REST API, and YouTube uses Data API v3. Telegram has no approved automatic API adapter in this release; it remains in manual review rather than relying on a public-page parser. The worker’s own network password, OTP, cookie or session token is never collected.</p>
      </section>
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <article className="rounded-2xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-indigo-700">Approved API boundary</p>
          <h3 className="mt-1 text-base font-semibold text-slate-950">Only known, fixed endpoints</h3>
          <p className="mt-2 text-sm leading-6 text-slate-600">Existing verified integrations are restricted to fixed HTTPS endpoints: Bluesky AppView, GitHub REST, YouTube Data API v3 and CoinGecko TRX/USD. Public APIs use GET only, reject redirects, apply bounded timeouts and at most one retry for transient network/server errors. Rate-limit responses are not retried immediately. GitHub tokens and the YouTube key stay server-side; worker passwords, OTPs, cookies and session tokens are never requested.</p>
        </article>
        <article className="rounded-2xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-indigo-700">Credential rotation</p>
          <h3 className="mt-1 text-base font-semibold text-slate-950">Rotate without exposing secrets</h3>
          <p className="mt-2 text-sm leading-6 text-slate-600">Update email provider credential, Storage service key, GitHub API token or YouTube API key in the hosting provider’s encrypted server-side environment settings, then redeploy and run health checks. Rotate/revoke the previous credential after the new one is verified. Never put API keys in Admin forms, database settings, Git commits or support tickets.</p>
          <p className="mt-3 text-xs leading-5 text-slate-500">The detailed rotation and recovery runbook is in the Phase 15.4 repository documentation.</p>
        </article>
      </section>
    </div>
  );
}
