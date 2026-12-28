import { createClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";

const manifestArgument = process.argv[2];
if (!manifestArgument) {
  throw new Error("Usage: node scripts/backup/restore-supabase-storage-backup.mjs <storage-manifest.json>");
}

const supabaseUrl = process.env.SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const targetProjectRef = process.env.SUPABASE_PROJECT_REF;
const declaredTargetRef = process.env.AL_TASK_DISPOSABLE_RESTORE_TARGET_REF;
const targetClass = process.env.AL_TASK_RESTORE_TARGET_CLASS;
if (!supabaseUrl || !serviceRoleKey || !targetProjectRef) {
  throw new Error("Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and SUPABASE_PROJECT_REF for the target project.");
}
if (!/^[a-z0-9]{20}$/.test(targetProjectRef)) {
  throw new Error("Target SUPABASE_PROJECT_REF must be a 20-character project reference.");
}
if (targetClass !== "non-production-disposable" || declaredTargetRef !== targetProjectRef) {
  throw new Error("Restore refused: set AL_TASK_RESTORE_TARGET_CLASS=non-production-disposable and AL_TASK_DISPOSABLE_RESTORE_TARGET_REF to the exact approved disposable target ref.");
}
let parsedSupabaseUrl;
try {
  parsedSupabaseUrl = new URL(supabaseUrl);
} catch {
  throw new Error("SUPABASE_URL must be a valid absolute HTTPS Supabase project URL.");
}
const expectedHost = targetProjectRef + ".supabase.co";
if (
  parsedSupabaseUrl.protocol !== "https:" ||
  parsedSupabaseUrl.hostname.toLowerCase() !== expectedHost ||
  parsedSupabaseUrl.username ||
  parsedSupabaseUrl.password ||
  parsedSupabaseUrl.port ||
  parsedSupabaseUrl.pathname !== "/" ||
  parsedSupabaseUrl.search ||
  parsedSupabaseUrl.hash
) {
  throw new Error("SUPABASE_URL must exactly match the HTTPS target project URL; refusing a cross-project restore.");
}

const manifestPath = path.resolve(manifestArgument);
const storageRoot = path.dirname(manifestPath);
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
if (manifest.format !== "al-task-storage-backup" || manifest.version !== 1 || !Array.isArray(manifest.buckets) || !Array.isArray(manifest.objects)) {
  throw new Error("Unsupported or malformed AL Task Storage backup manifest.");
}
if (typeof manifest.source_project_ref !== "string" || !/^[a-z0-9]{20}$/.test(manifest.source_project_ref)) {
  throw new Error("Backup manifest source project reference is invalid.");
}
if (manifest.source_project_ref === targetProjectRef) {
  throw new Error("Restore refused: source and target project references are identical.");
}

const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");
const sourceBucketIds = new Set();
for (const sourceBucket of manifest.buckets) {
  if (!sourceBucket || typeof sourceBucket.id !== "string"
    || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(sourceBucket.id)
    || typeof sourceBucket.name !== "string"
    || sourceBucketIds.has(sourceBucket.id)) {
    throw new Error("Backup manifest contains an invalid or duplicate Storage bucket record.");
  }
  sourceBucketIds.add(sourceBucket.id);
}
const prepared = [];
for (const item of manifest.objects) {
  if (typeof item.bucket_id !== "string" || !sourceBucketIds.has(item.bucket_id)
    || typeof item.name !== "string" || typeof item.relative_path !== "string"
    || !Number.isSafeInteger(item.bytes) || item.bytes < 0
    || typeof item.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(item.sha256)) {
    throw new Error("Backup manifest contains an invalid Storage object record.");
  }
  const objectParts = item.name.split("/");
  if (item.name.startsWith("/") || item.name.includes("\\") || objectParts.some((part) => !part || part === "." || part === "..")) {
    throw new Error("Backup manifest contains an unsafe Storage object path.");
  }
  const expectedRelativePath = path.join("files", item.bucket_id, ...objectParts);
  if (path.normalize(item.relative_path) !== path.normalize(expectedRelativePath)) {
    throw new Error("Backup manifest Storage path does not match its bucket/object identity.");
  }
  const filePath = path.resolve(storageRoot, item.relative_path);
  if (filePath !== storageRoot && !filePath.startsWith(storageRoot + path.sep)) {
    throw new Error("Backup manifest file path escapes its backup directory.");
  }
  const bytes = await readFile(filePath);
  if (bytes.length !== item.bytes || sha256(bytes) !== item.sha256) {
    throw new Error("Backup checksum mismatch for " + item.bucket_id + "/" + item.name + "; restore stopped before connecting.");
  }
  prepared.push({ ...item, bytes });
}

const prompt = readline.createInterface({ input, output });
const confirmation = await prompt.question(
  "WARNING: restore will add objects to disposable non-production target " + targetProjectRef +
  "; it will never overwrite existing files. Type \"RESTORE NON-PRODUCTION DISPOSABLE " +
  targetProjectRef + "\" to continue: ",
);
prompt.close();
if (confirmation !== "RESTORE NON-PRODUCTION DISPOSABLE " + targetProjectRef) {
  throw new Error("Restore cancelled: confirmation text did not match.");
}

const client = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const { data: targetBuckets, error: listError } = await client.storage.listBuckets();
if (listError) throw new Error("Could not inspect target buckets: " + listError.message);
const targetById = new Map((targetBuckets ?? []).map((bucket) => [bucket.id, bucket]));

for (const sourceBucket of manifest.buckets) {
  const current = targetById.get(sourceBucket.id);
  if (current) {
    const currentLimit = current.file_size_limit ?? current.fileSizeLimit ?? null;
    const currentTypes = current.allowed_mime_types ?? current.allowedMimeTypes ?? null;
    if (current.name !== sourceBucket.name
      || Boolean(current.public) !== Boolean(sourceBucket.public)
      || currentLimit !== sourceBucket.file_size_limit
      || JSON.stringify(currentTypes) !== JSON.stringify(sourceBucket.allowed_mime_types)) {
      throw new Error("Target bucket " + sourceBucket.id + " has different settings. No bucket settings were changed.");
    }
    continue;
  }

  const options = { public: Boolean(sourceBucket.public) };
  if (sourceBucket.file_size_limit != null) options.fileSizeLimit = sourceBucket.file_size_limit;
  if (sourceBucket.allowed_mime_types != null) options.allowedMimeTypes = sourceBucket.allowed_mime_types;
  const { error } = await client.storage.createBucket(sourceBucket.id, options);
  if (error) throw new Error("Could not create target bucket " + sourceBucket.id + ": " + error.message);
  targetById.set(sourceBucket.id, sourceBucket);
}

let uploaded = 0;
let alreadyPresent = 0;
for (const item of prepared) {
  const { error } = await client.storage.from(item.bucket_id).upload(item.name, item.bytes, {
    contentType: item.content_type || "application/octet-stream",
    cacheControl: item.cache_control || "3600",
    upsert: false,
  });

  if (error) {
    if (!/already exists|duplicate|resource exists/i.test(error.message)) {
      throw new Error("Upload failed for " + item.bucket_id + "/" + item.name + ": " + error.message);
    }
    const { data, error: downloadError } = await client.storage.from(item.bucket_id).download(item.name);
    if (downloadError || !data) {
      throw new Error("Existing target object could not be verified: " + item.bucket_id + "/" + item.name);
    }
    const existing = Buffer.from(await data.arrayBuffer());
    if (sha256(existing) !== item.sha256) {
      throw new Error("Target already has different content at " + item.bucket_id + "/" + item.name + "; no overwrite was attempted.");
    }
    alreadyPresent += 1;
    continue;
  }

  const { data, error: verifyError } = await client.storage.from(item.bucket_id).download(item.name);
  if (verifyError || !data) {
    throw new Error("Uploaded object could not be re-downloaded: " + item.bucket_id + "/" + item.name);
  }
  const restored = Buffer.from(await data.arrayBuffer());
  if (restored.length !== item.bytes || sha256(restored) !== item.sha256) {
    throw new Error("Restored object checksum mismatch: " + item.bucket_id + "/" + item.name);
  }
  uploaded += 1;
}

console.log("Storage restore verified for target " + targetProjectRef + ": " + uploaded + " uploaded, " + alreadyPresent + " identical objects already present.");
