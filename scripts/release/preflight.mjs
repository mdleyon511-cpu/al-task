import { realpathSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const RELEASE_CONFIRMATIONS = Object.freeze({
  staging: "I_CONFIRM_ISOLATED_STAGING",
  production: "I_APPROVE_PRODUCTION_PREFLIGHT",
});
export const MIGRATION_CONFIRMATION = "I_REVIEWED_PRECHECK_AND_ROLLBACK";

const REQUIRED_VALUES = [
  "NEXT_PUBLIC_SITE_URL",
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "CAPTCHA_SECRET",
  "CRON_SECRET",
  "SMTP_HOST",
  "SMTP_PORT",
  "SMTP_USER",
  "SMTP_PASSWORD",
  "SMTP_FROM_EMAIL",
  "AL_TASK_DEPLOY_HOST",
  "AL_TASK_SUPABASE_PROJECT_REF",
  "AL_TASK_PRODUCTION_DEPLOY_HOST",
  "AL_TASK_PRODUCTION_SUPABASE_PROJECT_REF",
];

const PROJECT_REF = /^[a-z0-9]{20}$/;
const PLACEHOLDER = /^(?:<[^>]+>|your[-_].+|replace[-_]?me.*|change[-_]?me.*|example(?:[-_].*)?|placeholder|changeme|todo)$/i;
const PUBLIC_SECRET_NAME = /(?:SERVICE_ROLE|CAPTCHA_SECRET|CRON_SECRET|SMTP_PASSWORD|SMTP_USER|DATABASE_URL|ACCESS_TOKEN)/i;

function clean(value) {
  return typeof value === "string" ? value.trim() : "";
}

function isPlaceholder(value) {
  return !value || PLACEHOLDER.test(value);
}

function parseHttpsOrigin(value, name, issues) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    issues.push(name + " must be a valid HTTPS origin.");
    return null;
  }

  if (
    parsed.protocol !== "https:" ||
    parsed.username ||
    parsed.password ||
    parsed.pathname !== "/" ||
    parsed.search ||
    parsed.hash
  ) {
    issues.push(name + " must be an HTTPS origin without credentials, path, query or fragment.");
    return null;
  }
  return parsed;
}

