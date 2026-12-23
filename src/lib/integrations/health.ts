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
    measure("coingecko", "CoinGecko TRX/USD API", "The approved public price endpoint returned a valid TRX/USD value.", async () => {
      const price = await fetchTrxUsdPrice({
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
