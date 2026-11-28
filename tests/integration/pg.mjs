// Test-only bridge: runs SQL through psql against a SCRATCH database (never Production) as `authenticated` / `service_role`.
// Gate: set ALTASK_TEST_DB (and optionally PGHOST / PGPORT / PGUSER) to a database built from supabase/migrations on a scratch Postgres.
import { spawnSync } from "node:child_process";

export const DB = process.env.ALTASK_TEST_DB || "";
export const available = () => {
  if (!DB) return false;
  const r = spawnSync("psql", ["-X", "-q", "-At", "-d", DB, "-c", "select 1"], { encoding: "utf8" });
  return r.status === 0;
};
const lit = (v) => (v === null || v === undefined ? "null" : typeof v === "boolean" || typeof v === "number" ? String(v) : typeof v === "object" ? `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb` : `'${String(v).replace(/'/g, "''")}'`);

export function sql(text, { role = "postgres", uid = null } = {}) {
  const pre = role === "postgres" ? "" : `set local role ${role}; set local "request.jwt.claims" to '${JSON.stringify(uid ? { sub: uid, role } : { role })}';`;
  const r = spawnSync("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", DB, "-c", `begin; ${pre} ${text}; commit;`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) {
    const m = /ERROR:\s+(.*)/.exec(r.stderr);
    return { data: null, error: { message: m ? m[1] : r.stderr.trim(), code: /\bcheck_violation\b/.test(r.stderr) ? "23514" : undefined } };
  }
  const lines = r.stdout.split("\n").filter((l) => l && !/^(BEGIN|COMMIT|SET)$/.test(l));
  return { data: lines.length ? JSON.parse(lines[lines.length - 1]) : null, error: null };
}
export const rows = (query, opts) => sql(`select coalesce(json_agg(t),'[]'::json)::jsonb from (${query}) t`, opts);

export function rpc(role, uid) {
  return (fn, args) => {
    const named = Object.entries(args).map(([k, v]) => `${k} => ${lit(v)}`).join(", ");
    const r = sql(`select coalesce(json_agg(to_json(t)),'[]'::json)::jsonb from public.${fn}(${named}) as t`, { role, uid });
    if (r.error) return Promise.resolve(r);
    let d = r.data;
    // Scalar-returning functions come back as [value] (a boolean/uuid/text is not an object): unwrap them, like PostgREST does.
    if (Array.isArray(d) && d.length === 1 && (d[0] === null || typeof d[0] !== "object")) d = d[0];
    else if (Array.isArray(d) && d.length === 1 && Object.keys(d[0]).length === 1 && fn in d[0]) d = d[0][fn];
    return Promise.resolve({ data: d, error: null });
  };
}
export function userClient(uid) {
  return {
    rpc: rpc("authenticated", uid),
    from: (table) => ({ select: (cols) => ({ eq: (col, val) => ({ maybeSingle: () => {
      const r = rows(`select ${cols} from public.${table} where ${col} = ${lit(val)}`, { role: "authenticated", uid });
      return Promise.resolve(r.error ? r : { data: r.data[0] ?? null, error: null });
    } }) }) }),
  };
}
export function serviceClient() {
  return {
    rpc: rpc("service_role", null),
    requestRow: (id) => { const r = rows(`select * from public.network_account_verification_requests where id = ${lit(id)}`, { role: "service_role" }); return Promise.resolve(r.error ? r : { data: r.data[0] ?? null, error: null }); },
    insertAttempt: (row) => {
      const cols = ["request_id", "screenshot_path", "result", ...(row.failure_reason ? ["failure_reason"] : [])];
      const vals = cols.map((c) => lit(row[c]));
      const r = sql(`with t as (insert into public.network_account_verification_attempts (${cols.join(",")}) values (${vals.join(",")}) returning attempt_number) select coalesce(json_agg(t),'[]'::json)::jsonb from t`, { role: "service_role" });
      return Promise.resolve(r.error ? r : { data: r.data[0] ?? null, error: null });
    },
  };
}
