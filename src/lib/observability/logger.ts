export type OperationalLogLevel = "info" | "warn" | "error";

type SafeLogFields = {
  route?: string;
  routeType?: string;
  method?: string;
  outcome?: string;
  failureCode?: string;
};

/** Emits structured, deliberately allow-listed metadata. Never log raw request data or provider errors. */
export function logOperationalEvent(
  level: OperationalLogLevel,
  event: string,
  fields: SafeLogFields = {},
): void {
  const eventCode = /^[a-z][a-z0-9_.-]{2,63}$/.test(event) ? event : "invalid_event";
  const safe = {
    timestamp: new Date().toISOString(),
    service: "al-task",
    event: eventCode,
    ...(fields.route && /^[a-zA-Z0-9_./\[\]-]{1,180}$/.test(fields.route) ? { route: fields.route } : {}),
    ...(fields.routeType && /^(render|route|action|proxy)$/.test(fields.routeType) ? { routeType: fields.routeType } : {}),
    ...(fields.method && /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/.test(fields.method) ? { method: fields.method } : {}),
    ...(fields.outcome && /^(failed|blocked|degraded|success)$/.test(fields.outcome) ? { outcome: fields.outcome } : {}),
    ...(fields.failureCode && /^[a-z][a-z0-9_]{2,63}$/.test(fields.failureCode) ? { failureCode: fields.failureCode } : {}),
  };
  const line = JSON.stringify(safe);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.info(line);
}
