import Link from "next/link";
import { connection } from "next/server";
import { requireVerifiedUser } from "@/lib/auth/session";
import { AccountSecurityForms } from "@/components/security/AccountSecurityForms";

export const instant = false;
export const metadata = { title: "Account security — AL Task" };

function dateLabel(value: string | null | undefined): string {
  if (!value) return "Not available";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "Not available";
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(date) + " UTC";
}

export default async function AccountSecurityPage() {
  await connection();
  const { user } = await requireVerifiedUser("/account/security");
  const providers = Array.from(new Set([
    user.app_metadata?.provider,
    ...(user.identities ?? []).map((identity) => identity.provider),
  ].filter((provider): provider is string => typeof provider === "string" && provider.length > 0)));
  const hasPassword = providers.includes("email");

  return (
    <main className="mx-auto w-full max-w-3xl space-y-5 px-4 py-8">
      <header>
        <Link href="/account" className="text-sm font-semibold text-indigo-700 underline">← Back to account</Link>
        <h1 className="mt-3 text-2xl font-bold tracking-tight text-slate-900">Account security</h1>
        <p className="mt-1 text-sm text-slate-600">Manage your sign-in credentials and protect active sessions.</p>
      </header>

      <section aria-labelledby="security-summary" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 id="security-summary" className="text-base font-semibold text-slate-900">Security information</h2>
        <dl className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Account email</dt>
            <dd className="mt-1 break-all text-sm font-medium text-slate-900">{user.email ?? "Not available"}</dd>
          </div>
          <div>
            <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Email status</dt>
            <dd className="mt-1 text-sm font-medium text-slate-900">{user.email_confirmed_at ? "Verified" : "Not verified"}</dd>
          </div>
          <div>
            <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Account created</dt>
            <dd className="mt-1 text-sm text-slate-800">{dateLabel(user.created_at)}</dd>
          </div>
          <div>
            <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Last sign-in</dt>
            <dd className="mt-1 text-sm text-slate-800">{dateLabel(user.last_sign_in_at)}</dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Sign-in methods</dt>
            <dd className="mt-1 text-sm text-slate-800">{providers.length ? providers.map((provider) => provider === "email" ? "Email and password" : provider).join(", ") : "Not available"}</dd>
          </div>
        </dl>
      </section>

      <AccountSecurityForms currentEmail={user.email ?? ""} hasPassword={hasPassword} />
    </main>
  );
}
