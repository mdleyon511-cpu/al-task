import Link from "next/link";
import { AdminPanelView, AdminShell, KeyValues } from "./AdminView";
import { WebsiteSettingsPanel } from "./WebsiteSettingsPanel";
import { readWebsiteSettings, WEBSITE_SETTING_KEYS } from "@/lib/settings/website";
import { requireAdmin } from "@/lib/admin/server";
import { loadPanel, readFilters, type Sp } from "@/lib/admin/loader";
import type { Section } from "@/lib/admin/core/sections";

type Db = Parameters<typeof loadPanel>[0];

/** One server component for every non-dashboard section. requireAdmin(slug) runs first: no admin role -> 404, no permission -> /admin. */
export async function SectionView({ slug, searchParams }: { slug: string; searchParams: Promise<Sp> }) {
  const { supabase, permissions, email, section } = await requireAdmin(slug, `/admin/${slug}`);
  const sec = section as Section;
  const sp = await searchParams;
  const db = supabase as unknown as Db;

  if (sec.id === "settings") {
    const { data, error } = await supabase
      .from("site_settings")
      .select("key,value")
      .in("key", [...WEBSITE_SETTING_KEYS])
      .eq("is_public", true);
    const initialSettings = readWebsiteSettings((data ?? []) as Array<{ key: string; value: unknown }>);
    return (
      <AdminShell permissions={permissions} current={sec.slug} email={email}>
        <h1 className="text-2xl font-bold tracking-tight">{sec.title}</h1>
        <p className="mt-1 text-sm text-slate-700">{sec.summary}</p>
        <WebsiteSettingsPanel initialSettings={initialSettings} canManage={permissions.has("settings.manage")} loadError={!!error} />
      </AdminShell>
    );
  }
  const multi = sec.panels.length > 1;
  const panels = await Promise.all(sec.panels.map(async (p) => ({ p, d: await loadPanel(db, p, readFilters(p, multi, sp)) })));
  let analytics: { data: Record<string, unknown> | null; error: boolean } | null = null;
  if (sec.id === "analytics") { const r = await db.rpc("admin_analytics_summary"); analytics = { data: r.error ? null : (r.data as Record<string, unknown>), error: !!r.error }; }
  return (
    <AdminShell permissions={permissions} current={sec.slug} email={email}>
      <h1 className="text-2xl font-bold tracking-tight">{sec.title}</h1>
      <p className="mt-1 text-sm text-slate-700">{sec.summary}</p>
      {sec.scopeNote ? <p role="note" className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">{sec.scopeNote}</p> : null}
      {analytics ? <div className="mt-4">{analytics.data ? <KeyValues data={analytics.data} /> : <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">Analytics could not be loaded.</p>}</div> : null}
      {panels.map(({ p, d }) => (
        <AdminPanelView key={p.id} section={sec} panel={p} data={d} sp={sp} permissions={permissions}
          extraLinks={sec.id === "verification"
            ? (row) => <Link className="text-xs font-semibold text-indigo-700 underline" href={`/admin/account-verification/${String(row.account_id)}`}>Open evidence</Link>
            : sec.id === "account-appeals"
              ? (row) => <Link className="text-xs font-semibold text-indigo-700 underline" href={`/admin/account-appeals/${String(row.appeal_id)}`}>Review appeal</Link>
              : undefined} />
      ))}
    </AdminShell>
  );
}
