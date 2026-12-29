import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readLoadConfig } from "../load-test/config.mjs";
import { runLoadTest } from "../load-test/run.mjs";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const port = Number(process.env.AL_TASK_QA_PORT || 4179);
if (!Number.isInteger(port) || port < 1024 || port > 65535) {
  throw new Error("AL_TASK_QA_PORT must be an integer between 1024 and 65535.");
}

const origin = "http://127.0.0.1:" + port;
// Prefer an OS-assigned loopback port so a local Supabase stack (or another
// service) cannot collide with the isolated HTTP stub used by this smoke test.
const configuredSupabaseMockPort = process.env.AL_TASK_QA_SUPABASE_MOCK_PORT;
const supabaseMockPort = configuredSupabaseMockPort === undefined ? 0 : Number(configuredSupabaseMockPort);
if (!Number.isInteger(supabaseMockPort) || supabaseMockPort < 0 || supabaseMockPort > 65535 ||
    (supabaseMockPort !== 0 && supabaseMockPort < 1024)) {
  throw new Error("AL_TASK_QA_SUPABASE_MOCK_PORT must be 0 (ephemeral) or an integer between 1024 and 65535.");
}
const supabaseMock = createServer((request, response) => {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.setHeader("Access-Control-Allow-Origin", "*");
  response.setHeader("Access-Control-Allow-Headers", "authorization, apikey, content-type, x-client-info");
  response.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
  if (request.method === "OPTIONS") {
    response.writeHead(204).end();
    return;
  }
  const pathname = new URL(request.url || "/", "http://127.0.0.1").pathname;
  if (pathname === "/rest/v1/site_settings" && (request.method === "GET" || request.method === "HEAD")) {
    response.writeHead(200).end(request.method === "HEAD" ? undefined : "[]");
    return;
  }
  if (pathname === "/auth/v1/user" && (request.method === "GET" || request.method === "HEAD")) {
    response.writeHead(401).end(request.method === "HEAD" ? undefined : JSON.stringify({
      code: "invalid_token",
      message: "No signed-in QA user",
    }));
    return;
  }
  response.writeHead(404).end(JSON.stringify({ code: "qa_stub_not_found" }));
});
const nextCli = resolve(root, "node_modules", "next", "dist", "bin", "next");

await new Promise((resolveListen, reject) => {
  supabaseMock.once("error", reject);
  supabaseMock.listen(supabaseMockPort, "127.0.0.1", resolveListen);
});

const mockAddress = supabaseMock.address();
if (!mockAddress || typeof mockAddress === "string") {
  await new Promise((resolveClose) => supabaseMock.close(() => resolveClose()));
  throw new Error("The isolated Supabase HTTP stub did not expose a TCP address.");
}

const serverEnv = {
  ...process.env,
  HOSTNAME: "127.0.0.1",
  PORT: String(port),
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:" + mockAddress.port,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || "example-publishable-key",
};
// The smoke server never inherits privileged credentials from the invoking shell.
delete serverEnv.CRON_SECRET;
delete serverEnv.SUPABASE_SERVICE_ROLE_KEY;
delete serverEnv.SUPABASE_ACCESS_TOKEN;

const child = spawn(
  process.execPath,
  [nextCli, "start", "--hostname", "127.0.0.1", "--port", String(port)],
  {
    cwd: root,
    env: serverEnv,
    stdio: ["ignore", "pipe", "pipe"],
  },
);

let serverOutput = "";
for (const stream of [child.stdout, child.stderr]) {
  stream?.on("data", (chunk) => {
    serverOutput = (serverOutput + String(chunk)).slice(-12000);
  });
}

function startupError() {
  return new Error("Local Next.js production server did not become ready.\n" + serverOutput);
}

async function waitForServer() {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw startupError();
    try {
      const response = await fetch(origin + "/login", {
        redirect: "manual",
        signal: AbortSignal.timeout(1500),
      });
      if (response.status === 200) return;
    } catch {
      // The server is still binding or warming up. Retry only this loopback endpoint.
    }
    await delay(500);
  }
  throw startupError();
}

