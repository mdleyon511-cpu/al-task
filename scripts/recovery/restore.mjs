#!/usr/bin/env node
// Restore a bundle into a BLANK, non-Production target and verify it.
// Usage: node scripts/recovery/restore.mjs --ref <ref|local> --bundle <file.tar.age> --identity <age key file> --report <file>
//        --sha256 <bundle_sha256 from the separately stored audit record>
// Env:   TARGET_DB_URL, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, AL_TASK_DISPOSABLE_RESTORE_TARGET_REF (hosted only).
import { createClient } from "@supabase/supabase-js";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { assertEndpoints, assertRestoreTarget, diffRows, parseArgs, psql, query, readJson, redact, requireEnv, run, safeObjectPath, sha256, sha256File, sql, verifyFiles, checkInterrupted, trapSignals } from "./lib.mjs";

const args = parseArgs(process.argv.slice(2));
const { ref, bundle, identity, report, sha256: expectedSha } = args;
if (!ref || !bundle || !identity || !report || !expectedSha) throw new Error("--ref, --bundle, --identity, --report and --sha256 are required.");
const dbUrl = requireEnv("TARGET_DB_URL");
const apiUrl = requireEnv("SUPABASE_URL");
const serviceKey = requireEnv("SUPABASE_SERVICE_ROLE_KEY");
assertEndpoints({ ref, dbUrl, apiUrl });

trapSignals();
process.umask(0o077);
const work = mkdtempSync(path.join(tmpdir(), "al-task-restore-"));
const startedAt = Date.now();
const lit = (v) => (v === null ? "null" : `'${String(v).replaceAll("'", "''")}'`);

try {
  // The bundle carries SQL that runs as postgres, and anyone with the public key can encrypt one.
  if ((await sha256File(bundle)) !== expectedSha) throw new Error("Bundle does not match the audit record. Restore stopped.");
  const tar = path.join(work, "bundle.tar");
  run("age", ["-d", "-i", identity, "-o", tar, bundle]);
  run("tar", ["-C", work, "-xf", tar]);
  rmSync(tar);
  const manifest = readJson(path.join(work, "manifest.json"));
  if (manifest.format !== "al-task-recovery" || manifest.version !== 1) throw new Error("Unsupported bundle.");
  assertRestoreTarget({ ref, sourceRef: manifest.source_ref, approvedRef: process.env.AL_TASK_DISPOSABLE_RESTORE_TARGET_REF });
  const required = ["roles.sql", "schema.sql", "data.sql", "history_schema.sql", "history_data.sql", "custom.sql"];
  if (required.some((n) => !manifest.files.some((f) => f.path === n)) || !manifest.fingerprint?.length || !manifest.counts?.length) throw new Error("Bundle is incomplete.");
  await verifyFiles(work, manifest);

  const [[tables, users, objects]] = query(dbUrl, ["-c",
    "select (select count(*) from pg_tables where schemaname in ('public','private')), (select count(*) from auth.users), (select count(*) from storage.objects)"]);
  if (tables !== "0" || users !== "0" || objects !== "0") throw new Error("Restore refused: target is not blank.");

  const f = (name) => path.join(work, name);
  psql(dbUrl, ["--single-transaction", "-f", sql("privileges.sql"), "-f", f("roles.sql"), "-f", f("schema.sql"),
    "-c", "set session_replication_role = replica", "-f", f("data.sql")]);
  psql(dbUrl, ["--single-transaction", "-f", f("history_schema.sql"), "-f", f("history_data.sql")]);
  psql(dbUrl, ["--single-transaction", "-f", f("custom.sql")]);

  const client = createClient(apiUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  let verifiedObjects = 0;
  for (const o of manifest.objects) {
    checkInterrupted();
    const bytes = readFileSync(safeObjectPath(path.join(work, "storage"), o.bucket, o.name));
    const options = { upsert: false, contentType: o.type || "application/octet-stream" };
    const cache = /max-age=(\d+)/.exec(o.cache || "");
    if (cache) options.cacheControl = cache[1];
    const { error } = await client.storage.from(o.bucket).upload(o.name, bytes, options);
    if (error) throw new Error(`Storage upload failed in bucket ${o.bucket}: ${error.message}`);
    const { data, error: readError } = await client.storage.from(o.bucket).download(o.name);
    if (readError || sha256(Buffer.from(await data.arrayBuffer())) !== o.sha256) throw new Error(`Restored checksum mismatch in bucket ${o.bucket}.`);
    const updated = query(dbUrl, ["-c", `update storage.objects set owner_id = ${lit(o.owner_id)} where bucket_id = ${lit(o.bucket)} and name = ${lit(o.name)} returning 1`]);
    if (updated.length !== 1) throw new Error(`Ownership could not be restored in bucket ${o.bucket}.`);
    verifiedObjects += 1;
  }

  const schema = diffRows(manifest.fingerprint, query(dbUrl, ["-f", sql("fingerprint.sql")]));
  const data = diffRows(manifest.counts, query(dbUrl, ["-f", sql("data-checks.sql")]));
  const fks = query(dbUrl, ["-f", sql("fk-orphans.sql")]);
  // A dump/reload can re-bracket a CHECK. Re-parse the source text on the target: an equal result means
  // the difference is only formatting; anything else stays a failure.
  schema.changed = schema.changed.filter((key) => {
    const check = manifest.checks.find((c) => key === `constraint ${c.name}`);
    if (!check) return true;
    const table = check.name.split(".");
    const [reparsed] = query(dbUrl, ["-c", `begin; set local search_path = ''; create temp table al_task_check (like ${check.table}); alter table pg_temp.al_task_check add constraint al_task_c ${check.def}; select pg_get_constraintdef(oid) from pg_constraint where conrelid = 'pg_temp.al_task_check'::regclass and conname = 'al_task_c'; rollback;`]);
    const [actual] = query(dbUrl, ["-c", `begin; set local search_path = ''; select pg_get_constraintdef(oid) from pg_constraint where conrelid = ${lit(check.table)}::regclass and conname = ${lit(table[2])}; rollback;`]);
    return !reparsed || !actual || reparsed.join("\t") !== actual.join("\t");
  });
  const orphans = fks.filter((r) => r[1] !== "0").map((r) => r[0]);
  const problems = [...Object.values(schema), ...Object.values(data)].reduce((n, a) => n + a.length, orphans.length);
  const result = {
    bundle_id: manifest.id, target_ref: ref, passed: problems === 0, seconds: Math.round((Date.now() - startedAt) / 1000),
    schema_objects_checked: manifest.fingerprint.length, tables_and_sequences_compared: manifest.counts.length, foreign_keys_checked: fks.length,
    storage_objects_verified: verifiedObjects, schema, data, fk_orphans: orphans,
  };
  writeFileSync(report, JSON.stringify(result, null, 2) + "\n");
  console.log(`Restore ${result.passed ? "VERIFIED" : "FAILED"}: ${result.schema_objects_checked} schema objects, ${result.tables_and_sequences_compared} table contents/sequences, ${fks.length} foreign keys, ${verifiedObjects} Storage checksums.`);
  if (!result.passed) {
    const lines = Object.entries({ schema, data }).flatMap(([area, d]) =>
      Object.entries(d).filter(([, list]) => list.length).map(([k, list]) => `${area} ${k} (${list.length}): ${list.slice(0, 25).join("; ")}`));
    console.error([...lines, `fk orphans: ${orphans.join(", ") || "none"}`].join("\n"));
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`Restore FAILED: ${redact(error.message)}`);
  process.exitCode = 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}
