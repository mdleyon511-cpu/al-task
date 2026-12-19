"use client";

import { useActionState } from "react";
import { IDLE, type ActionState } from "@/lib/common/core/flow";
import { uploadProfileAvatarAction, removeProfileAvatarAction } from "@/app/(protected)/profile/avatar-actions";
import { Alert, SubmitButton } from "@/components/auth/ui";

type S = ActionState<undefined>;

export function ProfileAvatarForm({ hasAvatar }: { hasAvatar: boolean }) {
  const [uploadState, uploadAction] = useActionState<S, FormData>(uploadProfileAvatarAction, IDLE);
  const [removeState, removeAction, removePending] = useActionState<S, FormData>(removeProfileAvatarAction, IDLE);

  return (
    <section aria-labelledby="profile-picture-title" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="mb-4">
        <h2 id="profile-picture-title" className="text-base font-semibold text-slate-900">Profile picture</h2>
        <p className="mt-1 text-sm text-slate-600">Choose a clear PNG or JPEG image. Maximum file size: 2 MB.</p>
      </div>

      {uploadState.status === "success" ? <div className="mb-3"><Alert kind="success">{uploadState.message}</Alert></div> : null}
      {uploadState.status === "error" ? <div className="mb-3"><Alert kind="error">{uploadState.message}</Alert></div> : null}
      <form action={uploadAction} className="space-y-3">
        <div>
          <label htmlFor="profile-avatar-file" className="mb-1 block text-sm font-medium text-slate-800">Choose image</label>
          <input
            id="profile-avatar-file"
            name="avatar"
            type="file"
            accept="image/png,image/jpeg,.png,.jpg,.jpeg"
            required
            className="block w-full rounded-lg border border-slate-300 bg-white p-2 text-sm text-slate-800 file:mr-3 file:rounded-md file:border-0 file:bg-indigo-50 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-indigo-800 hover:file:bg-indigo-100"
          />
          <p className="mt-1 text-xs text-slate-500">PNG/JPEG only. Image metadata is removed before storage.</p>
        </div>
        <div className="sm:w-52"><SubmitButton pendingLabel="Uploading…">Upload picture</SubmitButton></div>
      </form>

      {hasAvatar ? (
        <div className="mt-4 border-t border-slate-100 pt-4">
          {removeState.status === "success" ? <div className="mb-3"><Alert kind="success">{removeState.message}</Alert></div> : null}
          {removeState.status === "error" ? <div className="mb-3"><Alert kind="error">{removeState.message}</Alert></div> : null}
          <form action={removeAction}>
            <button
              type="submit"
              disabled={removePending}
              aria-disabled={removePending}
              className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition-colors hover:border-red-300 hover:bg-red-50 hover:text-red-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {removePending ? "Removing…" : "Remove current picture"}
            </button>
          </form>
        </div>
      ) : null}
    </section>
  );
}