async function checkRoute(path, expectedStatus) {
  const response = await fetch(new URL(path, origin), {
    method: "GET",
    redirect: "manual",
    signal: AbortSignal.timeout(15000),
    headers: { accept: "text/html,application/json" },
  });

  if (response.status !== expectedStatus) {
    throw new Error(path + " returned HTTP " + response.status + "; expected " + expectedStatus + ".");
  }

  const contentType = response.headers.get("content-type") || "";
  if (expectedStatus === 200 && !contentType.includes("text/html")) {
    throw new Error(path + " did not return an HTML document.");
  }

  const result = {
    path,
    status: response.status,
    contentType: contentType.split(";")[0],
    cacheControl: response.headers.get("cache-control") || null,
  };

  if (path.startsWith("/api/cron/")) {
    if (!result.cacheControl?.includes("no-store")) {
      throw new Error(path + " must return a no-store response.");
    }
  }

  // Fully consume the route-smoke body so cold-start rendering is completed
  // before the separate performance sample begins. Never retain or log body data.
  const body = Buffer.from(await response.arrayBuffer());
  if (body.byteLength > 1024 * 1024) {
    throw new Error(path + " exceeded the 1 MiB route-smoke response cap.");
  }
  result.bytes = body.byteLength;
  return result;
}

try {
  await waitForServer();

  const routeChecks = [];
  routeChecks.push(await checkRoute("/login", 200));
  routeChecks.push(await checkRoute("/signup", 200));

  // The CI job deliberately provides no CRON_SECRET. These checks prove both
  // protected entry points fail closed before any job processing can begin.
  routeChecks.push(await checkRoute("/api/cron/background-jobs", 503));
  routeChecks.push(await checkRoute("/api/cron/email-delivery", 503));

  const config = readLoadConfig({
    AL_TASK_LOAD_ENV: "local",
    AL_TASK_LOAD_BASE_URL: origin,
    AL_TASK_LOAD_PATHS: "/login,/signup",
    AL_TASK_LOAD_CONCURRENCY: "2",
    AL_TASK_LOAD_DURATION_SECONDS: "15",
    AL_TASK_LOAD_MAX_REQUESTS: "40",
    AL_TASK_LOAD_TIMEOUT_MS: "10000",
    AL_TASK_LOAD_MAX_RESPONSE_BYTES: String(1024 * 1024),
    AL_TASK_LOAD_P95_BUDGET_MS: "5000",
    AL_TASK_LOAD_MAX_ERROR_RATE_PERCENT: "0",
  });
  const loadReport = await runLoadTest(config);

  if (loadReport.errorCount !== 0 || !loadReport.thresholdsPassed || loadReport.totalRequests === 0) {
    throw new Error("Local production GET smoke did not meet its zero-error / 5-second p95 check: " + JSON.stringify({
      totalRequests: loadReport.totalRequests,
      errorCount: loadReport.errorCount,
      p95Ms: loadReport.latencyMs.p95,
      thresholdFailures: loadReport.thresholdFailures,
    }));
  }

  console.log(JSON.stringify({
    suite: "AL Task production-build loopback smoke",
    environment: "local-production-build",
    origin,
    routeChecks,
    load: {
      method: "GET",
      paths: loadReport.paths,
      concurrency: loadReport.concurrency,
      totalRequests: loadReport.totalRequests,
      successCount: loadReport.successCount,
      errorCount: loadReport.errorCount,
      requestsPerSecond: loadReport.requestsPerSecond,
      latencyMs: loadReport.latencyMs,
      bytesReceived: loadReport.bytesReceived,
      thresholdsPassed: loadReport.thresholdsPassed,
      thresholdFailures: loadReport.thresholdFailures,
    },
    note: "Metadata only. Response bodies, cookies, headers and production data are not recorded.",
  }, null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : "Production smoke failed.");
  process.exitCode = 1;
} finally {
  if (child.exitCode === null) {
    const exited = once(child, "exit").catch(() => undefined);
    child.kill("SIGTERM");
    await Promise.race([exited, delay(5000)]);
    if (child.exitCode === null) child.kill("SIGKILL");
  }
  await new Promise((resolveClose) => supabaseMock.close(() => resolveClose()));
}
