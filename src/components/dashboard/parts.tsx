import type { ReactNode } from "react";
import Link from "next/link";
import { Avatar } from "@/components/auth/Avatar";
import { profileCompletion } from "@/lib/auth/core/validation";
import type { ActivityItem, ProfileSummary, Section, WalletSummary, EarningsData } from "@/lib/dashboard/core/data";
import { formatWhen } from "@/lib/dashboard/core/format";
import { formatSignedUsd, formatUsd } from "@/lib/dashboard/core/money";
import { chartBars, transactionLabel } from "@/lib/dashboard/core/stats";
import { Icon } from "./Icons";

const card = "rounded-2xl border border-slate-200 bg-white p-5 shadow-sm";

export function SectionError({ message }: { message: string }) {
  return (
    <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">
      <Icon name="alert" className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{message}</span>
    </div>
  );
}

export function SoonBadge() {
  return <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">Coming soon</span>;
}

/** Disabled action for a later-phase feature (not a link, not focusable-as-active). */
export function ActionLink({ href, label }: { href: string; label: string }) {
  return (
    <a href={href} className="inline-flex items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-sm font-semibold text-indigo-900 hover:bg-indigo-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">{label}</a>
  );
}

export function DisabledAction({ label }: { label: string }) {
  return (
    <button type="button" disabled aria-disabled="true" className="inline-flex cursor-not-allowed items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-medium text-slate-500">
      {label}
      <SoonBadge />
    </button>
  );
}

export function StatCard({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className={card} aria-label={title}>
      <h2 className="text-sm font-semibold text-slate-700">{title}</h2>
      <div className="mt-2">{children}</div>
      {note ? <p className="mt-2 text-xs text-slate-600">{note}</p> : null}
    </section>
  );
}

export const Amount = ({ children }: { children: ReactNode }) => <p className="text-2xl font-bold tracking-tight text-slate-900">{children}</p>;

export function WalletCard({ wallet, actions }: { wallet: Section<WalletSummary | null>; actions?: ReactNode }) {
  return (
    <section className={`${card} sm:col-span-2`} aria-label="Wallet">
      <div className="flex items-center gap-2 text-sm font-semibold text-slate-700"><Icon name="wallet" className="h-4 w-4" />Wallet balance</div>
      <div className="mt-3">
        {wallet.status === "error" ? <SectionError message={wallet.message} /> : wallet.data === null ? (
          <div>
            <Amount>—</Amount>
            <p className="mt-1 text-sm text-slate-600">No wallet found for your account yet. It appears automatically once your account is fully set up.</p>
          </div>
        ) : (
          <div>
            <p className="text-3xl font-bold tracking-tight text-slate-900">{formatUsd(wallet.data.available)}</p>
            <p className="mt-1 text-sm text-slate-600">Available · shared by your Worker and Advertiser panels</p>
            {wallet.data.available === 0n && wallet.data.earned === 0n ? <p className="mt-2 text-sm text-slate-700">No funds yet. Rewards for approved tasks will show up here.</p> : null}
            {wallet.data.reserved > 0n ? <p className="mt-2 text-sm text-slate-700">{formatUsd(wallet.data.reserved)} reserved for withdrawal requests.</p> : null}
          </div>
        )}
      </div>
      {actions ? <div className="mt-4 flex flex-wrap gap-2">{actions}</div> : null}
    </section>
  );
}

export function ProfileCard({ profile, email }: { profile: Section<ProfileSummary | null>; email: string }) {
  return (
    <section className={card} aria-label="Profile">
      <h2 className="text-sm font-semibold text-slate-700">Profile</h2>
      <div className="mt-3">
        {profile.status === "error" ? <SectionError message={profile.message} /> : (
          <ProfileBody profile={profile.data} email={email} />
        )}
      </div>
    </section>
  );
}

