// Profile avatar validation and owner-path checks. Pure module, shared with tests.
import { validateImage, type ImageInfo } from "../verification/core/image.ts";

export const MAX_PROFILE_AVATAR_BYTES = 2 * 1024 * 1024;
export const MAX_PROFILE_AVATAR_SIDE = 2048;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type AvatarError =
  | "empty"
  | "too_large"
  | "unsupported_type"
  | "corrupt"
  | "too_small"
  | "too_large_dimensions";

export type AvatarValidation =
  | { ok: true; image: ImageInfo }
  | { ok: false; error: AvatarError };

export const AVATAR_ERROR_TEXT: Record<AvatarError, string> = {
  empty: "Choose a profile picture first.",
  too_large: "The picture must be 2 MB or smaller.",
  unsupported_type: "Use a PNG or JPEG image. Other file types are not accepted.",
  corrupt: "This image could not be read. Please choose another one.",
  too_small: "The image must be at least 200 × 200 pixels.",
  too_large_dimensions: "The image dimensions must not exceed 2048 × 2048 pixels.",
};

/**
 * Validates the actual binary signature, strips PNG/JPEG metadata using the
 * established screenshot sanitizer, and applies tighter avatar limits.
 * WebP is deliberately excluded until its metadata chunks can be stripped too.
 */
export function validateProfileAvatar(bytes: Uint8Array): AvatarValidation {
  if (bytes.length === 0) return { ok: false, error: "empty" };
  if (bytes.length > MAX_PROFILE_AVATAR_BYTES) return { ok: false, error: "too_large" };

  const checked = validateImage(bytes);
  if (!checked.ok) {
    if (checked.error === "too_large") return { ok: false, error: "too_large" };
    if (checked.error === "too_small") return { ok: false, error: "too_small" };
    if (checked.error === "too_big_dimensions") return { ok: false, error: "too_large_dimensions" };
    if (checked.error === "unsupported_type" || checked.error === "animated") return { ok: false, error: "unsupported_type" };
    return { ok: false, error: "corrupt" };
  }

  if (checked.image.mime !== "image/png" && checked.image.mime !== "image/jpeg") {
    return { ok: false, error: "unsupported_type" };
  }
  if (checked.image.width > MAX_PROFILE_AVATAR_SIDE || checked.image.height > MAX_PROFILE_AVATAR_SIDE) {
    return { ok: false, error: "too_large_dimensions" };
  }

  return { ok: true, image: checked.image };
}

/** True only for a random PNG/JPEG object stored in the caller's own folder. */
export function isOwnProfileAvatarPath(path: unknown, userId: unknown): path is string {
  if (typeof path !== "string" || typeof userId !== "string" || !UUID.test(userId)) return false;
  const parts = path.split("/");
  if (parts.length !== 2 || parts[0].toLowerCase() !== userId.toLowerCase()) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](png|jpg)$/i.test(parts[1]);
}
