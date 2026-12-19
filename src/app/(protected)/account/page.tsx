import Link from "next/link";
import { Suspense } from "react";
import { logoutAction } from "@/app/(auth)/actions";
import { Avatar } from "@/components/auth/Avatar";
import { signedProfileAvatarUrl } from "@/lib/profile/avatar-server";
import { linkClass } from "@/components/auth/ui";
import { profileCompletion } from "@/lib/auth/core/validation";
import { PROFILE_SELECT, requireVerifiedUser } from "@/lib/auth/session";

export const metadata = { title: "Your account — AL Task" };

export default function AccountPage() {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-10">
      <Suspense fallback={<div className="h-64 animate-pulse rounded-2xl bg-slate-100" aria-hidden="true" />}>
        <AccountContent />
      </Suspense>
    </main>
  );
}

async function AccountContent() {
  const { supabase, user } = await requireVerifiedUser("/account");
  const [{ data: profile }, { data: preferences }] = await Promise.all([
    supabase.from("profiles").select(PROFILE_SELECT).eq("id", user.id).maybeSingle(),
    supabase.from("user_preferences").select("default_panel").eq("user_id", user.id).maybeSingle(),
  ]);
  const defaultPanel = preferences?.default_panel === "advertiser" ? "advertiser" : "worker";
  const avatarUrl = await signedProfileAvatarUrl(user.id, profile?.avatar_url);
  const progress = profileCompletion(profile);
  const display = profile?.username ?? user.email ?? "Member";

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <Avatar name={display} avatarUrl={avatarUrl} />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-xl font-bold text-slate-900">Welcome, {display}</h1>
          <p className="truncate text-sm text-slate-600">{user.email}</p>
        </div>
        <form action={logoutAction}>
          <button type="submit" className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">
            Sign out
          </button>
        </form>
      </div>

      <section className="grid gap-4 sm:grid-cols-2" aria-label="Status">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-sm font-semibold text-slate-700">Email</h2>
          <p className="mt-1 text-base font-medium text-green-800">Verified</p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-sm font-semibold text-slate-700">Profile completion</h2>
          <p className="mt-1 text-base font-medium text-slate-900">{progress.percent}% ({progress.filled}/{progress.total} fields)</p>
          <p className="mt-2 text-sm"><Link className={linkClass} href={progress.percent < 100 ? "/profile/setup" : "/profile"}>{progress.percent < 100 ? "Complete your profile" : "Edit your profile"}</Link></p>
        </div>
      </section>

      <section className="grid gap-4 sm:grid-cols-2" aria-label="Panels">
        {[["Worker panel", "/worker", "worker"], ["Advertiser panel", "/advertiser", "advertiser"]].map(([name, href, panel]) => (
          <div key={name} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center gap-2"><h2 className="text-base font-semibold text-slate-900">{name}</h2>{panel === defaultPanel ? <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-xs font-semibold text-indigo-800">Preferred workspace</span> : null}</div>
            <p className="mt-3 text-sm"><Link className={linkClass} href={href}>Open {name.toLowerCase()}</Link></p>
          </div>
        ))}
      </section>
      <p className="flex flex-wrap gap-x-4 gap-y-2 text-sm"><Link className={linkClass} href="/profile">Edit profile</Link><Link className={linkClass} href="/account/settings">Account settings</Link><Link className={linkClass} href="/account/security">Account security</Link><Link className={linkClass} href="/account/privacy">Privacy &amp; data</Link><Link className={linkClass} href="/account/notifications">Notifications</Link><Link className={linkClass} href="/account/appeals">Account Appeals</Link><Link className={linkClass} href="/account/report">Report an Account</Link><Link className={linkClass} href="/account/help">Help Center</Link><Link className={linkClass} href="/account/rules">AL Task Rules</Link></p>
    </div>
  );
}
