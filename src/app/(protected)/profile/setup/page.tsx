import { Suspense } from "react";
import { ProfileForm, type ProfileValues } from "@/components/auth/ProfileForm";
import { Avatar } from "@/components/auth/Avatar";
import { ProfileAvatarForm } from "@/components/auth/ProfileAvatarForm";
import { signedProfileAvatarUrl } from "@/lib/profile/avatar-server";
import { PROFILE_SELECT, requireVerifiedUser } from "@/lib/auth/session";

export const metadata = { title: "Set up your profile — AL Task" };

export default function ProfileSetupPage() {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-10">
      <h1 className="text-2xl font-bold tracking-tight text-slate-900">Set up your profile</h1>
      <p className="mt-1 text-sm text-slate-600">Your email is confirmed. Tell us a little about yourself.</p>
      <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <Suspense fallback={<div className="h-64 animate-pulse rounded-lg bg-slate-100" aria-hidden="true" />}>
          <SetupContent />
        </Suspense>
      </div>
    </main>
  );
}

async function SetupContent() {
  const { supabase, user } = await requireVerifiedUser("/profile/setup");
  const { data, error } = await supabase.from("profiles").select(PROFILE_SELECT).eq("id", user.id).maybeSingle();
  if (error || !data) {
    return <p role="alert" className="text-sm text-red-700">Your profile could not be loaded. Please refresh and try again.</p>;
  }
  const avatarUrl = await signedProfileAvatarUrl(user.id, data.avatar_url);
  return (
    <div className="space-y-5">
      <section className="flex items-center gap-4 rounded-xl border border-slate-200 bg-white p-5">
        <Avatar name={data.username || "Member"} avatarUrl={avatarUrl} size="lg" />
        <div><h2 className="font-semibold text-slate-900">Add a profile picture</h2><p className="text-sm text-slate-600">This is optional. You can add or change it at any time.</p></div>
      </section>
      <ProfileAvatarForm hasAvatar={!!data.avatar_url} />
      <ProfileForm mode="setup" profile={data as ProfileValues} />
    </div>
  );
}
