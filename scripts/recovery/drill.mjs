#!/usr/bin/env node
// SYNTHETIC recovery drill on the local Supabase stack (CI). It is not a hosted or Production recovery test.
// Steps: replay all migrations -> seed synthetic Auth users and files -> encrypted backup -> destroy the stack ->
// start a blank stack -> restore -> verify schema, data, Auth, Storage, RLS -> prove the guards refuse bad input.
import { createClient } from "@supabase/supabase-js";
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PRODUCTION_REF, REPO_ROOT, diffRows, psql, query, readJson, run, sha256, sql } from "./lib.mjs";

if (process.env.AL_TASK_ALLOW_LOCAL_DRILL !== "true") throw new Error("Refusing to run: set AL_TASK_ALLOW_LOCAL_DRILL=true (this destroys the local stack).");

const supabase = path.join(REPO_ROOT, "node_modules/.bin/supabase");
const cli = (cwd, ...a) => run(supabase, a, { cwd, stdio: ["ignore", "pipe", "pipe"] });
const scratch = mkdtempSync(path.join(tmpdir(), "al-task-drill-"));
const lines = [];
const summary = (line) => {
  console.log(line);
  lines.push(line);
};
// GitHub keeps only a few annotations per step, so everything goes into one.
const publish = () => {
  if (lines.length) console.log(`::notice title=Recovery drill::${lines.join("%0A")}`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join("\n\n") + "\n");
};
const start = (cwd) => cli(cwd, "start", "-x", "studio,realtime,imgproxy,edge-runtime,logflare,vector,mailpit,postgres-meta,supavisor");
const status = (cwd) => {
  const env = Object.fromEntries(cli(cwd, "status", "-o", "env").split("\n").map((l) => /^(\w+)="?(.*?)"?$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2]]));
  return { db: env.DB_URL, api: env.API_URL, anon: env.ANON_KEY, service: env.SERVICE_ROLE_KEY };
};
const client = (url, key) => createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const password = `Synthetic-${process.pid}-Aa1!`;
const emails = ["drill-one@example.test", "drill-two@example.test"];

