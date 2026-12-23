import Link from "next/link";
import type { ReactNode } from "react";
import { AdminActionForm, type ActionDto } from "./AdminActionForm";
import { Empty } from "./ui";
import { actionById } from "@/lib/admin/core/actions";
import { cell, type Col, type Panel, type RowActionRef, type Section } from "@/lib/admin/core/sections";
import { visibleSections } from "@/lib/admin/core/access";
import { ADMIN_PAGE_SIZE, paramName, type PanelData, type Sp, readFilters } from "@/lib/admin/loader";
import { dt, money } from "@/lib/phase06/pages";
import { LanguageSwitcher } from "@/components/i18n/LanguageSwitcher";
import { LocalizedAdminLabel } from "@/components/i18n/LocalizedText";
import { ResponsiveRecords } from "@/components/responsive/ResponsiveRecords";

export function AdminShell({ permissions, current, email, children }: { permissions: ReadonlySet<string>; current: string | null; email: string; children: ReactNode }) {
  const items = visibleSections(permissions);
  const nav = (
    <ul className="space-y-0.5">
      {items.map((s) => {
        const href = s.id === "dashboard" ? "/admin" : `/admin/${s.slug}`;
        const active = (s.id === "dashboard" && current === null) || s.slug === current;
        return <li key={s.id}><Link href={href} aria-current={active ? "page" : undefined} className={`flex min-h-11 items-center rounded-lg px-3 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 ${active ? "bg-indigo-50 font-semibold text-indigo-900" : "text-slate-800 hover:bg-slate-100"}`}><LocalizedAdminLabel slug={s.slug} fallback={s.title} /></Link></li>;
      })}
    </ul>
  );
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3">
        <p className="text-sm font-bold">AL Task Admin</p>
        <div className="flex flex-wrap items-center justify-end gap-3">
          <LanguageSwitcher />
          <p className="text-xs text-slate-600" title="Signed-in Admin">{email}</p>
        </div>
      </header>
      <div className="mx-auto flex w-full max-w-[1400px] min-w-0 gap-4 px-3 py-4 sm:gap-6 sm:px-4 sm:py-6">
        <aside className="hidden w-60 shrink-0 lg:block"><nav aria-label="Admin sections">{nav}</nav></aside>
        <div className="min-w-0 flex-1">
          <details className="mb-4 rounded-xl border border-slate-200 bg-white lg:hidden">
            <summary className="flex min-h-11 cursor-pointer items-center px-3 py-2 text-sm font-semibold">Admin menu</summary>
            <nav aria-label="Admin sections (mobile)" className="border-t border-slate-100 p-2">{nav}</nav>
          </details>
          <main id="main">{children}</main>
        </div>
      </div>
    </div>
  );
}

function renderCell(col: Col, v: unknown): ReactNode {
  if (v === null || v === undefined || v === "") return <span className="text-slate-500">—</span>;
  switch (col.kind) {
    case "money": return money(v);
    case "date": return dt(v);
    case "bool": return v ? "Yes" : "No";
    case "int": return String(v);
    case "id": return <code className="text-xs">{String(v).slice(0, 8)}…</code>;
    case "badge": return <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-800">{String(v)}</span>;
    case "json": return <code className="break-all text-xs">{JSON.stringify(v)}</code>;
    case "evidence": return <a className="text-indigo-700 underline" href={`/admin/evidence?bucket=task-proofs&path=${encodeURIComponent(String(v))}`} target="_blank" rel="noopener noreferrer">View proof</a>;
    default: return <span className="break-words">{String(v)}</span>;
  }
}

function toDto(ref: RowActionRef, permissions: ReadonlySet<string>, row?: Record<string, unknown>): ActionDto | null {
  const def = actionById(ref.id);
  if (!def || !permissions.has(def.permission)) return null; // hidden (not authoritative: the server re-checks)
  const fields = def.fields.map((f) => {
    if (!f.valueFrom || !row) return { ...f };
    const value = cell(row, f.valueFrom);
    return f.kind === "bool"
      ? { ...f, defaultChecked: value === true }
      : { ...f, defaultValue: value === null || value === undefined ? "" : String(value) };
  });
  return { id: def.id, label: ref.label, tone: ref.tone, confirm: def.confirm, fields };
}

