import Link from "next/link";
import { Suspense } from "react";
import { AuthCard, AuthCardSkeleton } from "@/components/auth/AuthCard";
import { ResetPasswordForm } from "@/components/auth/AuthForms";
import { Alert, linkClass } from "@/components/auth/ui";
import { createSupabaseServerClient } from "@/lib/auth/supabase-server";

export const metadata = { title: "Choose a new password — AL Task" };

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<AuthCardSkeleton title="Choose a new password" />}>
      <ResetContent />
    </Suspense>
  );
}

async function ResetContent() {
  // The recovery link creates a short-lived session in /auth/confirm.
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) {
    return (
      <AuthCard title="Link expired">
        <Alert kind="error">This password reset link is invalid or has expired.</Alert>
        <Link className={linkClass} href="/forgot-password">Request a new link</Link>
      </AuthCard>
    );
  }
  return (
    <AuthCard title="Choose a new password">
      <ResetPasswordForm />
    </AuthCard>
  );
}