try {
  // 1. Source: every tracked migration on a clean database.
  cli(REPO_ROOT, "stop", "--no-backup");
  start(REPO_ROOT);
  const source = status(REPO_ROOT);
  const migrations = readdirSync(path.join(REPO_ROOT, "supabase/migrations")).filter((f) => f.endsWith(".sql")).length;
  const applied = query(source.db, ["-c", "select count(*) from supabase_migrations.schema_migrations"])[0][0];
  assert.equal(Number(applied), migrations, "every tracked migration must be recorded");
  summary(`Full migration replay on a clean database: ${applied}/${migrations} applied.`);

  // Execute the exact owner-facing SELECT-only Phase 05/06 drift precheck against the synthetic replay.
  // This validates SQL syntax and its assumptions without touching the hosted Production database.
  const precheck = query(source.db, ["-f", path.join(REPO_ROOT, "supabase/prechecks/phase05_06_reconciliation_precheck.sql")]);
  assert.ok(precheck.length >= 8, "Phase 05/06 read-only precheck must emit its inventory rows");
  summary(`Phase 05/06 SELECT-only reconciliation precheck executed on synthetic replay: ${precheck.length} inventory rows.`);

  // Compare the replayed schema with the read-only Production fingerprint (drift is reported, not hidden).
  const expected = readFileSync(sql("production-fingerprint.tsv"), "utf8").trim().split("\n").map((l) => l.split("\t"));
  const drift = diffRows(expected, query(source.db, ["-f", sql("fingerprint.sql")]));
  summary(`Replay vs Production schema (${expected.length} objects): ${drift.missing.length} missing, ${drift.extra.length} extra, ${drift.changed.length} different.`);
  for (const [label, list] of Object.entries(drift)) {
    const perKind = Object.groupBy(list, (k) => k.split(" ")[0]);
    if (list.length) summary(`Drift ${label}: ${Object.entries(perKind).map(([k, v]) => `${k}=${v.length}`).join(", ")}`);
    for (const kind of ["table", "view", "function", "policy", "trigger", "enum", "bucket", "table_grant", "function_grant"]) {
      if (perKind[kind] && !(kind === "function_grant" && label === "extra")) summary(`  ${label} ${kind}: ${perKind[kind].map((k) => k.slice(kind.length + 1).replace(/\(.*/, "")).join(", ")}`);
    }
  }

  // 2. Synthetic Auth users and Storage objects.
  const admin = client(source.api, source.service);
  const ids = [];
  for (const email of emails) {
    const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (error) throw error;
    ids.push(data.user.id);
    const signIn = await client(source.api, source.anon).auth.signInWithPassword({ email, password });
    if (signIn.error) throw signIn.error;
  }
  const buckets = query(source.db, ["-c", "select id from storage.buckets order by id"]).map((r) => r[0]);
  for (const bucket of buckets) {
    for (const id of ids) {
      const { error } = await admin.storage.from(bucket).upload(`${id}/drill.png`, PNG, { contentType: "image/png" });
      if (error) throw new Error(`${bucket}: ${error.message}`);
    }
  }
  psql(source.db, ["-c", `update storage.objects set owner_id = split_part(name,'/',1)`]);

  // 3. Prove a known application reference to a missing Storage object blocks backup.
  const identity = path.join(scratch, "identity.txt");
  run("age-keygen", ["-o", identity]);
  const recipient = run("age-keygen", ["-y", identity]).trim();
  const out = path.join(scratch, "out");
  const node = (script, args, env) => run(process.execPath, [path.join(REPO_ROOT, "scripts/recovery", script), ...args], { env: { ...process.env, ...env } });
  const avatarPath = `${ids[0]}/${randomUUID()}.png`;
  psql(source.db, ["-c", `update public.profiles set avatar_url = '${avatarPath}' where id = '${ids[0]}'`]);
  assert.throws(() => node("backup.mjs", ["--ref", "local", "--recipient", recipient, "--out", path.join(scratch, "missing-out")],
    { SOURCE_DB_URL: source.db, SUPABASE_URL: source.api, SUPABASE_SERVICE_ROLE_KEY: source.service }), /Storage reference audit failed/);
  summary("Storage reference guard: a profile path without a matching object refused the backup.");
  const avatarUpload = await admin.storage.from("profile-avatars").upload(avatarPath, PNG, { contentType: "image/png" });
  if (avatarUpload.error) throw new Error("Synthetic profile avatar upload failed.");
  summary("Storage reference guard: the same profile path passed once its object existed.");

  // 4. Encrypted backup.
  const backupStarted = Date.now();
  node("backup.mjs", ["--ref", "local", "--recipient", recipient, "--out", out],
    { SOURCE_DB_URL: source.db, SUPABASE_URL: source.api, SUPABASE_SERVICE_ROLE_KEY: source.service });
  const bundle = path.join(out, readdirSync(out).find((f) => f.endsWith(".tar.age")));
  summary(`Encrypted backup created in ${Math.round((Date.now() - backupStarted) / 1000)}s (synthetic data).`);

  // 4. Destroy the source and start a blank stack with no migrations.
  cli(REPO_ROOT, "stop", "--no-backup");
  const blank = path.join(scratch, "blank");
  mkdirSync(path.join(blank, "supabase/migrations"), { recursive: true });
  writeFileSync(path.join(blank, "supabase/config.toml"), readFileSync(path.join(REPO_ROOT, "supabase/config.toml"), "utf8").replace(/(\[db\.seed\][\s\S]*?enabled = )true/, "$1false"));
  cpSync(path.join(REPO_ROOT, "supabase/templates"), path.join(blank, "supabase/templates"), { recursive: true });
  start(blank);
  const target = status(blank);
  const targetEnv = { TARGET_DB_URL: target.db, SUPABASE_URL: target.api, SUPABASE_SERVICE_ROLE_KEY: target.service };
  const pinned = readJson(`${bundle}.audit.json`).bundle_sha256;
  const restoreArgs = (ref, file, report, hash = pinned) => ["--ref", ref, "--bundle", file, "--identity", identity, "--report", report, "--sha256", hash];

  // 5. Guards first: a corrupted bundle and a Production target must be refused.
  const corrupt = path.join(scratch, "corrupt.tar.age");
  const bytes = readFileSync(bundle);
  bytes[bytes.length - 20] ^= 0xff;
  writeFileSync(corrupt, bytes);
  assert.throws(() => node("restore.mjs", restoreArgs("local", corrupt, path.join(scratch, "x.json")), targetEnv), /does not match the audit record/);
  assert.throws(() => node("restore.mjs", restoreArgs("local", corrupt, path.join(scratch, "x.json"), sha256(bytes)), targetEnv), /Restore FAILED/);
  assert.throws(() => node("restore.mjs", restoreArgs(PRODUCTION_REF, bundle, path.join(scratch, "x.json")), targetEnv));
  summary("Guards: corrupted bundle refused; Production ref refused.");

  // 6. Restore and verify.
  const report = path.join(scratch, "report.json");
  node("restore.mjs", restoreArgs("local", bundle, report), targetEnv);
  const r = readJson(report);
  assert.ok(r.passed);
  summary(`Restore into blank stack: ${r.schema_objects_checked} schema objects, ${r.tables_and_sequences_compared} table contents and sequences and ${r.foreign_keys_checked} foreign keys matched; ${r.storage_objects_verified} Storage checksums matched; ${r.seconds}s.`);

  // 7. Behaviour after restore.
  // The blocking child processes above left dead keep-alive sockets to the old stack in fetch's pool.
  for (let attempt = 1; ; attempt += 1) {
    try {
      await fetch(`${target.api}/auth/v1/health`, { headers: { apikey: target.anon } });
      break;
    } catch (error) {
      if (attempt === 10) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  for (const [i, email] of emails.entries()) {
    const user = client(target.api, target.anon);
    const { data, error } = await user.auth.signInWithPassword({ email, password });
    assert.ifError(error);
    assert.equal(data.user.id, ids[i]);
    const profile = await user.from("profiles").select("id");
    assert.ifError(profile.error);
    assert.deepEqual(profile.data.map((p) => p.id), [ids[i]], "RLS must show a user only their own profile");
    const own = await user.storage.from("support-attachments").download(`${ids[i]}/drill.png`);
    assert.ifError(own.error);
    const other = await user.storage.from("support-attachments").download(`${ids[1 - i]}/drill.png`);
    assert.ok(other.error, "a user must not read another user's private file");
  }
  const anon = await client(target.api, target.anon).storage.from("support-attachments").download(`${ids[0]}/drill.png`);
  assert.ok(anon.error, "anonymous download of a private file must fail");
  const created = await client(target.api, target.service).auth.admin.createUser({ email: "drill-after@example.test", password, email_confirm: true });
  assert.ifError(created.error);
  assert.equal(query(target.db, ["-c", `select count(*) from public.profiles where id = '${created.data.user.id}'`])[0][0], "1", "signup trigger must work after restore");
  summary("After restore: password sign-in works, user ids preserved, RLS isolates profiles and private files, signup trigger fires.");

  const checks = () => query(target.db, ["-f", sql("data-checks.sql")]);
  const clean = checks();
  psql(target.db, ["-c", `update auth.users set raw_user_meta_data = '{"tampered":true}' where id = '${ids[0]}'`]);
  assert.ok(diffRows(clean, checks()).changed.includes("auth.users"), "a changed value with the same row count must be detected");
  summary("Content check detects a changed value even when row counts are identical.");

  assert.throws(() => node("restore.mjs", restoreArgs("local", bundle, report), targetEnv), /not blank/);
  summary("Second restore into the same target refused (not blank). SYNTHETIC drill PASSED. No hosted project was contacted.");
} catch (error) {
  console.log(`::error title=Recovery drill::${String(error.message).replace(/\r?\n/g, "%0A").slice(-3500)}`);
  process.exitCode = 1;
} finally {
  publish();
  try { cli(REPO_ROOT, "stop", "--no-backup"); } catch { /* stack already stopped */ }
  rmSync(scratch, { recursive: true, force: true });
}
