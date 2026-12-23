import "server-only";
import nodemailer from "nodemailer";
import { parseSmtpEnvironment, type SmtpPublicStatus, type SmtpServerConfig } from "./core/config";
export type { SmtpPublicStatus } from "./core/config";

export function getSmtpPublicStatus(): SmtpPublicStatus {
  return parseSmtpEnvironment(process.env).status;
}

function createSmtpTransport(config: SmtpServerConfig) {
  return nodemailer.createTransport({
    host: config.host, port: config.port,
    secure: config.port === 465, requireTLS: config.port === 587,
    auth: { user: config.user, pass: config.password },
    connectionTimeout: 8_000, greetingTimeout: 5_000, socketTimeout: 10_000, dnsTimeout: 5_000,
    tls: { minVersion: "TLSv1.2", rejectUnauthorized: true }, logger: false, debug: false,
  });
}

export async function verifySmtpConnection(): Promise<void> {
  const parsed = parseSmtpEnvironment(process.env);
  if (!parsed.config) throw new Error("SMTP_NOT_CONFIGURED");
  const transporter = createSmtpTransport(parsed.config);
  try { await transporter.verify(); } finally { transporter.close(); }
}

/** Send one infrastructure check to the signed-in, verified Admin chosen by the server route. */
export async function sendSmtpTestEmail(recipient: string): Promise<void> {
  const parsed = parseSmtpEnvironment(process.env);
  if (!parsed.config) throw new Error("SMTP_NOT_CONFIGURED");
  const config = parsed.config;
  const transporter = createSmtpTransport(config);
  try {
    await transporter.verify();
    await transporter.sendMail({
      from: { name: config.fromName, address: config.fromEmail },
      to: recipient,
      subject: "AL Task email service test",
      text: [
        "Your AL Task email service test was accepted by the SMTP server.",
        "",
        "This message was requested by a signed-in administrator to verify the email transport.",
        "No action is needed.",
        "",
        "AL Task",
      ].join("\n"),
      html: [
        '<div style="margin:0;padding:36px 16px;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#0f172a">',
        '<div style="max-width:540px;margin:0 auto;border:1px solid #e2e8f0;border-radius:18px;background:#ffffff;overflow:hidden">',
        '<div style="padding:24px 28px;background:#111827;color:#ffffff">',
        '<div style="font-size:11px;letter-spacing:2px;font-weight:700;color:#a5b4fc">AL TASK</div>',
        '<h1 style="margin:12px 0 0;font-size:22px;line-height:1.35">Email service check</h1>',
        '</div>',
        '<div style="padding:28px">',
        '<p style="margin:0 0 12px;font-size:15px;line-height:1.7">Your AL Task email service test was accepted by the SMTP server.</p>',
        '<p style="margin:0;color:#475569;font-size:14px;line-height:1.7">This message was requested by a signed-in administrator to verify the email transport. No action is needed.</p>',
        '<div style="margin-top:24px;padding-top:18px;border-top:1px solid #e2e8f0;color:#64748b;font-size:12px">AL Task · Platform notifications</div>',
        '</div></div></div>',
      ].join(""),
      signal: AbortSignal.timeout(15_000),
    });
  } finally {
    transporter.close();
  }
}


export type TransactionalEmail = { to: string; subject: string; text: string; html: string };
const TRANSACTION_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function createTransactionalTransport() {
  const parsed = parseSmtpEnvironment(process.env);
  if (!parsed.config) throw new Error("SMTP_NOT_CONFIGURED");
  const config = parsed.config;
  const transporter = createSmtpTransport(config);
  return { transporter, config };
}

/** Server-only sender. Callers must resolve recipients from verified server-side account records. */
export async function sendTransactionalEmail(mail: TransactionalEmail): Promise<void> {
  const to = typeof mail.to === "string" ? mail.to.trim() : "";
  const subject = typeof mail.subject === "string"
    ? mail.subject.replace(/[\r\n\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 180)
    : "";
  if (!TRANSACTION_EMAIL_RE.test(to) || to.length > 254) throw new Error("EMAIL_RECIPIENT_INVALID");
  if (!subject || typeof mail.text !== "string" || typeof mail.html !== "string") throw new Error("EMAIL_CONTENT_INVALID");

  const { transporter, config } = createTransactionalTransport();
  try {
    const sent = await transporter.sendMail({
      from: { name: config.fromName, address: config.fromEmail },
      to,
      subject,
      text: mail.text,
      html: mail.html,
      signal: AbortSignal.timeout(15_000),
    });
    if (!sent.accepted?.length) {
      const error = new Error("EMAIL_NOT_ACCEPTED") as Error & { code: string };
      error.code = "ERECIPIENT_REJECTED";
      throw error;
    }
  } finally {
    transporter.close();
  }
}
