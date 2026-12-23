/**
 * The only approved unauthenticated external API currently used by the platform:
 * CoinGecko's public TRX/USD spot-price endpoint.
 * Origin and path are constants; callers cannot supply URLs, headers, API keys or bodies.
 */
export const COINGECKO_TRX_USD_URL =
  "https://api.coingecko.com/api/v3/simple/price?ids=tron&vs_currencies=usd";

export type TrxPriceFailure = {
  failureCode: "timeout" | "network_error" | "http_retry_exhausted" | "http_rejected" | "invalid_response";
  attempt: number;
};

type PriceResponse = { ok: boolean; status: number; json(): Promise<unknown> };
type Fetcher = (input: string, init: RequestInit) => Promise<PriceResponse>;
const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function fetchTrxUsdPrice(options: {
  fetcher?: Fetcher;
  wait?: (ms: number) => Promise<void>;
  onFailure?: (failure: TrxPriceFailure) => void;
  timeoutMs?: number;
  maxAttempts?: number;
} = {}): Promise<{ rate: string; source: string } | null> {
  const fetcher = options.fetcher ?? (fetch as unknown as Fetcher);
  const wait = options.wait ?? sleep;
  const timeoutMs = Math.min(10_000, Math.max(1_000, Math.trunc(options.timeoutMs ?? 6_000)));
  const maxAttempts = Math.min(2, Math.max(1, Math.trunc(options.maxAttempts ?? 2)));
  const report = (failure: TrxPriceFailure) => {
    try { options.onFailure?.(failure); } catch { /* diagnostics must not affect quote creation */ }
  };

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetcher(COINGECKO_TRX_USD_URL, {
        method: "GET",
        headers: { accept: "application/json" },
        signal: controller.signal,
        cache: "no-store",
        redirect: "error",
      });
      if (!response.ok) {
        if (RETRYABLE_STATUS.has(response.status) && attempt < maxAttempts) {
          await wait(250);
          continue;
        }
        report({
          failureCode: RETRYABLE_STATUS.has(response.status) ? "http_retry_exhausted" : "http_rejected",
          attempt,
        });
        return null;
      }

      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        report({ failureCode: "invalid_response", attempt });
        return null;
      }
      const tron = payload && typeof payload === "object"
        ? (payload as { tron?: { usd?: unknown } }).tron
        : undefined;
      const value = tron?.usd;
      if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value >= 1_000) {
        report({ failureCode: "invalid_response", attempt });
        return null;
      }
      return { rate: value.toFixed(8), source: "coingecko.com simple/price" };
    } catch {
      const failureCode = controller.signal.aborted ? "timeout" : "network_error";
      if (attempt < maxAttempts) {
        await wait(250);
        continue;
      }
      report({ failureCode, attempt });
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}
