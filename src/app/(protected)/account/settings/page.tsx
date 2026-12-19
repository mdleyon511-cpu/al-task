import Link from "next/link";
import { connection } from "next/server";
import { requireVerifiedUser } from "@/lib/auth/session";
import { isSupportedTimeZone, type UserSettings } from "@/lib/settings/core";
import { UserSettingsForm } from "@/components/settings/UserSettingsForm";

export const instant = false;
export const metadata = { title: "Account settings — AL Task" };

export default async function AccountSettingsPage() {
  await connection();
  const { supabase, user } = await requireVerifiedUser("/account/settings");
  const [profile, preferences] = await Promise.all([
    supabase.from("profiles").select("preferred_language").eq("id", user.id).maybeSingle(),
    supabase.from("user_preferences").select("time_zone,default_panel,reduced_motion").eq("user_id", user.id).maybeSingle(),
  ]);

  if (profile.error || preferences.error || !profile.data) {
    return (
      <main className="mx-auto w-full max-w-3xl px-4 py-8">
        <Link href="/account" className="text-sm font-semibold text-indigo-700 underline">← Account</Link>
        <section role="alert" className="mt-5 rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-900">
          Settings could not be loaded. Your saved preferences have not been changed. Please reload and try again.
        </section>
      </main>
    );
  }

  const raw = preferences.data;
  const initial: UserSettings = {
    preferredLanguage: profile.data.preferred_language === "bn" ? "bn" : "en",
    timeZone: isSupportedTimeZone(raw?.time_zone) ? raw.time_zone : "UTC",
    defaultPanel: raw?.default_panel === "advertiser" ? "advertiser" : "worker",
    reducedMotion: raw?.reduced_motion === true,
  };

  return (
    <main className="mx-auto w-full max-w-3xl space-y-5 px-4 py-8">
      <header>
        <div className="flex flex-wrap items-center gap-4"><Link href="/account" className="text-sm font-semibold text-indigo-700 underline">← Back to account</Link><Link href="/account/security" className="text-sm font-semibold text-indigo-700 underline">Account security →</Link><Link href="/account/privacy" className="text-sm font-semibold text-indigo-700 underline">Privacy &amp; data →</Link></div>
        <h1 className="mt-3 text-2xl font-bold tracking-tight text-slate-900">Account settings</h1>
        <p className="mt-1 text-sm text-slate-600">Manage language, regional display, workspace and accessibility preferences.</p>
      </header>
      <UserSettingsForm initial={initial} />
    </main>
  );
}
