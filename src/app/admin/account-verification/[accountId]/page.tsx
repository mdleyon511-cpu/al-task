import { Suspense } from "react";
import { AdminShell } from "@/components/phase06/AdminView";
import { requireAdmin } from "@/lib/admin/server";
import { cardCls } from "@/components/phase06/ui";

export default function VerificationDetailPage({ params }: { params: Promise<{ accountId: string }> }) {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-slate-600">Loading...</div>}>
      <VerificationDetailContent params={params} />
    </Suspense>
  );
}
async function VerificationDetailContent({ params }: { params: Promise<{ accountId: string }> }) {
  const { accountId } = await params;
  const { permissions, email } = await requireAdmin("account-verification", "/admin/account-verification/" + accountId);
  return (
    <AdminShell permissions={permissions} current="account-verification" email={email}>
      <h1 className="text-2xl font-bold tracking-tight">Account Verification Detail</h1>
      <div className={`${cardCls} mt-4 space-y-2`}><p className="text-sm text-slate-700">Account ID: <span className="font-mono">{accountId}</span></p><p className="text-sm text-slate-700">Use the Account Verification queue to review and manage pending or manual review accounts.</p></div>
    </AdminShell>
  );
}
