import { createClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const supabaseUrl = process.env.SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
let parsedSupabaseUrl;
try {
  parsedSupabaseUrl = new URL(supabaseUrl);
} catch {
  throw new Error("SUPABASE_URL must be a valid absolute HTTPS Supabase project URL.");
}
const urlProjectRef = parsedSupabaseUrl.hostname.toLowerCase().endsWith(".supabase.co")
  ? parsedSupabaseUrl.hostname.slice(0, -".supabase.co".length)
  : "";
const projectRef = process.env.SUPABASE_PROJECT_REF || urlProjectRef;

if (!supabaseUrl || !serviceRoleKey || !projectRef) {
  throw new Error("Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and SUPABASE_PROJECT_REF before creating a Storage backup.");
}
if (!/^[a-z0-9]{20}$/.test(projectRef)) {
  throw new Error("SUPABASE_PROJECT_REF must be the 20-character project reference.");
}
const expectedHost = projectRef + ".supabase.co";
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
  throw new Error("SUPABASE_URL must exactly match the HTTPS project URL for SUPABASE_PROJECT_REF; refusing a cross-project Storage export.");
}

const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
const backupRoot = path.resolve(
  process.env.AL_TASK_BACKUP_DIR || path.join(repoRoot, "backups", projectRef + "-" + timestamp)
);
const backupBase = path.resolve(repoRoot, "backups");
if (backupRoot !== backupBase && !backupRoot.startsWith(backupBase + path.sep)) {
  throw new Error("Backup output must stay inside the git-ignored backups/ directory.");
}

const storageRoot = path.join(backupRoot, "storage");
const filesRoot = path.join(storageRoot, "files");
const client = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");

function cleanBucketId(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(value)) {
    throw new Error("Storage returned an invalid bucket identifier.");
  }
  return value;
}

function cleanObjectName(value) {
  if (typeof value !== "string" || value.length === 0 || value.startsWith("/") || value.includes("\\") || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new Error("Storage returned an invalid object name.");
  }
  const parts = value.split("/");
  if (parts.some((part) => !part || part === "." || part === "..")) {
    throw new Error("Storage object path contains an unsafe segment.");
  }
  return parts.join("/");
}

function localObjectPath(bucketId, objectName) {
  const resolved = path.resolve(filesRoot, bucketId, ...objectName.split("/"));
  const bucketRoot = path.resolve(filesRoot, bucketId);
  if (resolved !== bucketRoot && !resolved.startsWith(bucketRoot + path.sep)) {
    throw new Error("Storage object path escaped its backup directory.");
  }
  return resolved;
}

async function listPage(bucketId, prefix, offset) {
  const { data, error } = await client.storage.from(bucketId).list(prefix, {
    limit: 1000,
    offset,
    sortBy: { column: "name", order: "asc" },
  });
  if (error) throw new Error("Could not list Storage bucket " + bucketId + ": " + error.message);
  return data ?? [];
}

async function listFolder(bucketId, prefix = "") {
  const entries = [];
  let offset = 0;
  for (;;) {
    const page = await listPage(bucketId, prefix, offset);
    entries.push(...page);
    if (page.length < 1000) break;
    offset += page.length;
  }

  for (const entry of entries) {
    const name = cleanObjectName(prefix ? prefix + "/" + entry.name : entry.name);
    const isFolder = entry.id == null && entry.metadata == null;
    if (isFolder) {
      await listFolder(bucketId, name);
      continue;
    }

    const { data, error } = await client.storage.from(bucketId).download(name);
    if (error || !data) {
      throw new Error("Could not download " + bucketId + "/" + name + ": " + (error?.message ?? "empty response"));
    }

    const bytes = Buffer.from(await data.arrayBuffer());
    const outputPath = localObjectPath(bucketId, name);
    await mkdir(path.dirname(outputPath), { recursive: true });
    await writeFile(outputPath, bytes, { flag: "wx" });

    const saved = await readFile(outputPath);
    if (sha256(saved) !== sha256(bytes)) {
      throw new Error("Local checksum verification failed for " + bucketId + "/" + name + ".");
    }

    objects.push({
      bucket_id: bucketId,
      name,
      relative_path: "files/" + bucketId + "/" + name,
      bytes: bytes.length,
      sha256: sha256(bytes),
      content_type: entry.metadata?.mimetype || "application/octet-stream",
      cache_control: String(entry.metadata?.cacheControl ?? "3600"),
    });
  }
}

const { data: bucketRows, error: bucketError } = await client.storage.listBuckets();
if (bucketError) throw new Error("Could not list Storage buckets: " + bucketError.message);
if (!Array.isArray(bucketRows)) throw new Error("Storage bucket list response was invalid.");

const buckets = bucketRows.map((bucket) => ({
  id: cleanBucketId(bucket.id),
  name: bucket.name,
  public: Boolean(bucket.public),
  file_size_limit: bucket.file_size_limit ?? bucket.fileSizeLimit ?? null,
  allowed_mime_types: bucket.allowed_mime_types ?? bucket.allowedMimeTypes ?? null,
}));

const objects = [];
await mkdir(filesRoot, { recursive: true });
for (const bucket of buckets) {
  await listFolder(bucket.id);
}

const manifest = {
  format: "al-task-storage-backup",
  version: 1,
  source_project_ref: projectRef,
  created_at_utc: new Date().toISOString(),
  bucket_count: buckets.length,
  object_count: objects.length,
  buckets,
  objects,
};

await mkdir(storageRoot, { recursive: true });
const manifestPath = path.join(storageRoot, "manifest.json");
await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + "\n", { flag: "wx" });

const savedManifest = JSON.parse(await readFile(manifestPath, "utf8"));
if (savedManifest.object_count !== objects.length) {
  throw new Error("Storage backup manifest verification failed.");
}
for (const item of savedManifest.objects) {
  const filePath = path.resolve(storageRoot, item.relative_path);
  const bytes = await readFile(filePath);
  if (bytes.length !== item.bytes || sha256(bytes) !== item.sha256) {
    throw new Error("Final Storage backup checksum verification failed for " + item.bucket_id + "/" + item.name + ".");
  }
}

console.log("Storage backup complete: " + buckets.length + " bucket definitions and " + objects.length + " objects.");
console.log("Manifest: " + path.relative(repoRoot, manifestPath));
