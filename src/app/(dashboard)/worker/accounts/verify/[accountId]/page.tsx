import Link from "next/link";
import { notFound } from "next/navigation";
import { VerifyPanel } from "@/components/phase06/VerifyPanel";
import { cardCls } from "@/components/phase06/ui";
import { modeCtx } from "@/lib/phase06/pages";
import { isUuid } from "@/lib/common/core/flow";
import { capabilityFor } from "@/lib/verification/core/capability";

export const metadata = { title: "Verify account — AL Task" };

export default async function VerifyAccountPage({ params }: { params: Promise<{ accountId: string }> }) {
  const { accountId } = await params;
  if (!isUuid(accountId)) notFound();
  const { db, userId } = await modeCtx("worker", `/worker/accounts/verify/${accountId}`);
  // RLS: a user only ever sees their own accounts.
  const { data: acc } = await db.from("user_network_accounts")
    .select("id,status,account_username,account_url,networks(slug,name)").eq("id", accountId).eq("user_id", userId).maybeSingle();
  if (!acc) notFound();
  const net = (Array.isArray(acc.networks) ? acc.networks[0] : acc.networks) as { slug: string; name: string } | null;
  const label = String(acc.account_username ?? acc.account_url ?? "your account");
  if (acc.status !== "pending" && acc.status !== "manual_review") {
    return <div className={cardCls}><h1 className="text-lg font-bold">Verification</h1><p className="mt-2 text-sm text-slate-700">This account does not need verification (status: {String(acc.status)}).</p><Link href="/worker/accounts" className="mt-3 inline-block text-sm font-semibold text-indigo-700 underline">Back to accounts</Link></div>;
  }
  const state = await db.rpc("get_my_verification_state", { p_account_id: accountId });
  const st = (Array.isArray(state.data) ? state.data[0] : state.data) as { attempts_remaining?: number } | null;
  const cap = net ? capabilityFor(net.slug) : undefined;
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <Link href="/worker/accounts" className="text-sm font-semibold text-indigo-700 underline">← Accounts</Link>
      <header><h1 className="text-2xl font-bold tracking-tight">Verify your {net?.name ?? "network"} account</h1>
        <p className="mt-1 text-sm text-slate-600">Add the code to your public profile and upload a screenshot. {cap && cap.mode !== "manual" ? "We check it automatically where the network allows it." : "Our team reviews it manually."}</p></header>
      <VerifyPanel accountId={accountId} networkName={net?.name ?? "network"} accountLabel={label}
        attemptsRemaining={typeof st?.attempts_remaining === "number" ? st.attempts_remaining : 3}
        inManualReview={acc.status === "manual_review"} codeFormatHint="The code looks like AL-XXXX-XXXX-XXXX-XXXX and is shown once."
        manualOnly={!cap || cap.mode === "manual"} />
    </div>
  );
}