export function AdminPanelView({ section, panel, data, sp, permissions, extraLinks }: { section: Section; panel: Panel; data: PanelData; sp: Sp; permissions: ReadonlySet<string>; extraLinks?: (row: Record<string, unknown>) => ReactNode }) {
  const multi = section.panels.length > 1;
  const f = readFilters(panel, multi, sp);
  const base = section.id === "dashboard" ? "/admin" : `/admin/${section.slug}`;
  const href = (page: number) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) { const s = Array.isArray(v) ? v[0] : v; if (s && k !== paramName(multi, panel.id, "page")) p.set(k, s); }
    if (page > 1) p.set(paramName(multi, panel.id, "page"), String(page));
    const q = p.toString(); return `${base}${q ? `?${q}` : ""}`;
  };
  const actions = (panel.rowActions ?? []).map((r) => ({ ref: r, dto: toDto(r, permissions) })).filter((x): x is { ref: RowActionRef; dto: ActionDto } => x.dto !== null);
  const headerActions = (panel.headerActions ?? []).map((r) => ({ ref: r, dto: toDto(r, permissions) })).filter((x): x is { ref: RowActionRef; dto: ActionDto } => x.dto !== null);
  return (
    <section aria-labelledby={`p-${panel.id}`} className="mt-6">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <h2 id={`p-${panel.id}`} className="text-lg font-bold">{panel.title}</h2>
        {headerActions.length ? <div className="flex min-w-0 flex-wrap gap-2">{headerActions.map(({ dto }) => <AdminActionForm key={dto.id} action={dto} rowId="" requestId={crypto.randomUUID()} />)}</div> : null}
      </div>
      {panel.note ? <p className="mt-1 text-sm text-slate-700">{panel.note}</p> : null}
      {panel.filters?.length ? (
        <form method="get" className="mt-3 grid min-w-0 grid-cols-1 items-end gap-3 sm:grid-cols-2 xl:flex xl:flex-wrap" role="search">
          {Object.entries(sp).map(([k, v]) => { const s = Array.isArray(v) ? v[0] : v; const mine = (panel.filters ?? []).some((x) => paramName(multi, panel.id, x.name) === k) || k === paramName(multi, panel.id, "page"); return s && !mine ? <input key={k} type="hidden" name={k} value={s} /> : null; })}
          {panel.filters.map((fl) => {
            const name = paramName(multi, panel.id, fl.name); const id = `f-${panel.id}-${fl.name}`;
            return (
              <div key={fl.name}>
                <label htmlFor={id} className="block text-xs font-medium text-slate-800">{fl.label}</label>
                {fl.kind === "search" ? <input id={id} name={name} defaultValue={f.q ?? ""} maxLength={60} className="min-h-11 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm sm:w-64" />
                  : <select id={id} name={name} defaultValue={f.status ?? ""} className="min-h-11 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm sm:w-48"><option value="">All</option>{fl.options?.map((o) => <option key={o} value={o}>{o}</option>)}</select>}
              </div>
            );
          })}
          <button type="submit" className="min-h-11 w-full rounded-lg bg-slate-800 px-4 py-2 text-sm font-semibold text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-800 sm:w-auto">Apply</button>
        </form>
      ) : null}
      <div className="mt-3">
        {data.error ? <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">{data.error}</p>
          : data.rows.length === 0 ? <Empty>{panel.emptyText}</Empty> : (
          <ResponsiveRecords<Record<string, unknown>>
            caption={panel.title}
            rows={data.rows}
            rowKey={(row, index) => String(cell(row, panel.rowKey) ?? index) + "-" + index}
            columns={panel.columns.map((column) => ({
              key: column.key,
              label: column.label,
              render: (row) => renderCell(column, cell(row, column.key)),
            }))}
            renderActions={actions.length || extraLinks ? (row, index) => {
              const key = String(cell(row, panel.rowKey) ?? index);
              const visibleActions = actions.filter(({ ref }) => !ref.when || ref.when.in.includes(String(cell(row, ref.when.key))));
              return (
                <div className="flex min-w-0 flex-wrap items-start gap-2">
                  {extraLinks?.(row)}
                  {visibleActions.map(({ ref, dto }) => {
                    const rowDto = toDto(ref, permissions, row);
                    return rowDto ? <AdminActionForm key={dto.id} action={rowDto} rowId={key} requestId={crypto.randomUUID()} /> : null;
                  })}
                </div>
              );
            } : undefined}
          />)}
      </div>
      {f.page > 1 || data.hasNext ? (
        <nav aria-label={`${panel.title} pages`} className="mt-3 flex flex-wrap items-center gap-3 text-sm">
          {f.page > 1 ? <Link className="inline-flex min-h-11 items-center rounded-lg px-3 underline" href={href(f.page - 1)}>Previous</Link> : null}
          <span>Page {f.page} ({ADMIN_PAGE_SIZE} per page)</span>
          {data.hasNext ? <Link className="inline-flex min-h-11 items-center rounded-lg px-3 underline" href={href(f.page + 1)}>Next</Link> : null}
        </nav>) : null}
    </section>
  );
}

export function KeyValues({ data, labels }: { data: Record<string, unknown>; labels?: Record<string, string> }) {
  const moneyKey = /(revenue|amount|balance|total_usd|_usd|charged|paid|spent|deposited|earned|commission|penalt|value|unspent|available_total|reserved_total|wallet_)/;
  const flat: Array<[string, unknown]> = [];
  const walk = (o: unknown, prefix: string) => {
    if (o && typeof o === "object" && !Array.isArray(o)) for (const [k, v] of Object.entries(o)) walk(v, prefix ? `${prefix} · ${k}` : k);
    else flat.push([prefix, o]);
  };
  walk(data, "");
  return (
    <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {flat.filter(([k]) => k !== "generated_at").map(([k, v]) => (
        <div key={k} className="rounded-2xl border border-slate-200 bg-white p-4">
          <dt className="text-xs text-slate-600">{labels?.[k] ?? k.replace(/_/g, " ")}</dt>
          <dd className="mt-1 text-xl font-bold">{typeof v === "number" || typeof v === "string" ? (moneyKey.test(k) ? money(v) : String(v)) : v === null ? "—" : String(v)}</dd>
        </div>))}
    </dl>
  );
}
