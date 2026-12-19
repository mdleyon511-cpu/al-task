import Link from "next/link";
import { connection } from "next/server";
import { requireVerifiedUser } from "@/lib/auth/session";
import { normalisePrivacyPreferences } from "@/lib/privacy/core";
import { UserPrivacyForm } from "@/components/privacy/UserPrivacyForm";

export const instant = false;
export const metadata = { title: "Privacy preferences — AL Task" };

export default async function AccountPrivacyPage() {
  await connection();
  const { supabase, user } = await requireVerifiedUser("/account/privacy");
  const { data, error } = await supabase
    .from("user_preferences")
    .select("profile_visibility,show_country_city,show_occupation,show_hobby,show_primary_device")
    .eq("user_id", user.id)
    .maybeSingle();

  if (error) {
    return (
      <main className="mx-auto w-full max-w-3xl space-y-5 px-4 py-8">
        <Link href="/account" className="text-sm font-semibold text-indigo-700 underline">← Back to account</Link>
        <section role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-900">
          Privacy preferences could not be loaded. Your saved choices have not been changed. Please reload and try again.
        </section>
      </main>
    );
  }

  const initial = normalisePrivacyPreferences(data);
  return (
    <main className="mx-auto w-full max-w-3xl space-y-5 px-4 py-8">
      <header>
        <div className="flex flex-wrap items-center gap-4">
          <Link href="/account" className="text-sm font-semibold text-indigo-700 underline">← Back to account</Link>
          <Link href="/account/settings" className="text-sm font-semibold text-indigo-700 underline">Account settings →</Link>
        </div>
        <h1 className="mt-3 text-2xl font-bold tracking-tight text-slate-900">Privacy preferences</h1>
        <p className="mt-1 text-sm text-slate-600">Choose which optional profile details may be shared if AL Task adds member profile pages.</p>
      </header>

      <section aria-labelledby="privacy-status" className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-950">
        <h2 id="privacy-status" className="font-semibold">Your profile is private today</h2>
        <p className="mt-1">
          AL Task does not currently provide public or member profile pages. These choices are saved for future profile-sharing features only.
          Saving them does not make your profile or details visible to other users, and this page does not add public profile access.
        </p>
        <p className="mt-2">
          Your date of birth, gender, postcode, login email, account-security details and private avatar are not included in these sharing controls.
        </p>
      </section>
      <UserPrivacyForm initial={initial} />
    </main>
  );
}
