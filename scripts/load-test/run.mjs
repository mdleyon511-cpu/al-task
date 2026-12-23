import { pathToFileURL } from "node:url";
import { performance } from "node:perf_hooks";
import { readLoadConfig } from "./config.mjs";

function rounded(value) {
  return Math.round(value * 100) / 100;
}

export function percentile(values, fraction) {
  if (!Array.isArray(values) || values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const position = (sorted.length - 1) * Math.min(1, Math.max(0, fraction));
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  const weight = position - lower;
  return rounded(sorted[lower] + (sorted[upper] - sorted[lower]) * weight);
}

async function consumeBody(body, maxBytes) {
  if (!body) return { bytes: 0, complete: true };
  const reader = body.getReader();
  let bytes = 0;

  try {
    while (true) {
      const part = await reader.read();
      if (part.done) return { bytes, complete: true };
      bytes += part.value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel();
        return { bytes, complete: false };
      }
    }
  } finally {
    reader.releaseLock();
  }
}

/**
 * Execute a bounded set of same-origin GET requests.
 * This intentionally has no POST, PUT, PATCH or DELETE support.
 */
export async function runLoadTest(config, fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== "function") throw new Error("A Fetch-compatible request function is required.");

  const startedAt = performance.now();
  const deadline = startedAt + config.durationSeconds * 1000;
  const samples = [];
  let nextRequest = 0;

  async function worker() {
    while (performance.now() < deadline && nextRequest < config.maxRequests) {
      const requestNumber = nextRequest;
      nextRequest += 1;
      const path = config.paths[requestNumber % config.paths.length];
      const target = new URL(path, config.baseUrl);

      const headers = { accept: "text/html,application/xhtml+xml,application/json" };
      if (config.cookie) headers.cookie = config.cookie;

      const requestStartedAt = performance.now();
      try {
        const response = await fetchImpl(target, {
          method: "GET",
          headers,
          redirect: "manual",
          signal: AbortSignal.timeout(config.timeoutMs),
        });
        const body = await consumeBody(response.body, config.maxResponseBytes);
        const latencyMs = rounded(performance.now() - requestStartedAt);
        let error = null;
        if (!body.complete) error = "response_too_large";
        else if (response.status < 200 || response.status >= 300) error = "http_" + response.status;

        samples.push({
          path,
          status: response.status,
          latencyMs,
          bytes: body.bytes,
          error,
        });
      } catch (error) {
        const latencyMs = rounded(performance.now() - requestStartedAt);
        const code = error?.name === "TimeoutError" || error?.name === "AbortError"
          ? "timeout"
          : "network_error";
        samples.push({ path, status: 0, latencyMs, bytes: 0, error: code });
      }
    }
  }

  await Promise.all(Array.from({ length: config.concurrency }, () => worker()));
  const elapsedMs = Math.max(1, performance.now() - startedAt);
  const latencies = samples.map((sample) => sample.latencyMs);
  const statusCounts = {};
  const errorCounts = {};

  for (const sample of samples) {
    const statusKey = String(sample.status);
    statusCounts[statusKey] = (statusCounts[statusKey] ?? 0) + 1;
    if (sample.error) errorCounts[sample.error] = (errorCounts[sample.error] ?? 0) + 1;
  }

  const totalRequests = samples.length;
  const errorCount = samples.filter((sample) => sample.error !== null).length;
  const errorRatePercent = totalRequests === 0 ? 0 : rounded((errorCount / totalRequests) * 100);
  const p95 = percentile(latencies, 0.95);
  const thresholdFailures = [];

  if (config.p95BudgetMs !== null && p95 !== null && p95 > config.p95BudgetMs) {
    thresholdFailures.push("p95_latency_budget_exceeded");
  }
  if (
    config.maxErrorRatePercent !== null &&
    errorRatePercent > config.maxErrorRatePercent
  ) {
    thresholdFailures.push("error_rate_budget_exceeded");
  }

  return {
    environment: config.environment,
    origin: config.baseUrl.origin,
    paths: config.paths,
    concurrency: config.concurrency,
    durationSeconds: rounded(elapsedMs / 1000),
    totalRequests,
    requestsPerSecond: rounded(totalRequests / (elapsedMs / 1000)),
    successCount: totalRequests - errorCount,
    errorCount,
    errorRatePercent,
    statusCounts,
    errorCounts,
    latencyMs: {
      min: latencies.length ? rounded(Math.min(...latencies)) : null,
      mean: latencies.length ? rounded(latencies.reduce((sum, value) => sum + value, 0) / latencies.length) : null,
      p50: percentile(latencies, 0.5),
      p95,
      p99: percentile(latencies, 0.99),
      max: latencies.length ? rounded(Math.max(...latencies)) : null,
    },
    bytesReceived: samples.reduce((sum, sample) => sum + sample.bytes, 0),
    thresholdsPassed: thresholdFailures.length === 0,
    thresholdFailures,
  };
}

async function main() {
  const config = readLoadConfig(process.env);
  const report = await runLoadTest(config);
  console.log("AL Task controlled GET-only load-test report");
  console.log(JSON.stringify(report, null, 2));
  if (report.errorCount > 0 || !report.thresholdsPassed) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : "Load test failed.");
    process.exitCode = 1;
  });
}
