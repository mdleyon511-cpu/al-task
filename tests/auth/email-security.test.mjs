import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { verifyEmailCodeFlow } from "../../src/lib/auth/core/flows.ts";
import { mockAuth, freshLimiter } from "./helpers.mjs";

const deps=(client,mode,ip="9.8.7.6")=>({client,limiter:freshLimiter(),ip,mode});

test("signup OTP uses email token type and continues to profile setup",async()=>{
 const {client,calls}=mockAuth();
 const r=await verifyEmailCodeFlow(deps(client,"signup"),{email:" New@Example.com ",token:"123456"});
 assert.equal(r.status,"success"); assert.equal(r.redirectTo,"/profile/setup");
 assert.deepEqual(calls[0].args[0],{email:"new@example.com",token:"123456",type:"email"});
 assert.ok(!JSON.stringify(r).includes("123456"));
});

test("recovery OTP uses recovery token type and continues only to password reset",async()=>{
 const {client,calls}=mockAuth();
 const r=await verifyEmailCodeFlow(deps(client,"recovery"),{email:"p@example.com",token:"654321"});
 assert.equal(r.status,"success"); assert.equal(r.redirectTo,"/reset-password");
 assert.equal(calls[0].args[0].type,"recovery"); assert.ok(!JSON.stringify(r).includes("654321"));
});

test("malformed email and non-six-digit codes are rejected before Auth",async()=>{
 for(const input of [{email:"bad",token:"123456"},{email:"p@example.com",token:"12345"},{email:"p@example.com",token:"12a456"},{email:"p@example.com",token:"1234567"},{email:"p@example.com",token:" 123456 "}]) {
  const {client,calls}=mockAuth(); assert.equal((await verifyEmailCodeFlow(deps(client,"signup"),input)).status,"error"); assert.equal(calls.length,0);
 }
});

test("provider details are hidden for invalid or expired codes",async()=>{
 const {client}=mockAuth({verifyOtp:{data:null,error:{code:"otp_expired",message:"private provider detail"}}});
 const r=await verifyEmailCodeFlow(deps(client,"recovery"),{email:"p@example.com",token:"123456"});
 assert.equal(r.status,"error"); assert.match(r.message,/invalid or has expired/i);
 assert.ok(!r.message.includes("private provider detail")); assert.ok(!JSON.stringify(r).includes("123456"));
});

test("per-address throttling blocks the seventh OTP attempt",async()=>{
 const {client,calls}=mockAuth({verifyOtp:{data:null,error:{code:"otp_expired",message:"bad"}}}); const d=deps(client,"signup");
 for(let i=0;i<6;i++) await verifyEmailCodeFlow(d,{email:"p@example.com",token:"123456"});
 const r=await verifyEmailCodeFlow(d,{email:"p@example.com",token:"123456"});
 assert.match(r.message,/Too many attempts/i); assert.equal(calls.length,6);
});

test("confirmation and recovery templates use codes and non-consuming entry pages",()=>{
 const c=readFileSync("supabase/templates/confirmation.html","utf8"),r=readFileSync("supabase/templates/recovery.html","utf8");
 assert.ok(c.includes("{{ .Token }}")&&c.includes("{{ .SiteURL }}/confirm-signup"));
 assert.ok(r.includes("{{ .Token }}")&&r.includes("{{ .SiteURL }}/recover-password"));
 for(const h of [c,r]) {assert.ok(!h.includes("{{ .ConfirmationURL }}"));assert.ok(!h.includes("{{ .TokenHash }}"));}
});

test("security notification templates include Auth account-change fields",()=>{
 const p=readFileSync("supabase/templates/password_changed_notification.html","utf8"),e=readFileSync("supabase/templates/email_changed_notification.html","utf8");
 assert.match(p,/password was changed/i); assert.ok(e.includes("{{ .OldEmail }}")&&e.includes("{{ .Email }}"));
});

test("local Auth config enables confirmation and bounded six-digit OTP",()=>{
 const c=readFileSync("supabase/config.toml","utf8");
 for(const v of ["enable_confirmations = true","otp_length = 6","otp_expiry = 600",'max_frequency = "60s"',"[auth.email.template.confirmation]","[auth.email.template.recovery]","[auth.email.notification.password_changed]","[auth.email.notification.email_changed]"]) assert.ok(c.includes(v),v);
});
