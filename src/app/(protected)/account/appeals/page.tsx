import { Suspense } from "react";
import Link from "next/link";
import { requireVerifiedUser } from "@/lib/auth/session";
import { AppealSubmitForm, RestrictedSupportRequestForm } from "@/components/trust/TrustForms";
import { cardCls } from "@/components/phase06/ui";

export const metadata = { title: "Account Appeals — AL Task" };
type Verification = { request_id: string; account_id: string; network_name: string; account_username: string | null; account_url: string | null; status: string; review_note: string | null; reviewed_at: string | null; created_at: string };
type Restriction = { id: string; restriction_level: string; public_reason: string; is_permanent: boolean; is_emergency: boolean; effective_at: string; expires_at: string | null; lifted_at: string | null; lift_reason: string | null };
type Appeal = { id: string; appeal_type: string; subject: string; status: string; decision_public_reason: string | null; created_at: string; updated_at: string; target_label: string | null };
type Overview = { account_status: string; restrictions: Restriction[]; appeals: Appeal[]; verifications: Verification[]; reports: Array<Record<string, unknown>> };
const date = (value: string | null | undefined) => value ? new Date(value).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" }) : "—";
const badge = (status: string) => status === "approved" || status === "active" || status === "verified" || status === "lifted"
  ? "bg-emerald-50 text-emerald-800 ring-emerald-200"
  : status === "rejected" || status === "suspended" || status === "restricted"
    ? "bg-rose-50 text-rose-800 ring-rose-200"
    : "bg-amber-50 text-amber-900 ring-amber-200";
const label = (value: string) => value.replaceAll("_", " ");

export default function AccountAppealsPage() {
  return <Suspense fallback={<div className="mx-auto max-w-4xl space-y-4 p-4" aria-busy="true"><div className="h-8 w-64 animate-pulse rounded bg-slate-200" /><div className="h-40 animate-pulse rounded-2xl bg-slate-100" /><div className="h-56 animate-pulse rounded-2xl bg-slate-100" /></div>}><AccountAppealsContent /></Suspense>;
}

