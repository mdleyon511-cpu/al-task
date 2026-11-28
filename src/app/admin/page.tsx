import { Suspense } from "react";
import { AdminShell, KeyValues } from "@/components/phase06/AdminView";
import { requireAdmin } from "@/lib/admin/server";
import { cardCls } from "@/components/phase06/ui";
import { dt } from "@/lib/phase06/pages";

export default function AdminDashboardPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-slate-600">Loading...</div>}>
      <AdminDashboardContent />
    </Suspense>
  );
}
async function AdminDashboardContent() {
  const { supabase, permissions, email } = await requireAdmin(null, "/admin");
  const canStats = permissions.has("dashboard.view");
  const db = supabase as unknown as { rpc(fn: string): PromiseLike<{ data: unknown; error: unknown }> };
  const stats = canStats ? await db.rpc("admin_dashboard_stats") : null;
  const data = stats && !stats.error ? (stats.data as Record<string, unknown>) : null;
  return (
    <AdminShell permissions={permissions} current={null} email={email}>
      <h1 className="text-2xl font-bold tracking-tight">Admin Dashboard</h1>
      <p className="mt-1 text-sm text-slate-700">Live counts from the database. Nothing here is estimated.</p>
      {!canStats ? <div className={`${cardCls} mt-4`}><p className="text-sm text-slate-800">Your role does not include the dashboard. Use the menu to open the sections you can manage.</p></div>
        : data ? <div className="mt-4 space-y-2"><KeyValues data={data} /><p className="text-xs text-slate-600">Generated {dt(data.generated_at)}</p></div>
        : <p role="alert" className="mt-4 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">The dashboard could not be loaded.</p>}</AdminShell>
  );
}
