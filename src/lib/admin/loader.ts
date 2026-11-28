import "server-only";
import type { Panel } from "./core/sections";

type Rpc = { rpc(fn: string, args?: Record<string, unknown>): PromiseLike<{ data: any; error: { message: string } | null }>; from(t: string): any }; // eslint-disable-line @typescript-eslint/no-explicit-any
export const ADMIN_PAGE_SIZE = 25;
export type Sp = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined): string => (Array.isArray(v) ? v[0] ?? "" : v ?? "");
/** Filter param name: panel-prefixed when a section has several panels. */
export const paramName = (multi: boolean, panelId: string, name: string) => (multi ? `${panelId}.${name}` : name);

export function readFilters(panel: Panel, multi: boolean, sp: Sp) {
  const out: { status: string | null; q: string | null; page: number } = { status: null, q: null, page: 1 };
  for (const f of panel.filters ?? []) {
    const v = one(sp[paramName(multi, panel.id, f.name)]).trim();
    if (f.kind === "search") out.q = v ? v.slice(0, 60).replace(/[%_,()*\\]/g, "") || null : null;
    else if (f.options?.includes(v)) out.status = v; // allow-list: unknown values are ignored
  }
  const p = Number(one(sp[paramName(multi, panel.id, "page")]));
  out.page = Number.isInteger(p) && p >= 1 && p <= 10_000 ? p : 1;
  return out;
}

export type PanelData = { rows: Array<Record<string, unknown>>; hasNext: boolean; error: string | null };

/** Runs with the Admin's OWN session: the database (RLS / permission-checked RPC) is the authority, not this code. */
export async function loadPanel(db: Rpc, panel: Panel, f: ReturnType<typeof readFilters>): Promise<PanelData> {
  const limit = ADMIN_PAGE_SIZE + 1, offset = (f.page - 1) * ADMIN_PAGE_SIZE;
  try {
    let rows: Array<Record<string, unknown>> = [];
    const s = panel.source;
    if (s.kind === "rpc") {
      const vals = { status: f.status, search: f.q, limit, offset, type: null as string | null };
      const args: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(s.args)) args[k] = vals[v];
      const r = await db.rpc(s.fn, args);
      if (r.error) return { rows: [], hasNext: false, error: "This list could not be loaded (you may lack permission, or the database refused the request)." };
      rows = (r.data ?? []) as Array<Record<string, unknown>>;
    } else {
      let q = db.from(s.table).select(s.select).order(s.order.col, { ascending: !!s.order.asc });
      for (const [k, v] of Object.entries(s.extra ?? {})) q = q.eq(k, v);
      if (f.status && s.statusCol) q = q.eq(s.statusCol, f.status);
      if (f.q && s.searchCols?.length) q = q.or(s.searchCols.map((c) => `${c}.ilike.%${f.q}%`).join(","));
      const r = await q.range(offset, offset + limit - 1);
      if (r.error) return { rows: [], hasNext: false, error: "This list could not be loaded (you may lack permission, or the database refused the request)." };
      rows = (r.data ?? []) as Array<Record<string, unknown>>;
    }
    return { rows: rows.slice(0, ADMIN_PAGE_SIZE), hasNext: rows.length > ADMIN_PAGE_SIZE, error: null };
  } catch { return { rows: [], hasNext: false, error: "This list could not be loaded." }; }
}
