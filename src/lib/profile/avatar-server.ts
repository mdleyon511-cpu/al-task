import "server-only";

import { createServiceClient } from "@/lib/supabase/service";
import { isOwnProfileAvatarPath } from "./avatar-core";

export const PROFILE_AVATAR_BUCKET = "profile-avatars";
export const PROFILE_AVATAR_SIGNED_URL_SECONDS = 300;

/** Sign only a validated path belonging to the authenticated profile owner. */
export async function signedProfileAvatarUrl(userId: string, objectPath: unknown): Promise<string | null> {
  if (!isOwnProfileAvatarPath(objectPath, userId)) return null;
  try {
    const { data, error } = await createServiceClient()
      .storage.from(PROFILE_AVATAR_BUCKET)
      .createSignedUrl(objectPath, PROFILE_AVATAR_SIGNED_URL_SECONDS);
    return error ? null : data?.signedUrl ?? null;
  } catch {
    // Missing Storage configuration must never break the rest of the account page.
    return null;
  }
}
