// Worker / Advertiser panel modes. Pure module.
// The mode is derived from the URL path and VALIDATED against public.user_roles
// on the server for every request. A role value sent by the browser is never used.
// "admin" is deliberately not a mode: admin access lives in admin_user_roles and
// is not part of this phase.

export const MODES = ["worker", "advertiser"] as const;
export type Mode = (typeof MODES)[number];

export const MODE_LABEL: Record<Mode, string> = { worker: "Worker", advertiser: "Advertiser" };
export const MODE_HOME: Record<Mode, string> = { worker: "/worker", advertiser: "/advertiser" };

export function isMode(value: unknown): value is Mode {
  return typeof value === "string" && (MODES as readonly string[]).includes(value);
}

/** Turn user_roles rows into the ordered, de-duplicated list of modes. Unknown values (e.g. "admin") are dropped. */
export function resolveModes(rows: readonly { role?: unknown }[] | null | undefined): Mode[] {
  const found = new Set<Mode>();
  for (const row of rows ?? []) if (isMode(row?.role)) found.add(row.role);
  return MODES.filter((m) => found.has(m));
}

export type AccessDecision = { kind: "allow" } | { kind: "redirect"; to: string };

export const NO_ACCESS_FALLBACK = "/account";

/**
 * Decide whether the signed-in user may open `requested`.
 * `held` MUST come from the database (user_roles), never from the request.
 */
export function decideAccess(requested: Mode, held: readonly Mode[]): AccessDecision {
  if (held.includes(requested)) return { kind: "allow" };
  const other = held[0];
  return { kind: "redirect", to: other ? MODE_HOME[other] : NO_ACCESS_FALLBACK };
}

/** Modes shown in the switcher: only held ones, in a stable order. */
export function switchableModes(held: readonly Mode[]): Mode[] {
  return MODES.filter((m) => held.includes(m));
}
