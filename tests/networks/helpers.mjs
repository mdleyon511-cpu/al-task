// Shared test helpers (Phase 05). In-memory stand-ins for the signed-in user's Supabase client.
export const ME = "11111111-1111-1111-1111-111111111111";
export const OTHER = "22222222-2222-2222-2222-222222222222";
export const NET_IG = "aaaaaaaa-0000-0000-0000-000000000001";
export const NET_YT = "aaaaaaaa-0000-0000-0000-000000000002";

/** Applies eq / order / limit really, so a loader that forgets the owner filter leaks rows and fails. */
export function mockDb(tables, opts = {}) {
  const log = [];
  const from = (table) => {
    const q = { table, columns: null, filters: [], order: null, limit: null };
    log.push(q);
    const run = async () => {
      if (opts.throwOn === table) throw new Error("boom: network down");
      if (opts.errorOn === table) return { data: null, error: { message: "secret db detail", code: "XX000" } };
      let rows = [...(tables[table] ?? [])];
      for (const f of q.filters) rows = rows.filter((r) => (f.op === "eq" ? r[f.col] === f.val : f.op === "in" ? f.val.includes(r[f.col]) : true));
      if (q.order) rows.sort((a, b) => (String(a[q.order.col]) < String(b[q.order.col]) ? 1 : -1) * (q.order.asc ? -1 : 1));
      if (q.limit !== null) rows = rows.slice(0, q.limit);
      return { rows };
    };
    const b = {
      select(c) { q.columns = c; return b; },
      eq(col, val) { q.filters.push({ op: "eq", col, val }); return b; },
      in(col, val) { q.filters.push({ op: "in", col, val }); return b; },
      gte() { return b; },
      order(col, o) { q.order = { col, asc: o?.ascending !== false }; return b; },
      limit(n) { q.limit = n; return b; },
      async maybeSingle() { const r = await run(); return r.error ? r : { data: r.rows[0] ?? null, error: null }; },
      then(res, rej) { return run().then((r) => (r.error ? r : { data: r.rows, error: null })).then(res, rej); },
    };
    return b;
  };
  return { db: { from }, log };
}

/** Client for the flows: records rpc calls; `rpc` behaviour is injectable. */
export function flowClient({ networks = [{ id: NET_IG, slug: "instagram", is_enabled: true }], rpc } = {}) {
  const calls = [];
  const client = {
    from(table) {
      const q = { table, col: null, val: null };
      return { select() { return { eq(col, val) { q.col = col; q.val = val; return { async maybeSingle() { calls.push({ kind: "from", ...q }); return { data: networks.find((n) => n[q.col] === q.val) ?? null, error: null }; } }; } }; } };
    },
    async rpc(fn, args) { calls.push({ kind: "rpc", fn, args }); return rpc ? rpc(fn, args) : { data: "bbbbbbbb-0000-0000-0000-000000000001", error: null }; },
  };
  return { client, calls };
}
export const okLimiter = { hit: () => ({ ok: true, retryAfterSec: 0 }) };
export const user = { id: ME, emailConfirmed: true };
