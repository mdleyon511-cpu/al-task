import { NextResponse } from "next/server";
import { authorizeCron } from "@/lib/notifications/core/cron";
import { processEmailOutbox } from "@/lib/email/delivery";

/** Protected bounded dispatcher; deployment scheduling is configured separately. */
async function handle(request:Request){
  const auth=authorizeCron(request.headers.get("authorization"),process.env.CRON_SECRET);
  if(!auth.ok) return NextResponse.json({ok:false},{status:auth.status,headers:{"Cache-Control":"no-store"}});
  try{
    const result=await processEmailOutbox(3);
    if(result.reason==="smtp_not_configured") return NextResponse.json({ok:false,reason:"smtp_not_configured"},{status:503,headers:{"Cache-Control":"no-store"}});
    if(!result.ok) return NextResponse.json({ok:false,reason:"outbox_unavailable"},{status:500,headers:{"Cache-Control":"no-store"}});
    return NextResponse.json(result,{status:result.failed>0?207:200,headers:{"Cache-Control":"no-store"}});
  }catch{
    console.error("[altask] email delivery batch failed");
    return NextResponse.json({ok:false},{status:500,headers:{"Cache-Control":"no-store"}});
  }
}
export const GET=handle;
export const POST=handle;
