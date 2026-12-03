// Support attachments: validation of the real file content and the server-generated private object path. Pure module.
// Reuses the project image validator (PNG / JPEG / WebP by magic bytes, <= 5 MB, metadata removed, SHA-256). Everything else
// (HTML, SVG, scripts, executables, archives, PDF, arbitrary binary) is refused because the content is not one of those images.
import { validateImage, IMAGE_ERROR_TEXT, type ImageInfo } from "../../verification/core/image.ts";

export const MAX_FILES = 3;
export const BUCKET = "support-attachments" as const;
export type Prepared = { id: string; name: string; info: ImageInfo; path: string };
export type AttachmentInput = { name: string; bytes: Uint8Array };

/** Stored display name: no path parts, no markup, at most 100 characters. */
export function safeName(name: unknown, ext: string): string {
  const base = typeof name === "string" ? name.split(/[\\/]/).pop() ?? "" : "";
  const s = base.replace(/[^A-Za-z0-9._ -]/g, "_").replace(/\.{2,}/g, ".").trim().slice(0, 100);
  return s && s !== "." ? s : `attachment.${ext}`;
}
/** `<owner id>/<ticket id>/<attachment id>.<ext>`: the same derivation the database performs (it never trusts a caller path). */
export const objectPath = (ownerId: string, ticketId: string, attachmentId: string, ext: string) => `${ownerId}/${ticketId}/${attachmentId}.${ext}`;

export function prepareAttachments(files: readonly AttachmentInput[], ownerId: string, ticketId: string, newId: () => string):
  { ok: true; items: Prepared[] } | { ok: false; error: string } {
  if (files.length > MAX_FILES) return { ok: false, error: `You can attach at most ${MAX_FILES} files to one message.` };
  const items: Prepared[] = []; const seen = new Set<string>();
  for (const f of files) {
    const v = validateImage(f.bytes);
    if (!v.ok) return { ok: false, error: `${safeName(f.name, "png")}: ${IMAGE_ERROR_TEXT[v.error]}` };
    if (seen.has(v.image.sha256)) return { ok: false, error: "The same file was attached twice." };
    seen.add(v.image.sha256);
    const id = newId();
    items.push({ id, name: safeName(f.name, v.image.ext), info: v.image, path: objectPath(ownerId, ticketId, id, v.image.ext) });
  }
  return { ok: true, items };
}
/** The metadata array sent to the database (never contains a path). */
export const toRpcAttachments = (items: readonly Prepared[]) => items.map((p) => ({ id: p.id, name: p.name, mime: p.info.mime, size: p.info.size, sha256: p.info.sha256 }));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Download route inputs: both must be UUIDs before anything else happens. */
export const parseDownload = (ticket: string | null, attachment: string | null) => (ticket && attachment && UUID.test(ticket) && UUID.test(attachment) ? { ticket: ticket.toLowerCase(), attachment: attachment.toLowerCase() } : null);
/** Only these paths may ever be signed: bucket fixed, path shaped as owner/ticket/attachment.ext. */
export const isSupportPath = (bucket: unknown, path: unknown) => bucket === BUCKET && typeof path === "string" && /^[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(png|jpg|webp)$/i.test(path);
