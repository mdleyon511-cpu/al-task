export type SmtpPublicStatus = {
  configured: boolean;
  host: string | null;
  port: 465 | 587 | null;
  fromEmail: string | null;
  fromName: string | null;
  missing: string[];
  invalid: string[];
};
export type SmtpServerConfig = { host: string; port: 465 | 587; user: string; password: string; fromEmail: string; fromName: string };
export type ParsedSmtpEnvironment = { config: SmtpServerConfig | null; status: SmtpPublicStatus };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HOST_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))*$/i;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;
function clean(value: string | undefined): string { return typeof value === "string" ? value.trim() : ""; }

/** Parse server-only environment values without copying credentials into the public status object. */
export function parseSmtpEnvironment(env: Record<string, string | undefined>): ParsedSmtpEnvironment {
  const missing: string[] = [];
  const invalid: string[] = [];
  const host = clean(env.SMTP_HOST);
  const portValue = clean(env.SMTP_PORT);
  const user = clean(env.SMTP_USER);
  const password = typeof env.SMTP_PASSWORD === "string" ? env.SMTP_PASSWORD : "";
  const fromEmail = clean(env.SMTP_FROM_EMAIL);
  const fromName = clean(env.SMTP_FROM_NAME);

  if (!host) missing.push("SMTP_HOST");
  else if (!HOST_RE.test(host)) invalid.push("SMTP_HOST");
  let port: 465 | 587 | null = null;
  if (!portValue) missing.push("SMTP_PORT");
  else if (portValue === "465" || portValue === "587") port = Number(portValue) as 465 | 587;
  else invalid.push("SMTP_PORT");
  if (!user) missing.push("SMTP_USER");
  else if (user.length > 320 || CONTROL_RE.test(user)) invalid.push("SMTP_USER");
  if (!password.trim()) missing.push("SMTP_PASSWORD");
  else if (password.length > 1024 || CONTROL_RE.test(password)) invalid.push("SMTP_PASSWORD");
  if (!fromEmail) missing.push("SMTP_FROM_EMAIL");
  else if (fromEmail.length > 254 || CONTROL_RE.test(fromEmail) || !EMAIL_RE.test(fromEmail)) invalid.push("SMTP_FROM_EMAIL");
  if (!fromName) missing.push("SMTP_FROM_NAME");
  else if (fromName.length > 80 || CONTROL_RE.test(fromName)) invalid.push("SMTP_FROM_NAME");

  const configured = missing.length === 0 && invalid.length === 0 && port !== null;
  const status: SmtpPublicStatus = {
    configured,
    host: host && HOST_RE.test(host) ? host : null,
    port,
    fromEmail: fromEmail && fromEmail.length <= 254 && EMAIL_RE.test(fromEmail) && !CONTROL_RE.test(fromEmail) ? fromEmail : null,
    fromName: fromName && fromName.length <= 80 && !CONTROL_RE.test(fromName) ? fromName : null,
    missing,
    invalid,
  };
  if (!configured || !port) return { config: null, status };
  return { config: { host, port, user, password, fromEmail, fromName }, status };
}
