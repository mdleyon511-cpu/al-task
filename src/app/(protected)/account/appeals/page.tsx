import Link from "next/link";
import { requireVerifiedUser } from "@/lib/auth/session";
import { AppealSubmitForm } from "@/components/trust/TrustForms";

export const metadata = { title: "Account Appeals — AL Task" };

type Verification = {
  requestId: string; accountId: string; network: string; networkSlug: string;
  accountIdentifier: string; status: string; reason: string | null;
  reviewedAt: string | null; submittedAt: string; canAppeal: boolean;
};
type Appeal = {
  id: string; type: string; status: string; reason: string; decisionReason: string | null;
  submittedAt: string; updatedAt: string; decidedAt: string | null; network: string | null;
};
type Summary = {
  accountStatus: string;
  restriction: { previousStatus: string; status: string; reason: string; isEmergency: boolean; createdAt: string } | null;
  verifications: Verification[];
  appeals: Appeal[];
  canAppealRestriction: boolean;
};

const date = (value: string | null) => value ? new Date(value).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" }) : "—";
const statusClass = (status: string) => status === "approved" || status === "verified"
  ? "bg-emerald-50 text-emerald-800 ring-emerald-200"
  : status === "rejected" || status === "suspended"
    ? "bg-red-50 text-red-800 ring-red-200"
    : "bg-amber-50 text-amber-900 ring-amber-200";

export default async function AccountAppealsPage() {
  const { supabase } = await requireVerifiedUser("/account/appeals");
  const { data, error } = await supabase.rpc("my_account_appeals_list", { p_limit: 30, p_offset: 0 });
  const summary = (!error && data && typeof data === "object" ? data : {}) as Partial<Summary>;
  const status = summary.accountStatus ?? "unknown";
  const verifications = Array.isArray(summary.verifications) ? summary.verifications : [];
  const appeals = Array.isArray(summary.appeals) ? summary.appeals : [];
  const restriction = summary.restriction ?? null;

  return (
    <div className="mx-auto max-w-4xl space-y-7">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-indigo-700">AL Task · Trust & safety</p>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-slate-950">Account Appeals</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">See verification outcomes, review account notices and follow every appeal. Each case is reviewed by a person.</p>
        </div>
        <span className={"inline-flex items-center rounded-full px-3 py-1.5 text-xs font-semibold ring-1 ring-inset " + statusClass(status)}>
          Account: {status.replaceAll("_", " ")}
        </span>
      </header>

      {error ? (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
          Account review information could not be loaded. Please refresh the page or contact Support.
        </div>
      ) : null}

      {status !== "active" ? (
        <section className="overflow-hidden rounded-2xl border border-amber-200 bg-white shadow-sm">
          <div className="border-b border-amber-100 bg-amber-50 px-5 py-4">
            <p className="text-sm font-semibold text-amber-950">{status === "suspended" ? "Your account is suspended" : "Your account is restricted"}</p>
            <p className="mt-1 text-sm text-amber-900">Some features are unavailable while the account status is reviewed. You can still submit an appeal and provide supporting evidence.</p>
          </div>
          <div className="p-5">
            {restriction ? (
              <dl className="grid gap-3 sm:grid-cols-2">
                <div><dt className="text-xs text-slate-500">Status changed</dt><dd className="mt-1 text-sm font-medium text-slate-900">{date(restriction.createdAt)}</dd></div>
                <div><dt className="text-xs text-slate-500">Previous status</dt><dd className="mt-1 text-sm font-medium text-slate-900">{restriction.previousStatus}</dd></div>
                <div className="sm:col-span-2">
                  <dt className="text-xs text-slate-500">Reason given</dt>
                  <dd className="mt-1 whitespace-pre-wrap text-sm leading-6 text-slate-800">{restriction.reason}</dd>
                </div>
                {restriction.isEmergency ? <p className="sm:col-span-2 text-xs text-slate-600">This was recorded as an emergency or legal exception and is preserved in the account history.</p> : null}
              </dl>
            ) : (
              <p className="text-sm text-slate-700">An account restriction is active. Please contact Support if the notice is not yet available.</p>
            )}
            {summary.canAppealRestriction ? (
              <div className="mt-5">
                <AppealSubmitForm type="account_restriction" title="Request a review of this account restriction" />
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      <section className="space-y-3">
        <div>
          <h2 className="text-xl font-bold text-slate-950">Verification results</h2>
          <p className="mt-1 text-sm text-slate-600">Rejected network verification results include the reviewer’s reason and an appeal option.</p>
        </div>
        {verifications.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-sm text-slate-600">No network verification results are available yet.</div>
        ) : (
          <div className="space-y-3">
            {verifications.map(v => (
              <article key={v.requestId} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition-shadow hover:shadow-md">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="font-semibold text-slate-950">{v.network} · {v.accountIdentifier || "Account"}</h3>
                    <p className="mt-1 text-xs text-slate-500">Submitted {date(v.submittedAt)}{v.reviewedAt ? " · Reviewed " + date(v.reviewedAt) : ""}</p>
                  </div>
                  <span className={"rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset " + statusClass(v.status)}>{v.status.replaceAll("_", " ")}</span>
                </div>
                {v.reason ? (
                  <p className="mt-3 rounded-lg bg-slate-50 p-3 text-sm leading-6 text-slate-700">
                    <strong className="text-slate-900">Reviewer’s reason:</strong> {v.reason}
                  </p>
                ) : null}
                {v.canAppeal ? (
                  <div className="mt-4">
                    <AppealSubmitForm type="network_verification" verificationRequestId={v.requestId} title="Appeal this verification result" />
                  </div>
                ) : null}
                {v.status === "rejected" && !v.canAppeal ? (
                  <p className="mt-3 text-xs text-slate-600">An appeal is already open for this verification request or it has already been reviewed.</p>
                ) : null}
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <div>
          <h2 className="text-xl font-bold text-slate-950">Appeal history</h2>
          <p className="mt-1 text-sm text-slate-600">Follow progress and see the final decision for each case.</p>
        </div>
        {appeals.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-sm text-slate-600">You have not submitted an appeal yet.</div>
        ) : (
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            {appeals.map((a, i) => (
              <Link key={a.id} href={"/account/appeals/" + a.id} className={"flex flex-wrap items-center justify-between gap-3 p-4 transition hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 " + (i ? "border-t border-slate-100" : "")}>
                <div>
                  <p className="font-semibold text-slate-900">{a.type === "network_verification" ? "Verification appeal" + (a.network ? " · " + a.network : "") : "Account restriction appeal"}</p>
                  <p className="mt-1 text-xs text-slate-500">Submitted {date(a.submittedAt)} · Updated {date(a.updatedAt)}</p>
                </div>
                <span className={"rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset " + statusClass(a.status)}>{a.status.replaceAll("_", " ")}</span>
              </Link>
            ))}
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-slate-50 p-5">
        <h2 className="font-semibold text-slate-900">Need help with an appeal?</h2>
        <p className="mt-1 text-sm text-slate-600">You can contact AL Task Support and include the appeal ID so the team can find the correct review.</p>
        <div className="mt-3 flex flex-wrap gap-3 text-sm font-semibold text-indigo-700">
          <Link href="/worker/support/new" className="underline underline-offset-2">Open Worker Support</Link>
          <Link href="/advertiser/support/new" className="underline underline-offset-2">Open Advertiser Support</Link>
        </div>
      </section>
    </div>
  );
}
