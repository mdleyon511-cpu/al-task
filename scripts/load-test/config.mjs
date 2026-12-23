const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

export const STAGING_CONFIRMATION = "I_CONFIRM_THIS_IS_AN_ISOLATED_STAGING_TARGET";

function boundedInteger(value, fallback, minimum, maximum, name) {
  if (value === undefined || value === null || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new Error(name + " must be an integer between " + minimum + " and " + maximum + ".");
  }
  return parsed;
}

function optionalPercent(value, name) {
  if (value === undefined || value === null || value === "") return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
    throw new Error(name + " must be a number between 0 and 100.");
  }
  return parsed;
}

function csv(value) {
  return String(value ?? "").split(",").map((item) => item.trim()).filter(Boolean);
}

function loadPaths(value) {
  const paths = csv(value || "/");
  if (paths.length === 0 || paths.length > 20) {
    throw new Error("AL_TASK_LOAD_PATHS must contain between 1 and 20 paths.");
  }

  return [...new Set(paths)].map((path) => {
    if (
      !path.startsWith("/") ||
      path.startsWith("//") ||
      /[?#\\\u0000-\u001f\u007f]/.test(path)
    ) {
      throw new Error("Load-test targets must be same-origin pathnames without query strings or fragments.");
    }
    return path;
  });
}

/**
 * Build a deliberately conservative GET-only load-test configuration.
 * Remote targets require an explicit staging label, exact host allow-list and confirmation.
 */
export function readLoadConfig(env = process.env) {
  const environment = String(env.AL_TASK_LOAD_ENV ?? "local").trim().toLowerCase();
  if (environment !== "local" && environment !== "staging") {
    throw new Error("AL_TASK_LOAD_ENV must be 'local' or 'staging'; production load tests are disabled.");
  }

  let baseUrl;
  try {
    baseUrl = new URL(env.AL_TASK_LOAD_BASE_URL || "http://127.0.0.1:3000");
  } catch {
    throw new Error("AL_TASK_LOAD_BASE_URL must be a valid application URL.");
  }

  if (
    !["http:", "https:"].includes(baseUrl.protocol) ||
    baseUrl.username ||
    baseUrl.password ||
    baseUrl.pathname !== "/" ||
    baseUrl.search ||
    baseUrl.hash
  ) {
    throw new Error("AL_TASK_LOAD_BASE_URL must be an origin-only HTTP(S) URL without credentials, path, query or fragment.");
  }

  if (baseUrl.hostname.endsWith(".supabase.co") || baseUrl.hostname.endsWith(".supabase.in")) {
    throw new Error("The load runner targets the application host, never a Supabase project endpoint.");
  }

  if (environment === "local") {
    if (!LOCAL_HOSTS.has(baseUrl.hostname.toLowerCase())) {
      throw new Error("Local load tests may target only localhost, 127.0.0.1 or ::1.");
    }
  } else {
    if (baseUrl.protocol !== "https:") {
      throw new Error("Staging load tests require HTTPS.");
    }
    const allowedHosts = csv(env.AL_TASK_LOAD_ALLOWED_HOSTS).map((host) => host.toLowerCase());
    if (!allowedHosts.includes(baseUrl.hostname.toLowerCase())) {
      throw new Error("The staging hostname must exactly match AL_TASK_LOAD_ALLOWED_HOSTS.");
    }
    if (env.AL_TASK_LOAD_CONFIRM_STAGING !== STAGING_CONFIRMATION) {
      throw new Error("Explicit isolated-staging confirmation is required before remote load testing.");
    }
  }

  const remote = environment === "staging";
  const concurrency = boundedInteger(
    env.AL_TASK_LOAD_CONCURRENCY,
    2,
    1,
    remote ? 5 : 20,
    "AL_TASK_LOAD_CONCURRENCY",
  );
  const durationSeconds = boundedInteger(
    env.AL_TASK_LOAD_DURATION_SECONDS,
    10,
    1,
    remote ? 20 : 60,
    "AL_TASK_LOAD_DURATION_SECONDS",
  );
  const maxRequests = boundedInteger(
    env.AL_TASK_LOAD_MAX_REQUESTS,
    100,
    1,
    remote ? 300 : 2000,
    "AL_TASK_LOAD_MAX_REQUESTS",
  );
  const timeoutMs = boundedInteger(
    env.AL_TASK_LOAD_TIMEOUT_MS,
    5000,
    100,
    15000,
    "AL_TASK_LOAD_TIMEOUT_MS",
  );
  const maxResponseBytes = boundedInteger(
    env.AL_TASK_LOAD_MAX_RESPONSE_BYTES,
    1024 * 1024,
    1024,
    4 * 1024 * 1024,
    "AL_TASK_LOAD_MAX_RESPONSE_BYTES",
  );
  const cookie = String(env.AL_TASK_LOAD_COOKIE ?? "");
  if (cookie.length > 4096 || /[\r\n]/.test(cookie)) {
    throw new Error("AL_TASK_LOAD_COOKIE is invalid or exceeds the 4096-character limit.");
  }

  return Object.freeze({
    environment,
    baseUrl,
    paths: loadPaths(env.AL_TASK_LOAD_PATHS),
    concurrency,
    durationSeconds,
    maxRequests,
    timeoutMs,
    maxResponseBytes,
    cookie: cookie || null,
    p95BudgetMs: boundedInteger(
      env.AL_TASK_LOAD_P95_BUDGET_MS,
      null,
      10,
      120000,
      "AL_TASK_LOAD_P95_BUDGET_MS",
    ),
    maxErrorRatePercent: optionalPercent(
      env.AL_TASK_LOAD_MAX_ERROR_RATE_PERCENT,
      "AL_TASK_LOAD_MAX_ERROR_RATE_PERCENT",
    ),
  });
}
