#!/usr/bin/env node
// Inventory of hosted Auth settings (not covered by any database backup). Secrets are never written.
// Env: SUPABASE_ACCESS_TOKEN. Usage: node scripts/recovery/auth-config-inventory.mjs --ref <ref> --out <file>
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs, requireEnv } from "./lib.mjs";

// Allow-list: booleans and numbers are kept, a few plain strings are kept, everything else becomes set / not set.
const PLAIN = new Set(["site_url", "uri_allow_list", "password_required_characters", "smtp_host", "smtp_port", "smtp_sender_name", "security_captcha_provider"]);
const SECRET = /secret|pass$|password$|token$|key$/i;

export function sanitizeAuthConfig(config) {
  return Object.fromEntries(Object.entries(config).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => {
    if (typeof v === "boolean" || (typeof v === "number" && !SECRET.test(k)) || PLAIN.has(k)) return [k, v];
    return [k, v === null || v === "" ? "not set" : "set"];
  }));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { ref, out } = parseArgs(process.argv.slice(2));
  if (!/^[a-z0-9]{20}$/.test(ref ?? "") || !out) throw new Error("--ref and --out are required.");
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/config/auth`, {
    headers: { Authorization: `Bearer ${requireEnv("SUPABASE_ACCESS_TOKEN")}` },
  });
  if (!res.ok) throw new Error(`Management API returned HTTP ${res.status}.`);
  writeFileSync(out, JSON.stringify({ ref, captured_at: new Date().toISOString(), auth: sanitizeAuthConfig(await res.json()) }, null, 2) + "\n", { mode: 0o600 });
  console.log("Auth configuration inventory written (secrets not included).");
}