function ProfileBody({ profile, email }: { profile: ProfileSummary | null; email: string }) {
  const progress = profileCompletion(profile?.raw ?? null);
  const place = [profile?.city, profile?.country].filter(Boolean).join(", ");
  return (
    <>
      <div className="flex items-center gap-3">
        <Avatar name={profile?.username ?? email} />
        <div className="min-w-0">
          <p className="truncate font-semibold text-slate-900">{profile?.username ?? "Username not set"}</p>
          <p className="truncate text-sm text-slate-600">{email}</p>
          {place ? <p className="truncate text-sm text-slate-600">{place}</p> : null}
        </div>
      </div>
      <div className="mt-3">
        <div className="flex justify-between text-xs text-slate-700"><span>Profile completion</span><span>{progress.percent}%</span></div>
        <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.percent} aria-label="Profile completion">
          <div className="h-full rounded-full bg-indigo-600" style={{ width: `${progress.percent}%` }} />
        </div>
      </div>
      <p className="mt-3 text-sm"><Link className="font-medium text-indigo-700 underline-offset-2 hover:underline" href={progress.percent < 100 ? "/profile/setup" : "/profile"}>{progress.percent < 100 ? "Complete your profile" : "View and edit profile"}</Link></p>
    </>
  );
}

export function WeeklyChart({ earnings }: { earnings: Section<EarningsData> }) {
  return (
    <section className={`${card} lg:col-span-2`} aria-label="Weekly earnings">
      <h2 className="text-sm font-semibold text-slate-700">Weekly earnings</h2>
      <p className="text-xs text-slate-600">Task rewards per day, last 7 days (UTC)</p>
      <div className="mt-4">
        {earnings.status === "error" ? <SectionError message={earnings.message} /> : <Bars e={earnings.data} />}
      </div>
    </section>
  );
}

function Bars({ e }: { e: EarningsData }) {
  const bars = chartBars(e.days);
  const empty = e.weekUnits === 0n;
  return (
    <>
      {empty ? <p className="mb-3 text-sm text-slate-700">No earnings in the last 7 days yet.</p> : null}
      <div role="img" aria-label={empty ? "Weekly earnings chart: no earnings" : `Weekly earnings chart: ${formatUsd(e.weekUnits)} in total`} className="flex h-40 items-end gap-2 border-b border-slate-200">
        {bars.map((b) => (
          <div key={b.key} className="flex h-full flex-1 flex-col justify-end" title={`${b.key}: ${formatUsd(b.units)}`}>
            <div className="w-full rounded-t bg-indigo-600" style={{ height: `${b.percent}%` }} />
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-2" aria-hidden="true">{bars.map((b) => <span key={b.key} className="flex-1 text-center text-xs text-slate-600">{b.label}</span>)}</div>
      <table className="sr-only">
        <caption>Earnings per day, last 7 days (UTC)</caption>
        <thead><tr><th scope="col">Day</th><th scope="col">Earned</th></tr></thead>
        <tbody>{bars.map((b) => <tr key={b.key}><th scope="row">{b.key}</th><td>{formatUsd(b.units)}</td></tr>)}</tbody>
      </table>
      {e.truncated ? <p className="mt-2 text-xs text-amber-800">Very many rewards in this period: the chart may be incomplete.</p> : null}
    </>
  );
}

export function ActivityCard({ recent }: { recent: Section<ActivityItem[]> }) {
  return (
    <section className={card} aria-label="Recent activity">
      <h2 className="text-sm font-semibold text-slate-700">Recent activity</h2>
      <div className="mt-3">
        {recent.status === "error" ? <SectionError message={recent.message} /> : recent.data.length === 0 ? (
          <p className="text-sm text-slate-700">No wallet activity yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {recent.data.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0"><p className="truncate text-sm font-medium text-slate-900">{transactionLabel(a.type)}</p><p className="text-xs text-slate-600">{formatWhen(a.at)}</p></div>
                <p className={`shrink-0 text-sm font-semibold ${a.units > 0n ? "text-green-800" : "text-slate-800"}`}>{formatSignedUsd(a.units)}</p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

export function AccountNotice({ profile }: { profile: Section<ProfileSummary | null> }) {
  if (profile.status !== "ok" || !profile.data || profile.data.accountStatus === "active") return null;
  return (
    <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
      Your account is currently <strong>{profile.data.accountStatus}</strong>. You can view this dashboard, but some actions may be unavailable. Contact support if you think this is a mistake.
    </div>
  );
}

export function PageSkeleton() {
  return (
    <section aria-label="Loading page" aria-busy="true" className="space-y-4">
      <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">Loading page…</span>
      <div className="h-8 w-60 motion-safe:animate-pulse rounded bg-slate-200" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{Array.from({ length: 6 }, (_, i) => <div key={i} className="h-32 motion-safe:animate-pulse rounded-2xl bg-slate-200" />)}</div>
    </section>
  );
}
