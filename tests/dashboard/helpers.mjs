// In-memory stand-in for the signed-in user's Supabase client. It really applies
// the filters the loaders send (eq / in / gte / order / limit), so a loader that
// forgets an owner filter would leak other users' rows into the result and fail the tests.
export function mockDb(tables, opts = {}) {
  const log = [];
  const from = (table) => {
    const q = { table, columns: null, filters: [], order: null, limit: null };
    log.push(q);
    const run = async () => {
      if (opts.throwOn === table) throw new Error("boom: network down");
      if (opts.errorOn === table) return { data: null, error: { message: "secret db detail", code: "XX000" } };
      let rows = [...(tables[table] ?? [])];
      for (const f of q.filters) {
        rows = rows.filter((r) =>
          f.op === "eq" ? r[f.col] === f.val
          : f.op === "in" ? f.val.includes(r[f.col])
          : f.op === "gte" ? String(r[f.col]) >= f.val : true);
      }
      if (q.order) rows.sort((a, b) => (String(a[q.order.col]) < String(b[q.order.col]) ? 1 : -1) * (q.order.asc ? -1 : 1));
      if (q.limit !== null) rows = rows.slice(0, q.limit);
      return { rows, error: null };
    };
    const builder = {
      select(c) { q.columns = c; return builder; },
      eq(col, val) { q.filters.push({ op: "eq", col, val }); return builder; },
      in(col, val) { q.filters.push({ op: "in", col, val }); return builder; },
      gte(col, val) { q.filters.push({ op: "gte", col, val }); return builder; },
      order(col, o) { q.order = { col, asc: o?.ascending !== false }; return builder; },
      limit(n) { q.limit = n; return builder; },
      async maybeSingle() { const r = await run(); return r.error ? r : { data: r.rows[0] ?? null, error: null }; },
      then(res, rej) { return run().then((r) => (r.error ? r : { data: r.rows, error: null })).then(res, rej); },
    };
    return builder;
  };
  return { db: { from }, log };
}
export const ME = "11111111-1111-1111-1111-111111111111";
export const OTHER = "22222222-2222-2222-2222-222222222222";
