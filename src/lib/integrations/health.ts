import "server-only";
import { createServiceClient, serviceConfigured } from "@/lib/supabase/service";
import { getSmtpPublicStatus, verifySmtpConnection } from "@/lib/email/smtp";
import { fetchTrxUsdPrice } from "@/lib/integrations/core/trx-price";
import type { createSupabaseServerClient } from "@/lib/auth/supabase-server";

export type IntegrationHealthStatus = "healthy" | "not_configured" | "failed";
export type IntegrationHealthItem = {
  id: string;
  name: string;
  status: IntegrationHealthStatus;
  summary: string;
  durationMs: number | null;
};
export type IntegrationHealthResult = { checkedAt: string; checks: IntegrationHealthItem[] };
type SupabaseSessionClient = Awaited<ReturnType<typeof createSupabaseServerClient>>;

const RETRYABLE_HTTP = new Set([408, 425, 500, 502, 503, 504]);
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function getIntegrationConfiguration() {
  return {
    githubTokenConfigured: !!process.env.GITHUB_TOKEN?.trim(),
    youtubeApiKeyConfigured: !!process.env.YOUTUBE_API_KEY?.trim(),
  };
}

/** Fixed GET-only provider probe. URLs are authored here and never accepted from a request. */
async function providerJson(url: string, headers: Record<string, string> = {}): Promise<Record<string, unknown>> {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3_500);
    try {
      let response: Response;
      try {
        response = await fetch(url, {
          method: "GET",
          headers: { accept: "application/json", ...headers },
          signal: controller.signal,
          cache: "no-store",
          redirect: "error",
        });
      } catch {
        if (attempt < 2) {
          await wait(200);
          continue;
        }
        throw new Error(controller.signal.aborted ? "INTEGRATION_TIMEOUT" : "INTEGRATION_NETWORK_ERROR");
      }

      if (RETRYABLE_HTTP.has(response.status) && attempt < 2) {
        await wait(200);
        continue;
      }
      if (!response.ok) {
        throw new Error(RETRYABLE_HTTP.has(response.status) ? "INTEGRATION_RETRY_EXHAUSTED" : "INTEGRATION_HTTP_REJECTED");
      }

      let body: unknown;
      try {
        body = await response.json();
      } catch {
        throw new Error("INTEGRATION_INVALID_RESPONSE");
      }
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw new Error("INTEGRATION_INVALID_RESPONSE");
      }
      return body as Record<string, unknown>;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error("INTEGRATION_RETRY_EXHAUSTED");
}

