#!/usr/bin/env node
// Encrypted backup of database, Auth data and Storage objects.
// Usage: node scripts/recovery/backup.mjs --ref <ref|local> --recipient <age1...> --out <dir>
// Env:   SOURCE_DB_URL, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY. Needs psql, age, tar and Docker (supabase CLI).
import { createClient } from "@supabase/supabase-js";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { REPO_ROOT, assertEndpoints, parseArgs, query, redact, requireEnv, run, safeObjectPath, sha256, sha256File, sql, checkInterrupted, diffRows, trapSignals } from "./lib.mjs";

const args = parseArgs(process.argv.slice(2));
const { ref, recipient, out } = args;
if (!ref || !recipient?.startsWith("age1") || !out) throw new Error("--ref, --recipient (age public key) and --out are required.");
const dbUrl = requireEnv("SOURCE_DB_URL");
const apiUrl = requireEnv("SUPABASE_URL");
const serviceKey = requireEnv("SUPABASE_SERVICE_ROLE_KEY");
assertEndpoints({ ref, dbUrl, apiUrl });

trapSignals();
process.umask(0o077);
const work = mkdtempSync(path.join(tmpdir(), "al-task-backup-"));
const id = `${ref}-${new Date().toISOString().replace(/[:.]/g, "-")}`;
const startedAt = new Date().toISOString();

