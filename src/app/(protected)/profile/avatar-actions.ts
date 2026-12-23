"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { fail, gate, ok, type ActionState } from "@/lib/common/core/flow";
import { sessionDeps } from "@/lib/phase06/server";
import { createServiceClient } from "@/lib/supabase/service";
import { isOwnProfileAvatarPath, validateProfileAvatar, AVATAR_ERROR_TEXT, MAX_PROFILE_AVATAR_BYTES } from "@/lib/profile/avatar-core";
import { PROFILE_AVATAR_BUCKET } from "@/lib/profile/avatar-server";

type S = ActionState<undefined>;
const GENERIC = "We couldn't update your profile picture. Please try again.";

function refreshProfileSurfaces() {
  revalidatePath("/profile");
  revalidatePath("/profile/setup");
  revalidatePath("/account");
}

export async function uploadProfileAvatarAction(_previous: S, formData: FormData): Promise<S> {
  let uploadedPath: string | null = null;
  try {
    const { supabase, base } = await sessionDeps();
    const blocked = await gate(base, "profile-avatar-upload", { max: 6, windowMs: 60_000 });
    if (blocked) return blocked;
    const user = base.user;
    if (!user) return fail("Your session has expired. Please sign in again.");

    const candidate = formData.get("avatar");
    if (typeof File === "undefined" || !(candidate instanceof File)) {
      return fail("Choose a PNG or JPEG image to upload.");
    }
    if (candidate.size > MAX_PROFILE_AVATAR_BYTES) {
      return fail(AVATAR_ERROR_TEXT.too_large);
    }

    const checked = validateProfileAvatar(new Uint8Array(await candidate.arrayBuffer()));
    if (!checked.ok) return fail(AVATAR_ERROR_TEXT[checked.error]);

    const { data: current, error: currentError } = await supabase
      .from("profiles")
      .select("avatar_url")
      .eq("id", user.id)
      .maybeSingle();
    if (currentError || !current) return fail("Your profile could not be loaded. Reload and try again.");

    const oldPath: unknown = current.avatar_url;
    const newPath = `${user.id}/${randomUUID()}.${checked.image.ext}`;
    const storage = createServiceClient().storage.from(PROFILE_AVATAR_BUCKET);
    const { error: uploadError } = await storage.upload(newPath, checked.image.bytes, {
      contentType: checked.image.mime,
      cacheControl: "3600",
      upsert: false,
    });
    if (uploadError) return fail(GENERIC);
    uploadedPath = newPath;

    const updateResult = typeof oldPath === "string"
      ? await supabase.from("profiles").update({ avatar_url: newPath }).eq("id", user.id).eq("avatar_url", oldPath).select("id").maybeSingle()
      : await supabase.from("profiles").update({ avatar_url: newPath }).eq("id", user.id).is("avatar_url", null).select("id").maybeSingle();
    const { data: updated, error: updateError } = updateResult;

    if (updateError || !updated) {
      await storage.remove([newPath]);
      uploadedPath = null;
      return fail("Your profile picture couldn't be saved. Please try again.");
    }

    uploadedPath = null;
    if (isOwnProfileAvatarPath(oldPath, user.id)) {
      // The profile now points at the new object; a failed cleanup only leaves
      // an inaccessible orphan and does not invalidate the successful update.
      try { await storage.remove([oldPath]); } catch { /* best effort cleanup */ }
    }

    refreshProfileSurfaces();
    return ok("Your profile picture has been updated.");
  } catch {
    if (uploadedPath) {
      try { await createServiceClient().storage.from(PROFILE_AVATAR_BUCKET).remove([uploadedPath]); } catch { /* best effort cleanup */ }
    }
    return fail(GENERIC);
  }
}

export async function removeProfileAvatarAction(_previous: S, _formData: FormData): Promise<S> {
  try {
    const { supabase, base } = await sessionDeps();
    const blocked = await gate(base, "profile-avatar-remove", { max: 6, windowMs: 60_000 });
    if (blocked) return blocked;
    const user = base.user;
    if (!user) return fail("Your session has expired. Please sign in again.");

    const { data: current, error: currentError } = await supabase
      .from("profiles")
      .select("avatar_url")
      .eq("id", user.id)
      .maybeSingle();
    if (currentError || !current) return fail("Your profile could not be loaded. Reload and try again.");

    const oldPath: unknown = current.avatar_url;
    if (typeof oldPath !== "string") return ok("There is no profile picture to remove.");
    const { data: updated, error: updateError } = await supabase
      .from("profiles")
      .update({ avatar_url: null })
      .eq("id", user.id)
      .eq("avatar_url", oldPath)
      .select("id")
      .maybeSingle();
    if (updateError || !updated) return fail("Your profile picture changed. Reload the page and try again.");

    if (isOwnProfileAvatarPath(oldPath, user.id)) {
      try { await createServiceClient().storage.from(PROFILE_AVATAR_BUCKET).remove([oldPath]); } catch { /* profile is already detached */ }
    }

    refreshProfileSurfaces();
    return ok("Your profile picture has been removed.");
  } catch {
    return fail(GENERIC);
  }
}
