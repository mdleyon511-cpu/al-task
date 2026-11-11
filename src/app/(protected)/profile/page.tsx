import { Suspense } from "react";
import { ProfileForm, type ProfileValues } from "@/components/auth/ProfileForm";
import { PROFILE_SELECT, requireVerifiedUser } from "@/lib/auth/session";

export const metadata = { title: "Your profile — AL Task" };

export default function ProfilePage() {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-10">
      <h1 className="text-2xl font-bold tracking-tight text-slate-900">Your profile</h1>
      <p className="mt-1 text-sm text-slate-600">Keep your details up to date.</p>
      <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <Suspense fallback={<div className="h-64 animate-pulse rounded-lg bg-slate-100" aria-hidden="true" />}>
          <ProfileContent />
        </Suspense>
      </div>
    </main>
  );
}

async function ProfileContent() {
  const { supabase, user } = await requireVerifiedUser("/profile");
  const { data } = await supabase.from("profiles").select(PROFILE_SELECT).eq("id", user.id).maybeSingle();
  return <ProfileForm mode="edit" profile={(data ?? {}) as ProfileValues} />;
}