try {
  const [[unsupported]] = query(dbUrl, ["-c",
    "select (select count(*) from vault.secrets) + coalesce((xpath('/row/c/text()', query_to_xml(case when to_regclass('cron.job') is null then 'select 0 c' else 'select count(*) c from cron.job' end, false, true, '')))[1]::text::int, 0)"]);
  if (unsupported !== "0") throw new Error("Vault secrets or cron jobs exist. This tool does not back them up, so it stops instead of omitting them.");

  // The dumps run one after another. State is captured before and after; any write in between fails the backup.
  // Every known AL Task file-path column is checked against storage.objects before any bytes are exported.
  // The SQL returns only source names and aggregate counts; object paths and user identifiers never enter logs.
  const storageReferenceAudit = () => {
    const rows = query(dbUrl, ["-f", sql("storage-references.sql")]);
    const gaps = rows.filter(([, available, , missing]) => available !== "t" || Number(missing) > 0);
    if (gaps.length) {
      const details = gaps.map(([source, available, , missing]) =>
        available !== "t" ? `${source}: source table/column unavailable` : `${source}: ${missing} referenced object(s) missing`);
      throw new Error(`Storage reference audit failed: ${details.join("; ")}. Restore readiness is incomplete.`);
    }
    return rows;
  };
  const snapshot = () => ({
    counts: query(dbUrl, ["-f", sql("data-checks.sql")]),
    objects: query(dbUrl, ["-c", "select bucket_id, name, md5(row(owner_id, updated_at, metadata)::text) from storage.objects order by 1, 2"]),
    storageReferences: storageReferenceAudit(),
  });
  const before = snapshot();

  const cli = path.join(REPO_ROOT, "node_modules/.bin/supabase");
  const dump = (file, extra) => {
    run(cli, ["db", "dump", `--remote=${dbUrl}`, `--file=${path.join(work, file)}`, ...extra]);
    if (!statSync(path.join(work, file)).size) throw new Error(`${file} is empty.`);
  };
  dump("roles.sql", ["--role-only"]);
  dump("schema.sql", []);
  // storage.objects is left out: the Storage API recreates these rows when the real bytes are uploaded.
  dump("data.sql", ["--data-only", "--use-copy", "--exclude=storage.objects,storage.buckets_vectors,storage.vector_indexes,storage.buckets_analytics"]);
  dump("history_schema.sql", ["--schema=supabase_migrations"]);
  dump("history_data.sql", ["--schema=supabase_migrations", "--data-only", "--use-copy"]);
  writeFileSync(path.join(work, "custom.sql"), query(dbUrl, ["-f", sql("custom-auth-storage.sql")]).map((r) => r.join("\t")).join("\n") + "\n");

  const fingerprint = query(dbUrl, ["-f", sql("fingerprint.sql")]);

  // Text of every CHECK constraint, so the restore can tell re-bracketing from a real change.
  const checks = query(dbUrl, ["-c",
    "set search_path = ''; select json_build_object('name', n.nspname||'.'||c.relname||'.'||k.conname, 'table', format('%I.%I', n.nspname, c.relname), 'def', pg_get_constraintdef(k.oid)) from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace where k.contype='c' and n.nspname in ('public','private')",
  ]).map((r) => JSON.parse(r.join("\t")));

  // Object list comes from the database, so nothing is silently skipped by API paging.
  const objects = query(dbUrl, ["-c",
    "select json_build_object('bucket',bucket_id,'name',name,'owner_id',owner_id,'type',metadata->>'mimetype','size',(metadata->>'size')::bigint,'cache',metadata->>'cacheControl') from storage.objects order by bucket_id,name",
  ]).map((r) => JSON.parse(r.join("\t")));
  const client = createClient(apiUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  for (const o of objects) {
    checkInterrupted();
    const { data, error } = await client.storage.from(o.bucket).download(o.name);
    if (error) throw new Error(`Storage download failed in bucket ${o.bucket}.`);
    const bytes = Buffer.from(await data.arrayBuffer());
    if (bytes.length !== o.size) throw new Error(`Storage size mismatch in bucket ${o.bucket}.`);
    o.sha256 = sha256(bytes);
    const file = safeObjectPath(path.join(work, "storage"), o.bucket, o.name);
    try {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, bytes, { flag: "wx" });
    } catch {
      throw new Error(`Unable to stage a Storage object from bucket ${o.bucket}; object path suppressed.`);
    }
  }

  const after = snapshot();
  const moved = [diffRows(before.counts, after.counts), diffRows(before.objects, after.objects),
    diffRows(before.storageReferences, after.storageReferences)].flatMap((d) => Object.values(d).flat());
  if (moved.length) throw new Error("Data changed while the backup ran. Turn on maintenance mode, stop jobs and retry; sensitive diff details were suppressed.");
  const counts = before.counts;

  const names = ["roles.sql", "schema.sql", "data.sql", "history_schema.sql", "history_data.sql", "custom.sql"];
  const files = [];
  for (const name of names) files.push({ path: name, sha256: await sha256File(path.join(work, name)) });
  for (const o of objects) files.push({ path: path.posix.join("storage", o.bucket, o.name), sha256: o.sha256 });
  writeFileSync(path.join(work, "manifest.json"), JSON.stringify({
    format: "al-task-recovery", version: 1, id, source_ref: ref, started_at: startedAt, finished_at: new Date().toISOString(),
    git_commit: run("git", ["-C", REPO_ROOT, "rev-parse", "HEAD"]).trim(), files, objects, counts, fingerprint, checks,
    storage_reference_audit: before.storageReferences,
  }));

  mkdirSync(out, { recursive: true });
  const tar = path.join(work, "..", `${path.basename(work)}.tar`);
  const bundle = path.join(out, `${id}.tar.age`);
  try {
    run("tar", ["-C", work, "-cf", tar, "."]);
    run("age", ["-r", recipient, "-o", bundle, tar]);
  } finally {
    rmSync(tar, { force: true });
  }
  // Non-sensitive audit record: totals and hashes only.
  writeFileSync(`${bundle}.audit.json`, JSON.stringify({
    id, source_ref: ref, started_at: startedAt, finished_at: new Date().toISOString(),
    bundle_sha256: await sha256File(bundle), bundle_bytes: statSync(bundle).size,
    storage_objects: objects.length, storage_bytes: objects.reduce((n, o) => n + o.size, 0),
    storage_reference_sources_checked: before.storageReferences.length,
    storage_references_checked: before.storageReferences.reduce((n, row) => n + Number(row[2]), 0),
  }, null, 2) + "\n");
  console.log("NOT included: Auth settings and provider secrets, JWT signing keys, Edge Function secrets, project settings, object user metadata and timestamps.");
  console.log(`Backup created: ${path.basename(bundle)} (${objects.length} Storage objects). Restore is NOT yet verified.`);
} catch (error) {
  console.error(`Backup FAILED: ${redact(error.message)}`);
  process.exitCode = 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}