async function measure(
  id: string,
  name: string,
  summary: string,
  operation: () => Promise<unknown>,
  timeoutMs = 8_000,
): Promise<IntegrationHealthItem> {
  const started = Date.now();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      operation(),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error("INTEGRATION_HEALTH_TIMEOUT")), timeoutMs);
      }),
    ]);
    return { id, name, status: "healthy", summary, durationMs: Math.max(0, Date.now() - started) };
  } catch {
    const durationMs = Math.max(0, Date.now() - started);
    console.warn("[altask:integration-health]", {
      integration: id,
      outcome: "failed",
      failureCode: durationMs >= timeoutMs ? "timeout_or_unavailable" : "provider_error",
    });
    return {
      id,
      name,
      status: "failed",
      summary: "The connection could not be verified. Review hosting logs for the safe failure code.",
      durationMs,
    };
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

/** Live, read-only checks. No credentials or raw provider responses are returned to the browser. */
export async function runIntegrationHealth(
  supabase: SupabaseSessionClient,
  userId: string,
): Promise<IntegrationHealthResult> {
  const smtp = getSmtpPublicStatus();
  const { githubTokenConfigured, youtubeApiKeyConfigured } = getIntegrationConfiguration();
  const checks: Promise<IntegrationHealthItem>[] = [
    measure("supabase-auth", "Supabase Auth", "The current verified Admin session was revalidated by Supabase Auth.", async () => {
      const { data, error } = await supabase.auth.getUser();
      if (error || data.user?.id !== userId || !data.user.email_confirmed_at) throw new Error("AUTH_HEALTH_FAILED");
    }),
    measure("supabase-database", "Supabase Database", "A session-scoped query against the Admin's own profile completed.", async () => {
      const { error } = await supabase.from("profiles").select("id").eq("id", userId).maybeSingle();
      if (error) throw new Error("DATABASE_HEALTH_FAILED");
    }),
    !serviceConfigured()
      ? Promise.resolve({
          id: "supabase-storage",
          name: "Supabase Storage",
          status: "not_configured" as const,
          summary: "The server-side Storage service credential is not configured.",
          durationMs: null,
        })
      : measure("supabase-storage", "Supabase Storage", "The private profile-avatars bucket accepted a server-side listing check for this Admin's own folder.", async () => {
          const { error } = await createServiceClient().storage.from("profile-avatars").list(userId, { limit: 1 });
          if (error) throw new Error("STORAGE_HEALTH_FAILED");
        }),
    !smtp.configured
      ? Promise.resolve({
          id: "smtp",
          name: "Application SMTP",
          status: "not_configured" as const,
          summary: "SMTP environment values are incomplete or invalid. See Email Infrastructure.",
          durationMs: null,
        })
      : measure("smtp", "Application SMTP", "The SMTP server completed TLS negotiation and authentication. No message was sent.", verifySmtpConnection),
    measure("bluesky", "Bluesky AT Protocol AppView", "The official public AppView returned a valid profile response. No account credential is used.", async () => {
      const profile = await providerJson("https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=atproto.com");
      if (typeof profile.did !== "string") throw new Error("BLUESKY_INVALID_RESPONSE");
    }),
    measure("github-api", "GitHub REST API", githubTokenConfigured
      ? "The official GitHub REST API accepted the platform's server-side token."
      : "The official public API is reachable; this uses the shared anonymous quota because no platform token is configured.", async () => {
      const result = await providerJson("https://api.github.com/rate_limit", {
        "x-github-api-version": "2022-11-28",
        ...(process.env.GITHUB_TOKEN?.trim() ? { authorization: "Bearer " + process.env.GITHUB_TOKEN.trim() } : {}),
      });
      const resources = result.resources as { core?: { limit?: unknown } } | undefined;
      if (typeof resources?.core?.limit !== "number" || resources.core.limit <= 0) throw new Error("GITHUB_INVALID_RESPONSE");
    }),
    !youtubeApiKeyConfigured
      ? Promise.resolve({
          id: "youtube-api",
          name: "YouTube Data API v3",
          status: "not_configured" as const,
          summary: "YOUTUBE_API_KEY is not configured. YouTube profile verification stays on manual review.",
          durationMs: null,
        })
      : measure("youtube-api", "YouTube Data API v3", "The official YouTube Data API accepted the server-side platform key.", async () => {
          const key = process.env.YOUTUBE_API_KEY?.trim();
          if (!key) throw new Error("YOUTUBE_NOT_CONFIGURED");
          const result = await providerJson("https://www.googleapis.com/youtube/v3/channels?part=id&id=UC_x5XG1OV2P6uZZ5FSM9Ttw&key=" + encodeURIComponent(key));
          if (!Array.isArray(result.items)) throw new Error("YOUTUBE_INVALID_RESPONSE");
        }),
    measure("coingecko", "CoinGecko TRX/USD API", "The approved public price endpoint returned a valid TRX/USD value.", async () => {
      const price = await fetchTrxUsdPrice({
        timeoutMs: 3_500,
        onFailure: (failure) => console.warn("[altask:integration]", {
          provider: "coingecko",
          operation: "health-check",
          outcome: "failed",
          failureCode: failure.failureCode,
          attempts: failure.attempt,
        }),
      });
      if (!price) throw new Error("COINGECKO_HEALTH_FAILED");
    }, 13_000),
  ];

  return { checkedAt: new Date().toISOString(), checks: await Promise.all(checks) };
}
