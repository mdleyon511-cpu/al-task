import "server-only";

import { createServiceClient } from "@/lib/supabase/service";

const TEMPORARY_PATH = /^tmp\/[A-Za-z0-9_-]{1,80}\/[A-Za-z0-9_.-]{1,180}$/;

/**
 * Register an object already uploaded to the private temporary-files bucket.
 * Only tmp/<owner>/<filename> keys are accepted by the database cleanup queue.
 */
export async function registerTemporaryFileForCleanup(
  objectPath: string,
  deleteAfter = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
): Promise<string> {
  if (!TEMPORARY_PATH.test(objectPath) || objectPath.includes("..")) {
    throw new Error("Invalid temporary file path.");
  }

  const service = createServiceClient();
  const { data, error } = await service.rpc("service_schedule_temporary_file_cleanup", {
    p_object_path: objectPath,
    p_delete_after: deleteAfter,
  });

  if (error || typeof data !== "string") {
    throw new Error("Temporary file cleanup registration failed.");
  }

  return data;
}
