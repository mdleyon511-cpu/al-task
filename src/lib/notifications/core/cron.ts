// Scheduler endpoint helpers. Pure module. The endpoint is protected by a shared secret (CRON_SECRET) sent as "Authorization: Bearer <secret>"
// (Vercel Cron sends this header automatically when the CRON_SECRET environment variable is set). Compared in constant time.
export function timingSafeEqualStr(a: string, b: string): boolean {
  const n = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < n; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}
export type CronAuth = { ok: true } | { ok: false; status: 401 | 503 };
export function authorizeCron(authorization: string | null, secret: string | undefined): CronAuth {
  if (!secret || secret.length < 16) return { ok: false, status: 503 };           // not configured (or too weak): never open
  const m = /^Bearer (.+)$/.exec(authorization ?? "");
  if (!m || !timingSafeEqualStr(m[1], secret)) return { ok: false, status: 401 };
  return { ok: true };
}
export interface SchedulerClient { rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message?: string } | null }> }
export async function runScheduler(client: SchedulerClient, batch = 200, maxAnnouncements = 5): Promise<{ ok: boolean; result?: unknown }> {
  const r = await client.rpc("service_process_announcements", { p_batch: batch, p_max_announcements: maxAnnouncements });
  return r.error ? { ok: false } : { ok: true, result: r.data };
}
