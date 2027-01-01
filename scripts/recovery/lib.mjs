// Shared guards and helpers for AL Task backup/restore. Never log connection strings, keys or row data.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { createReadStream, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

export const PRODUCTION_REF = "wcflyotjvxekzfwgrzmr";
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const sql = (name) => path.join(REPO_ROOT, "supabase/recovery", name);
const REF = /^[a-z0-9]{20}$/;
const LOCAL = new Set(["127.0.0.1", "localhost"]);

// A target is either the local stack (ref "local") or one hosted project, and both URLs must name it.
export function assertEndpoints({ ref, dbUrl, apiUrl }) {
  const db = new URL(dbUrl);
  const api = new URL(apiUrl);
  if (ref === "local") {
    if (!LOCAL.has(db.hostname) || !LOCAL.has(api.hostname)) throw new Error("ref 'local' requires local database and API URLs.");
    return;
  }
  if (!REF.test(ref)) throw new Error("Project ref must be 'local' or 20 lowercase characters.");
  if (api.protocol !== "https:" || api.hostname !== `${ref}.supabase.co`) throw new Error("API URL does not belong to the declared project ref.");
  const direct = db.hostname === `db.${ref}.supabase.co`;
  const pooler = db.hostname.endsWith(".pooler.supabase.com") && decodeURIComponent(db.username) === `postgres.${ref}`;
  if (!direct && !pooler) throw new Error("Database URL does not belong to the declared project ref.");
}

export function assertRestoreTarget({ ref, sourceRef, approvedRef }) {
  if (ref === PRODUCTION_REF) throw new Error("Restore refused: Production is never a restore target.");
  if (ref === "local") return;
  if (ref === sourceRef) throw new Error("Restore refused: source and target are the same project.");
  if (approvedRef !== ref) throw new Error("Restore refused: set AL_TASK_DISPOSABLE_RESTORE_TARGET_REF to the exact approved disposable target.");
}

export function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i]?.startsWith("--") || argv[i + 1] === undefined) throw new Error("Arguments must be --name value pairs.");
    out[argv[i].slice(2)] = argv[i + 1];
  }
  return out;
}

export function requireEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Environment variable ${name} is required.`);
  return value;
}

export const redact = (text) => String(text)
  .replace(/postgres(ql)?:\/\/\S+/g, "postgresql://[redacted]")
  .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, "[redacted-jwt]")
  .replace(/sb_secret_[\w-]+/g, "[redacted-key]");

// The connection string goes through PG* variables, so it never shows up in the process list of psql.
export function psql(dbUrl, args) {
  const u = new URL(dbUrl);
  // Inherited PG* variables (PGHOSTADDR, PGSERVICE, ...) could redirect psql away from the validated host.
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("PG")));
  const ca = process.env.AL_TASK_DB_SSLROOTCERT;
  const env = {
    ...inherited, ...(ca && !LOCAL.has(u.hostname) ? { PGSSLROOTCERT: ca } : {}), PGHOST: u.hostname, PGPORT: u.port || "5432", PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password), PGDATABASE: u.pathname.slice(1) || "postgres",
    PGSSLMODE: LOCAL.has(u.hostname) ? "disable" : ca ? "verify-full" : "require",
  };
  try {
    return run("psql", ["-X", "-q", "-v", "ON_ERROR_STOP=1", ...args], { env });
  } catch {
    // PostgreSQL diagnostics can echo row values or user-controlled text; never send them to CI logs.
    throw new Error("PostgreSQL command failed; detailed diagnostics were suppressed to protect database contents.");
  }
}

export const query = (dbUrl, args) => psql(dbUrl, ["-A", "-t", "-F", "\t", ...args]).split("\n").filter(Boolean).map((l) => l.split("\t"));

// With a handler installed a signal no longer kills the process outright, so `finally` can remove plaintext.
let interrupted = false;
export function trapSignals() {
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(s, () => { interrupted = true; });
}
export function checkInterrupted() {
  if (interrupted) throw new Error("Interrupted by signal.");
}

export function run(cmd, args, options = {}) {
  checkInterrupted();
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 28, ...options });
  if (r.status !== 0) {
    // Command diagnostics may contain user-controlled rows or Storage paths; keep logs value-free.
    throw new Error(`${path.basename(cmd)} failed (exit code ${r.status ?? "unknown"}); diagnostic output suppressed.`);
  }
  return r.stdout;
}

export const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");

export async function sha256File(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

export function safeObjectPath(root, bucket, name) {
  const parts = [bucket, ...String(name).split("/")];
  if (parts.some((p) => !p || p === "." || p === ".." || p.includes("\\") || /[\u0000-\u001f]/.test(p))) throw new Error("Unsafe Storage object path.");
  return path.join(root, ...parts);
}

export async function verifyFiles(dir, manifest) {
  for (const f of manifest.files) {
    const file = path.resolve(dir, f.path);
    if (!file.startsWith(path.resolve(dir) + path.sep)) throw new Error("Recovery bundle contains an unsafe file path; restore stopped.");
    let actual;
    try {
      actual = await sha256File(file);
    } catch {
      throw new Error("Recovery bundle is missing a required file; restore stopped.");
    }
    if (actual !== f.sha256) throw new Error("Recovery bundle checksum mismatch; restore stopped.");
  }
}

export const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));

export function diffRows(expected, actual) {
  const key = (r) => r.slice(0, -1).join(" ");
  const a = new Map(expected.map((r) => [key(r), r.at(-1)]));
  const b = new Map(actual.map((r) => [key(r), r.at(-1)]));
  return {
    missing: [...a.keys()].filter((k) => !b.has(k)),
    extra: [...b.keys()].filter((k) => !a.has(k)),
    changed: [...a.keys()].filter((k) => b.has(k) && a.get(k) !== b.get(k)),
  };
}