function readHost(value, name, issues) {
  const host = clean(value).toLowerCase();
  if (!host || host.includes("://") || /[/:?#\\\\\s]/.test(host)) {
    issues.push(name + " must contain only a hostname (no scheme, port, path or query).");
    return null;
  }
  try {
    const parsed = new URL("https://" + host);
    if (parsed.hostname !== host || !host.includes(".") || host === "localhost") {
      issues.push(name + " must be a fully qualified public hostname.");
      return null;
    }
  } catch {
    issues.push(name + " must be a valid hostname.");
    return null;
  }
  return host;
}

function readProjectRef(value, name, issues) {
  const ref = clean(value).toLowerCase();
  if (!PROJECT_REF.test(ref)) {
    issues.push(name + " must be a 20-character lowercase Supabase project reference.");
    return null;
  }
  return ref;
}

function safeSqlPath(value, folder, name, repoRoot, issues) {
  const raw = clean(value);
  if (!raw || path.isAbsolute(raw)) {
    issues.push(name + " must be a repository-relative SQL file under " + folder + ".");
    return false;
  }

  const resolvedRoot = path.resolve(repoRoot);
  const allowedRoot = path.resolve(resolvedRoot, folder);
  const resolved = path.resolve(resolvedRoot, raw);
  const relative = path.relative(allowedRoot, resolved);

  if (
    relative === "" ||
    relative.startsWith(".." + path.sep) ||
    relative === ".." ||
    path.isAbsolute(relative) ||
    !raw.replaceAll("\\\\", "/").startsWith(folder + "/") ||
    path.extname(resolved).toLowerCase() !== ".sql"
  ) {
    issues.push(name + " must point to a .sql file inside " + folder + ".");
    return false;
  }
  let canonicalRoot;
  let canonicalTarget;
  try {
    canonicalRoot = realpathSync(allowedRoot);
    canonicalTarget = realpathSync(resolved);
    if (!statSync(canonicalTarget).isFile()) {
      issues.push(name + " must resolve to a regular SQL file inside " + folder + ".");
      return false;
    }
  } catch {
    issues.push(name + " does not exist or cannot be resolved in the checked-out repository.");
    return false;
  }

  const canonicalRelative = path.relative(canonicalRoot, canonicalTarget);
  if (
    canonicalRelative === "" ||
    canonicalRelative === ".." ||
    canonicalRelative.startsWith(".." + path.sep) ||
    path.isAbsolute(canonicalRelative)
  ) {
    issues.push(name + " resolves outside the approved folder " + folder + ".");
    return false;
  }
  return true;
}

/**
 * Validates one release target without contacting Vercel or Supabase.
 * Only variable names and validation results are returned; supplied values are never included.
 */
export function validateReleaseEnvironment(env = process.env, options = {}) {
  const target = clean(options.target ?? env.AL_TASK_RELEASE_TARGET).toLowerCase();
  const repoRoot = options.repoRoot ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const issues = [];
  const checks = [];

  if (target !== "staging" && target !== "production") {
    return {
      ok: false,
      target: target || null,
      issues: ["Release target must be either 'staging' or 'production'."],
      checks,
    };
  }

  for (const name of REQUIRED_VALUES) {
    const value = clean(env[name]);
    if (isPlaceholder(value)) issues.push("Required environment value is missing or still a placeholder: " + name + ".");
  }

  for (const [name, value] of Object.entries(env)) {
    if (name.startsWith("NEXT_PUBLIC_") && PUBLIC_SECRET_NAME.test(name) && clean(value)) {
      issues.push("Privileged environment variable must not use the NEXT_PUBLIC_ prefix: " + name + ".");
    }
  }

  if (clean(env.AL_TASK_RELEASE_TARGET).toLowerCase() !== target) {
    issues.push("AL_TASK_RELEASE_TARGET must match the selected release target.");
  }

  const confirmation = target === "staging"
    ? RELEASE_CONFIRMATIONS.staging
    : RELEASE_CONFIRMATIONS.production;
  if (clean(env.AL_TASK_RELEASE_CONFIRMATION) !== confirmation) {
    issues.push("AL_TASK_RELEASE_CONFIRMATION does not match the explicit " + target + " confirmation phrase.");
  }

  const siteUrl = parseHttpsOrigin(clean(env.NEXT_PUBLIC_SITE_URL), "NEXT_PUBLIC_SITE_URL", issues);
  const supabaseUrl = parseHttpsOrigin(clean(env.NEXT_PUBLIC_SUPABASE_URL), "NEXT_PUBLIC_SUPABASE_URL", issues);
  const deployHost = readHost(env.AL_TASK_DEPLOY_HOST, "AL_TASK_DEPLOY_HOST", issues);
  const productionHost = readHost(env.AL_TASK_PRODUCTION_DEPLOY_HOST, "AL_TASK_PRODUCTION_DEPLOY_HOST", issues);
  const projectRef = readProjectRef(env.AL_TASK_SUPABASE_PROJECT_REF, "AL_TASK_SUPABASE_PROJECT_REF", issues);
  const productionRef = readProjectRef(
    env.AL_TASK_PRODUCTION_SUPABASE_PROJECT_REF,
    "AL_TASK_PRODUCTION_SUPABASE_PROJECT_REF",
    issues,
  );

  if (siteUrl && deployHost && siteUrl.hostname.toLowerCase() !== deployHost) {
    issues.push("NEXT_PUBLIC_SITE_URL hostname must match AL_TASK_DEPLOY_HOST.");
  }

  if (supabaseUrl && projectRef) {
    const expectedSupabaseHost = projectRef + ".supabase.co";
    const alternateSupabaseHost = projectRef + ".supabase.in";
    if (![expectedSupabaseHost, alternateSupabaseHost].includes(supabaseUrl.hostname.toLowerCase())) {
      issues.push("NEXT_PUBLIC_SUPABASE_URL must belong to AL_TASK_SUPABASE_PROJECT_REF.");
    }
  }

  const captcha = clean(env.CAPTCHA_SECRET);
  if (captcha && !isPlaceholder(captcha) && captcha.length < 32) {
    issues.push("CAPTCHA_SECRET must contain at least 32 characters.");
  }
  const cron = clean(env.CRON_SECRET);
  if (cron && !isPlaceholder(cron) && cron.length < 32) {
    issues.push("CRON_SECRET must contain at least 32 characters.");
  }

  const sensitiveValues = [
    ["SUPABASE_SERVICE_ROLE_KEY", clean(env.SUPABASE_SERVICE_ROLE_KEY)],
    ["CAPTCHA_SECRET", captcha],
    ["CRON_SECRET", cron],
    ["SMTP_PASSWORD", clean(env.SMTP_PASSWORD)],
  ].filter(([, value]) => value && !isPlaceholder(value));
  const seenSensitive = new Map();
  for (const [name, value] of sensitiveValues) {
    const prior = seenSensitive.get(value);
    if (prior) issues.push("Sensitive credentials must not reuse the same value: " + prior + " and " + name + ".");
    else seenSensitive.set(value, name);
  }

  const smtpPort = clean(env.SMTP_PORT);
  if (smtpPort && !["465", "587"].includes(smtpPort)) {
    issues.push("SMTP_PORT must use TLS port 465 or STARTTLS port 587.");
  }
  const sender = clean(env.SMTP_FROM_EMAIL);
  if (sender && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(sender)) {
    issues.push("SMTP_FROM_EMAIL must be a valid sender email address.");
  }

  if (target === "staging") {
    if (deployHost && productionHost && deployHost === productionHost) {
      issues.push("Staging and production must use different application hostnames.");
    }
    if (projectRef && productionRef && projectRef === productionRef) {
      issues.push("Staging and production must use different Supabase project references.");
    }
  } else {
    if (deployHost && productionHost && deployHost !== productionHost) {
      issues.push("Production deployment hostname must match AL_TASK_PRODUCTION_DEPLOY_HOST.");
    }
    if (projectRef && productionRef && projectRef !== productionRef) {
      issues.push("Production Supabase project reference must match AL_TASK_PRODUCTION_SUPABASE_PROJECT_REF.");
    }
  }

  const migrationPending = clean(env.AL_TASK_MIGRATION_PENDING || "false").toLowerCase();
  if (!["true", "false"].includes(migrationPending)) {
    issues.push("AL_TASK_MIGRATION_PENDING must be 'true' or 'false'.");
  } else if (migrationPending === "true") {
    if (clean(env.AL_TASK_MIGRATION_APPROVAL) !== MIGRATION_CONFIRMATION) {
      issues.push("Database migration requires explicit AL_TASK_MIGRATION_APPROVAL.");
    }
    safeSqlPath(
      env.AL_TASK_MIGRATION_PRECHECK_FILE,
      "supabase/prechecks",
      "AL_TASK_MIGRATION_PRECHECK_FILE",
      repoRoot,
      issues,
    );
    safeSqlPath(
      env.AL_TASK_MIGRATION_ROLLBACK_FILE,
      "supabase/rollback",
      "AL_TASK_MIGRATION_ROLLBACK_FILE",
      repoRoot,
      issues,
    );
  }

  if (issues.length === 0) {
    checks.push("Required public and server-only configuration is present.");
    checks.push("HTTPS origins and application hostname are consistent.");
    checks.push("Staging and production application/database targets are separated.");
    checks.push("SMTP, CAPTCHA and cron configuration meets release requirements.");
    checks.push("Privileged environment names are not exposed through NEXT_PUBLIC_.");
    checks.push(migrationPending === "true"
      ? "Migration approval, precheck and rollback file paths are present."
      : "No database migration is declared for this release.");
  }

  return { ok: issues.length === 0, target, issues, checks };
}

function readTarget(argv, env) {
  const index = argv.indexOf("--target");
  if (index >= 0 && argv[index + 1]) return argv[index + 1];
  return env.AL_TASK_RELEASE_TARGET;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const target = readTarget(process.argv.slice(2), process.env);
  const result = validateReleaseEnvironment(process.env, { target });

  if (!result.ok) {
    console.error("AL Task release preflight failed for " + (result.target || "unknown target") + ".");
    for (const issue of result.issues) console.error("- " + issue);
    process.exitCode = 1;
  } else {
    console.log("AL Task release preflight passed for " + result.target + ".");
    for (const check of result.checks) console.log("- " + check);
    console.log("No deployment or database operation was performed.");
  }
}