async function AccountAppealsContent() {
  const { supabase, user } = await requireVerifiedUser("/account/appeals");
  const [overviewResult, rolesResult] = await Promise.all([
    supabase.rpc("trust_my_overview"),
    supabase.from("user_roles").select("role").eq("user_id", user.id)
  ]);
  const overview = !overviewResult.error && overviewResult.data && typeof overviewResult.data === "object"
    ? overviewResult.data as Overview : null;
  const accountStatus = overview?.account_status ?? "unknown";
  const restrictions = Array.isArray(overview?.restrictions) ? overview!.restrictions : [];
  const activeRestrictions = restrictions.filter((item) => !item.lifted_at);
  const latestRestriction = activeRestrictions[0] ?? restrictions[0] ?? null;
  const verifications = Array.isArray(overview?.verifications) ? overview!.verifications : [];
  const appeals = Array.isArray(overview?.appeals) ? overview!.appeals : [];
  const modes = Array.isArray(rolesResult.data) ? rolesResult.data.map((row) => String((row as {role?:unknown}).role ?? "")).filter((role) => role === "worker" || role === "advertiser") : [];
  const restricted = accountStatus === "restricted" || accountStatus === "suspended";
  const isOpenAppeal = (a: Appeal) => a.status === "pending" || a.status === "in_review";
  const openRestrictionAppeal = appeals.find(a => a.appeal_type === "restriction" && isOpenAppeal(a));

  return (
    <div className="mx-auto max-w-4xl space-y-7">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-indigo-700">AL Task · Trust & safety</p>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-slate-950">Account Appeals</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">Check verification decisions, understand account notices and follow your appeal history. Every case is reviewed by a person.</p>
        </div>
        <span className={"inline-flex items-center rounded-full px-3 py-1.5 text-xs font-semibold capitalize ring-1 ring-inset " + badge(accountStatus)}>{label(accountStatus)}</span>
      </header>

      {overviewResult.error || !overview ? (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">Account review information could not be loaded. Please refresh or contact Support.</div>
      ) : null}

      {restricted ? (
        <section className="overflow-hidden rounded-2xl border border-amber-200 bg-white shadow-sm">
          <div className="border-b border-amber-100 bg-amber-50 px-5 py-4">
            <p className="text-sm font-semibold text-amber-950">{accountStatus === "suspended" ? "Your account is suspended" : "Your account is restricted"}</p>
            <p className="mt-1 text-sm leading-6 text-amber-900">Some account features are limited while this decision is active. You can review the reason and submit an appeal. A restriction is not lifted simply because an appeal is submitted.</p>
          </div>
          <div className="p-5">
            {latestRestriction ? (
              <dl className="grid gap-3 sm:grid-cols-2">
                <div><dt className="text-xs text-slate-500">Restriction started</dt><dd className="mt-1 text-sm font-medium text-slate-900">{date(latestRestriction.effective_at)}</dd></div>
                <div><dt className="text-xs text-slate-500">Duration</dt><dd className="mt-1 text-sm font-medium text-slate-900">{latestRestriction.is_permanent ? "Permanent exception" : latestRestriction.expires_at ? "Until " + date(latestRestriction.expires_at) : "Temporary"}</dd></div>
                <div className="sm:col-span-2"><dt className="text-xs text-slate-500">Reason</dt><dd className="mt-1 whitespace-pre-wrap text-sm leading-6 text-slate-800">{latestRestriction.public_reason}</dd></div>
                {latestRestriction.is_emergency ? <p className="sm:col-span-2 text-xs text-slate-500">This restriction was recorded as an urgent safety or legal exception.</p> : null}
              </dl>
            ) : <p className="text-sm text-slate-700">An active restriction is recorded, but its public notice is not available. Contact Support to request clarification.</p>}
            {activeRestrictions.map((restriction) => (
              <div key={restriction.id} className="mt-4">
                {openRestrictionAppeal
                  ? <p className="rounded-xl border border-indigo-100 bg-indigo-50 p-3 text-sm text-indigo-900">Your appeal for this restriction is already open. <Link href={"/account/appeals/" + openRestrictionAppeal.id} className="font-semibold underline">View appeal status</Link>.</p>
                  : <AppealSubmitForm type="restriction" targetId={restriction.id} title="Appeal this account restriction" />}
              </div>
            ))}
            <div className="mt-5">
              <RestrictedSupportRequestForm modes={modes} />
            </div>
          </div>
        </section>
      ) : null}

      <section className="space-y-3">
        <div>
          <h2 className="text-xl font-bold text-slate-950">Verification results</h2>
          <p className="mt-1 text-sm text-slate-600">A rejected verification includes the reviewer’s reason. An appeal asks for another review; approval sends it back to manual verification.</p>
        </div>
        {verifications.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-sm text-slate-600">No network verification results are available yet.</div>
        ) : (
          <div className="space-y-3">
            {verifications.map((v) => {
              const targetLabel = v.account_username || v.account_url || v.network_name || "Network verification";
              const openVerificationAppeal = appeals.find(a => a.appeal_type === "verification" && a.target_label === targetLabel && isOpenAppeal(a));
              return (
                <article key={v.request_id} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition-shadow hover:shadow-md">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div><h3 className="font-semibold text-slate-950">{v.network_name} · {v.account_username || v.account_url || "Network account"}</h3><p className="mt-1 text-xs text-slate-500">Submitted {date(v.created_at)}{v.reviewed_at ? " · Reviewed " + date(v.reviewed_at) : ""}</p></div>
                    <span className={"rounded-full px-2.5 py-1 text-xs font-semibold capitalize ring-1 ring-inset " + badge(v.status)}>{label(v.status)}</span>
                  </div>
                  {v.review_note ? <p className="mt-3 rounded-lg bg-slate-50 p-3 text-sm leading-6 text-slate-700"><strong className="text-slate-900">Reviewer’s reason:</strong> {v.review_note}</p> : null}
                  {v.status === "rejected" ? (
                    <div className="mt-4">{openVerificationAppeal
                      ? <p className="rounded-xl border border-indigo-100 bg-indigo-50 p-3 text-sm text-indigo-900">An appeal for this verification is already open. <Link href={"/account/appeals/" + openVerificationAppeal.id} className="font-semibold underline">View appeal status</Link>.</p>
                      : <AppealSubmitForm type="verification" targetId={v.request_id} title="Request another human review" />}</div>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <div><h2 className="text-xl font-bold text-slate-950">Appeal history</h2><p className="mt-1 text-sm text-slate-600">Your appeal status and final decision reasons remain available here.</p></div>
        {appeals.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-sm text-slate-600">You have not submitted an appeal yet.</div>
        ) : (
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            {appeals.map((appeal, index) => (
              <Link key={appeal.id} href={"/account/appeals/" + appeal.id} className={"flex flex-wrap items-center justify-between gap-3 p-4 transition hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 " + (index ? "border-t border-slate-100" : "")}>
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900">{appeal.subject}</p>
                  <p className="mt-1 text-xs text-slate-500">{appeal.appeal_type === "verification" ? "Verification appeal" : "Account restriction appeal"} · {date(appeal.created_at)}</p>
                </div>
                <span className={"rounded-full px-2.5 py-1 text-xs font-semibold capitalize ring-1 ring-inset " + badge(appeal.status)}>{label(appeal.status)}</span>
              </Link>
            ))}
          </div>
        )}
      </section>

      <section className={cardCls + " flex flex-wrap items-center justify-between gap-3 bg-slate-50"}>
        <div><h2 className="font-semibold text-slate-900">Community safety</h2><p className="mt-1 text-sm text-slate-600">Report a specific account concern. Reports are confidential and reviewed individually.</p></div>
        <Link href="/account/report" className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 transition hover:bg-slate-100">Report an account</Link>
      </section>
    </div>
  );
}
