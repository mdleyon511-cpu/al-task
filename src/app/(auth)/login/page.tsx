import Link from "next/link";
import { Suspense } from "react";
import { AuthCard, AuthCardSkeleton } from "@/components/auth/AuthCard";
import { LoginForm } from "@/components/auth/AuthForms";
import { linkClass } from "@/components/auth/ui";
import { safeNextPath } from "@/lib/auth/core/redirect";

export const metadata = { title: "Sign in — AL Task" };

type SP = Promise<{ next?: string; notice?: string }>;

export default function LoginPage({ searchParams }: { searchParams: SP }) {
  return (
    <Suspense fallback={<AuthCardSkeleton title="Sign in" />}>
      <LoginContent searchParams={searchParams} />
    </Suspense>
  );
}

async function LoginContent({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  return (
    <AuthCard
      title="Sign in"
      subtitle="Welcome back to AL Task."
      footer={<>New here? <Link className={linkClass} href="/signup">Create an account</Link></>}
    >
      <LoginForm next={safeNextPath(sp.next)} notice={sp.notice} />
    </AuthCard>
  );
}
