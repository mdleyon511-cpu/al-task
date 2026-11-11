import type { ReactNode } from "react";

export function AuthCard({ title, subtitle, children, footer }: { title: string; subtitle?: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-4 py-10">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">{title}</h1>
        {subtitle ? <p className="mt-1 text-sm text-slate-600">{subtitle}</p> : null}
        <div className="mt-6 space-y-5">{children}</div>
      </div>
      {footer ? <p className="mt-6 text-center text-sm text-slate-700">{footer}</p> : null}
    </main>
  );
}

export function AuthCardSkeleton({ title }: { title: string }) {
  return (
    <AuthCard title={title}>
      <div className="h-40 animate-pulse rounded-lg bg-slate-100" aria-hidden="true" />
    </AuthCard>
  );
}
