import { Suspense } from "react";
import Link from "next/link";
import { ProfileForm, type ProfileValues } from "@/components/auth/ProfileForm";
import { Avatar } from "@/components/auth/Avatar";
import { ProfileAvatarForm } from "@/components/auth/ProfileAvatarForm";
import { signedProfileAvatarUrl } from "@/lib/profile/avatar-server";
import { profileCompletion } from "@/lib/auth/core/validation";
import { PROFILE_SELECT, requireVerifiedUser } from "@/lib/auth/session";

export const metadata = { title: "Your profile — AL Task" };

export default function ProfilePage() {
  return (
    <main className="mx-auto w-full max-w-3xl space-y-6 px-4 py-10">
      <header>
        <Link href="/account" className="text-sm font-medium text-indigo-700 hover:underline">← Back to account</Link>
        <h1 className="mt-3 text-2xl font-bold tracking-tight text-slate-900">Your profile</h1>
        <p className="mt-1 text-sm text-slate-600">Manage your personal details and profile completion.</p>
      </header>
      <Suspense fallback={<div className="h-64 animate-pulse rounded-2xl bg-slate-100 motion-reduce:animate-none" aria-label="Loading profile" />}>
        <ProfileContent />
      </Suspense>
    </main>
  );
}

async function ProfileContent() {
  const { supabase, user } = await requireVerifiedUser("/profile");
  const { data, error } = await supabase.from("profiles").select(PROFILE_SELECT).eq("id", user.id).maybeSingle();
  // Never render an empty editable form when the existing profile could not be loaded.
  if (error || !data) {
    return (
      <section role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-amber-950">
        <h2 className="font-semibold">Profile unavailable</h2>
        <p className="mt-1 text-sm">We could not load your profile. Please try again before editing.</p>
        <Link href="/profile" className="mt-3 inline-block text-sm font-medium underline">Reload profile</Link>
      </section>
    );
  }
  const progress = profileCompletion(data);
  const avatarUrl = await signedProfileAvatarUrl(user.id, data.avatar_url);
  return (
    <>
      <section aria-label="Profile overview" className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex items-center gap-4">
          <Avatar name={data.username || "Member"} avatarUrl={avatarUrl} size="lg" />
          <div className="min-w-0">
            <h2 className="break-words text-lg font-semibold text-slate-900">{data.username || "Member"}</h2>
            <p className="text-sm text-slate-600">Verified account</p>
          </div>
        </div>
        <p className="mt-4 text-sm text-slate-600">{progress.filled} of {progress.total} profile fields completed</p>
      </section>
      <ProfileAvatarForm hasAvatar={!!data.avatar_url} />
      <section aria-labelledby="edit-profile-heading" className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 id="edit-profile-heading" className="mb-5 text-lg font-semibold text-slate-900">Edit profile details</h2>
        <ProfileForm mode="edit" profile={data as ProfileValues} />
      </section>
    </>
  );
}
