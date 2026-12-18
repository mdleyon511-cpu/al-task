import "server-only";

/** Unread count for the bell. A failed lookup must never break a page: it returns 0 (no badge). The database function reads the caller's own rows only. */
export async function unreadCount(db: { rpc(fn: string): PromiseLike<{ data: unknown; error: unknown }> }): Promise<number> {
  try {
    const r = await db.rpc("my_notification_unread_count");
    const n = Number(r.data);
    return !r.error && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  } catch { return 0; }
}
