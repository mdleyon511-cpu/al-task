import "server-only";
import { createServiceClient } from "@/lib/supabase/service";
import type { SupportStorage } from "@/lib/support/core/flows";
import { BUCKET, MAX_FILES, type AttachmentInput } from "@/lib/support/core/attachments";
import { MAX_UPLOAD_BYTES } from "@/lib/phase06/server";

/** Uploads happen only here (service role); browsers have no Storage INSERT policy. */
export function supportStorage(): SupportStorage {
  return {
    async upload(path, bytes, mime) {
      const { error } = await createServiceClient().storage.from(BUCKET).upload(path, bytes, { contentType: mime, upsert: false, cacheControl: "private, max-age=0" });
      return !error;
    },
    async remove(paths) { await createServiceClient().storage.from(BUCKET).remove(paths); },
  };
}

/** Reads at most MAX_FILES files; an over-size file is passed on as an over-size buffer so the validator reports it. */
export async function readFiles(fd: FormData, key: string): Promise<AttachmentInput[]> {
  const out: AttachmentInput[] = [];
  for (const f of fd.getAll(key)) {
    if (!(f instanceof File) || f.size === 0) continue;
    if (out.length >= MAX_FILES + 1) break;
    out.push({ name: f.name, bytes: f.size > MAX_UPLOAD_BYTES ? new Uint8Array(MAX_UPLOAD_BYTES + 1) : new Uint8Array(await f.arrayBuffer()) });
  }
  return out;
}
