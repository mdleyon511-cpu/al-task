import "server-only";
import { createServiceClient } from "@/lib/supabase/service";
import { siteUrl } from "@/lib/auth/site";
import { getSmtpPublicStatus, sendTransactionalEmail } from "@/lib/email/smtp";
import { renderNotificationEmail } from "@/lib/email/core/notification-template";

type OutboxItem={
  outbox_id:string; notification_id:string; user_id:string; category:string;
  notification_type:string; title:string; message:string; destination:string|null; attempt_count:number;
};
export type EmailDeliverySummary={ok:boolean;reason?:"smtp_not_configured"|"outbox_unavailable";claimed:number;sent:number;failed:number;skipped:number};

const SAFE_FAILURES=new Set([
  "smtp_auth_failed","smtp_timeout","smtp_connection_failed","smtp_rejected",
  "provider_error","template_error","recipient_lookup_failed","recipient_invalid"
]);

export function classifyEmailFailure(error:unknown):string{
  const e=error&&typeof error==="object"?error as Record<string,unknown>:{};
  const code=typeof e.code==="string"?e.code:"";
  if(code==="EAUTH") return "smtp_auth_failed";
  if(["ETIMEDOUT","ESOCKET","ETIMEOUT"].includes(code)) return "smtp_timeout";
  if(["ECONNECTION","EDNS","ECONNREFUSED","ECONNRESET","EHOSTUNREACH","ENOTFOUND"].includes(code)) return "smtp_connection_failed";
  if(["ERECIPIENT_REJECTED","EENVELOPE"].includes(code)) return "smtp_rejected";
  if(error instanceof Error&&error.message==="INVALID_EMAIL_SITE_ORIGIN") return "template_error";
  return "provider_error";
}

async function finish(service:ReturnType<typeof createServiceClient>,id:string,status:"sent"|"failed"|"skipped",code:string|null):Promise<boolean>{
  const safeCode=code&&SAFE_FAILURES.has(code)?code:null;
  const {data,error}=await service.rpc("service_finish_email_outbox",{p_id:id,p_status:status,p_error_code:safeCode});
  return !error&&data===true;
}

/** Bounded server-side batch. Preferences are applied before enqueue; recipients are resolved from verified Auth records. */
export async function processEmailOutbox(batch=3):Promise<EmailDeliverySummary>{
  if(!getSmtpPublicStatus().configured) return {ok:false,reason:"smtp_not_configured",claimed:0,sent:0,failed:0,skipped:0};
  const service=createServiceClient();
  const {data,error}=await service.rpc("service_claim_email_outbox",{p_batch:Math.min(Math.max(Math.trunc(batch)||3,1),3)});
  if(error) return {ok:false,reason:"outbox_unavailable",claimed:0,sent:0,failed:0,skipped:0};

  const items=Array.isArray(data)?data as OutboxItem[]:[];
  const summary:EmailDeliverySummary={ok:true,claimed:items.length,sent:0,failed:0,skipped:0};
  let origin:string|null=null;
  for(const item of items){
    let status:"sent"|"failed"|"skipped"="failed";
    let errorCode:string|null=null;
    try{
      const {data:response,error:lookupError}=await service.auth.admin.getUserById(item.user_id);
      if(lookupError){
        errorCode="recipient_lookup_failed";
        throw new Error("RECIPIENT_LOOKUP_FAILED");
      }
      const user=response.user;
      if(!user||!user.email||!user.email_confirmed_at){
        status="skipped";
      }else if(!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(user.email)||user.email.length>254){
        status="skipped";
        errorCode="recipient_invalid";
      }else{
        origin??=await siteUrl();
        const rendered=renderNotificationEmail({
          notificationType:item.notification_type,category:item.category,
          title:item.title,message:item.message,destination:item.destination,siteOrigin:origin
        });
        await sendTransactionalEmail({...rendered,to:user.email});
        status="sent";
      }
    }catch(error){
      status="failed";
      errorCode=errorCode??classifyEmailFailure(error);
    }
    const completed=await finish(service,item.outbox_id,status,errorCode);
    if(!completed){summary.failed+=1;continue;}
    if(status==="sent") summary.sent+=1;
    else if(status==="skipped") summary.skipped+=1;
    else summary.failed+=1;
  }
  return summary;
}
