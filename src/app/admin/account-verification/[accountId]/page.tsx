import { Suspense } from "react";
import { notFound } from "next/navigation";
import { AdminShell, KeyValues } from "@/components/phase06/AdminView";
import { AdminActionForm, type ActionDto } from "@/components/phase06/AdminActionForm";
import { cardCls } from "@/components/phase06/ui";
import { requireAdmin } from "@/lib/admin/server";
import { SECTIONS } from "@/lib/admin/core/sections";
import { actionById } from "@/lib/admin/core/actions";
import { loadPanel } from "@/lib/admin/loader";

const UUID_RE = new RegExp("\u005e[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", "i");

function toActionDto(id: string, tone: "primary" | "danger"): ActionDto | null {
  const def = actionById(id);
  if (!def) return null;
  return {
    id: def.id,
    label: def.label,
    tone,
    confirm: def.confirm,
    fields: def.fields.map((x) => ({
      name: x.name,
      label: x.label,
      kind: x.kind,
      required: x.required,
      max: x.max,
      options: x.options,
      hint: x.hint,
    })),
  };
}

export default function VerificationDetailPage({ params }: { params: Promise<{ accountId: string }> }) {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-slate-600">Loading...</div>}>
      <VerificationDetailContent params={params} />
    </Suspense>
  );
}

async function VerificationDetailContent({ params }: { params: Promise<{ accountId: string }> }) {
  const { accountId } = await params;
  const { supabase, permissions, email } = await requireAdmin("account-verification", "/admin/account-verification/" + accountId);
  if (!UUID_RE.test(accountId)) notFound();
  const section = SECTIONS.find((s) => s.slug === "account-verification");
  const panel = section?.panels[0];
  const loaded = section && panel
    ? await loadPanel(supabase, panel, { status: null, q: accountId, page: 1 })
    : { rows: [], hasNext: false, error: "Section unavailable" };
  const row = loaded.rows.find((r) => String(r.id ?? r.account_id ?? "") === accountId) ?? loaded.rows[0] ?? null;
  const approveDto = permissions.has("verification.review") ? toActionDto("verify-approve", "primary") : null;
  const rejectDto = permissions.has("verification.review") ? toActionDto("verify-reject", "danger") : null;
  return (
    <AdminShell permissions={permissions} current="account-verification" email={email}>
      <h1 className="text-2xl font-bold tracking-tight">Account Verification Detail</h1>
      <div className={`${cardCls} mt-4 space-y-3`}>
        <p className="text-sm text-slate-700">Account ID: <span className="font-mono">{accountId}</span></p>
        {loaded.error ? <p className="text-sm text-red-700">{loaded.error}</p> : null}
        {row ? <KeyValues data={row} /> : <p className="text-sm text-slate-600">No verification record found for this account.</p>}
      </div>
      {approveDto || rejectDto ? (
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          {approveDto ? <div className={cardCls}><AdminActionForm action={approveDto} rowId={accountId} requestId={"req-approve-" + accountId} /></div> : null}
          {rejectDto ? <div className={cardCls}><AdminActionForm action={rejectDto} rowId={accountId} requestId={"req-reject-" + accountId} /></div> : null}
        </div>
      ) : null}
    </AdminShell>
  );
}
