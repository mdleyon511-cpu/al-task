import Link from "next/link";
import { Suspense } from "react";
import { AuthCard, AuthCardSkeleton } from "@/components/auth/AuthCard";
import { Alert, linkClass } from "@/components/auth/ui";

export const metadata = { title: "Link problem — AL Task" };

type SP = Promise<{ reason?: string }>;

export default function AuthErrorPage({ searchParams }: { searchParams: SP }) {
  return (
    <Suspense fallback={<AuthCardSkeleton title="Link problem" />}>
      <ErrorContent searchParams={searchParams} />
    </Suspense>
  );
}

async function ErrorContent({ searchParams }: { searchParams: SP }) {
  const { reason } = await searchParams;
  const expired = reason === "expired";
  return (
    <AuthCard title={expired ? "Link expired or already used" : "Invalid link"}>
      <Alert kind="error">
        {expired
          ? "This confirmation or reset link has expired or was already used."
          : "This link is not valid."}
      </Alert>
      <p className="text-sm text-slate-700">
        <Link className={linkClass} href="/forgot-password">Request a password reset</Link>{" · "}
        <Link className={linkClass} href="/login">Sign in</Link>{" · "}
        <Link className={linkClass} href="/signup">Sign up again</Link>
      </p>
    </AuthCard>
  );
}
