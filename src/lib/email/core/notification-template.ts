import { categoryLabel, safeDestination } from "@/lib/notifications/core/model";

export type NotificationEmailInput = {
  notificationType: string;
  category: string;
  title: string;
  message: string;
  destination: string | null;
  siteOrigin: string;
};
export type RenderedNotificationEmail = { subject: string; text: string; html: string };

export function escapeEmailHtml(value: string): string {
  return value.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");
}
const cleanSubject=(value:string)=>value.replace(/[\\r\\n\\u0000-\\u001f\\u007f]/g," ").replace(/\\s+/g," ").trim().slice(0,160);

function emailKind(category:string):{eyebrow:string;accent:string}{
  if(category==="support_updates") return {eyebrow:"Support desk",accent:"Your support ticket has an update."};
  if(category==="campaign_updates"||category==="pro_campaign_updates") return {eyebrow:"Campaign activity",accent:"There is an update to one of your campaigns."};
  return {eyebrow:categoryLabel(category),accent:"There is a new update in your AL Task account."};
}

export function renderNotificationEmail(input:NotificationEmailInput):RenderedNotificationEmail{
  const title=cleanSubject(input.title||"New AL Task notification")||"New AL Task notification";
  const message=typeof input.message==="string"?input.message.slice(0,2000):"";
  const kind=emailKind(input.category);
  const site=new URL(input.siteOrigin);
  if(site.protocol!=="https:"&&site.hostname!=="localhost"&&site.hostname!=="127.0.0.1") throw new Error("INVALID_EMAIL_SITE_ORIGIN");

  const destination=safeDestination(input.destination);
  const actionUrl=destination?new URL(destination,site.origin).toString():null;
  const preferencesUrl=new URL("/account/notifications/preferences",site.origin).toString();
  const hTitle=escapeEmailHtml(title);
  const hMessage=escapeEmailHtml(message).replace(/\\n/g,"<br>");
  const hEyebrow=escapeEmailHtml(kind.eyebrow);
  const hAccent=escapeEmailHtml(kind.accent);
  const action=actionUrl?'<p style="margin:26px 0 0;"><a href="'+escapeEmailHtml(actionUrl)+'" style="display:inline-block;padding:13px 21px;border-radius:9px;background:#4f46e5;color:#ffffff;text-decoration:none;font-size:14px;font-weight:700;">View update</a></p>':"";
  const textAction=actionUrl?"\\nView update: "+actionUrl+"\\n":"";
  const subject=("AL Task — "+title).slice(0,180);
  const text=[
    "AL TASK",kind.eyebrow,title,"",message,textAction,
    "Manage notification preferences: "+preferencesUrl,"",
    "This is an automated account message from AL Task."
  ].join("\\n");
  const html='<!doctype html>\n<html lang="en">\n<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>'+hTitle+'</title></head>\n'
  +'<body style="margin:0;padding:32px 12px;background:#f3f5fb;font-family:Arial,Helvetica,sans-serif;color:#172033;">\n'
  +'<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td align="center">\n'
  +'<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background:#ffffff;border:1px solid #e4e8f0;border-radius:18px;overflow:hidden;">\n'
  +'<tr><td style="padding:24px 30px;background:#111827;color:#ffffff;"><div style="font-size:12px;font-weight:700;letter-spacing:2px;color:#a5b4fc;">AL TASK</div><div style="margin-top:13px;font-size:11px;font-weight:700;letter-spacing:1.6px;text-transform:uppercase;color:#a5b4fc;">'+hEyebrow+'</div><div style="margin-top:8px;font-size:23px;line-height:1.3;font-weight:700;">'+hTitle+'</div></td></tr>\n'
  +'<tr><td style="padding:30px;"><p style="margin:0 0 12px;color:#475569;font-size:13px;line-height:1.7;">'+hAccent+'</p><div style="font-size:15px;line-height:1.8;color:#1e293b;overflow-wrap:anywhere;">'+hMessage+'</div>'+action
  +'<p style="margin:26px 0 0;padding-top:18px;border-top:1px solid #e5e7eb;font-size:12px;line-height:1.7;color:#64748b;">Notification settings: <a href="'+escapeEmailHtml(preferencesUrl)+'" style="color:#4338ca;text-decoration:underline;">manage your email preferences</a>.</p>'
  +'<div style="margin-top:18px;font-size:11px;line-height:1.6;color:#94a3b8;">AL Task · Account services. This is an automated message; replies are not monitored.</div></td></tr></table></td></tr></table></body></html>';
  return {subject,text,html};
}
