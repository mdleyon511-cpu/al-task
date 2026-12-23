"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/admin/server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type AdminRpc = {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{
    data: unknown;
    error: { message?: string; code?: string } | null;
  }>;
};

function readReason(formData: FormData): string | null {
  const value = formData.get("reason");
  if (typeof value !== "string") return null;
  const reason = value.trim();
  return reason.length >= 8 && reason.length <= 500 && !/[\u0000-\u001f\u007f]/.test(reason)
    ? reason
    : null;
}

export async function retryBackgroundJob(formData: FormData): Promise<void> {
  const { supabase, permissions } = await requireAdmin("background-jobs", "/admin/background-jobs");
  if (!permissions.has("background_jobs.retry")) redirect("/admin/background-jobs?retry=denied");

  const runId = formData.get("runId");
  const reason = readReason(formData);
  if (typeof runId !== "string" || !UUID.test(runId) || !reason) {
    redirect("/admin/background-jobs?retry=invalid");
  }

  const db = supabase as unknown as AdminRpc;
  const { error } = await db.rpc("admin_retry_background_job", {
    p_run_id: runId,
    p_change_reason: reason,
  });
  if (error) redirect("/admin/background-jobs?retry=failed");

  revalidatePath("/admin/background-jobs");
  redirect("/admin/background-jobs?retry=queued");
}

export async function retryTemporaryFileCleanup(formData: FormData): Promise<void> {
  const { supabase, permissions } = await requireAdmin("background-jobs", "/admin/background-jobs");
  if (!permissions.has("background_jobs.retry")) redirect("/admin/background-jobs?retry=denied");

  const cleanupId = formData.get("cleanupId");
  const reason = readReason(formData);
  if (typeof cleanupId !== "string" || !UUID.test(cleanupId) || !reason) {
    redirect("/admin/background-jobs?retry=invalid");
  }

  const db = supabase as unknown as AdminRpc;
  const { error } = await db.rpc("admin_retry_temporary_file_cleanup", {
    p_cleanup_id: cleanupId,
    p_change_reason: reason,
  });
  if (error) redirect("/admin/background-jobs?retry=failed");

  revalidatePath("/admin/background-jobs");
  redirect("/admin/background-jobs?retry=queued");
}
