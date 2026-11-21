"use client";

import { useActionState, useEffect, useId } from "react";
import { useFormStatus } from "react-dom";
import { unlinkAccountAction } from "@/lib/networks/actions";
import { getNetwork } from "@/lib/networks/core/catalog";
import { IDLE, type ActionState } from "@/lib/networks/core/flows";
import { accountIdentifier, type AccountRow } from "@/lib/networks/core/model";
import { Modal } from "./Modal";
import { NetworkLogo } from "./NetworkLogo";

function Confirm() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} aria-disabled={pending} className="rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-700 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60">
      {pending ? "Unlinking…" : "Unlink account"}
    </button>
  );
}

export function UnlinkDialog({ slug, account, onClose, onDone }: { slug: string; account: AccountRow; onClose: () => void; onDone: (message: string) => void }) {
  const net = getNetwork(slug);
  const uid = useId();
  const [state, formAction] = useActionState<ActionState, FormData>(unlinkAccountAction, IDLE);
  useEffect(() => { if (state.status === "success") onDone(state.message); }, [state, onDone]);
  if (!net) return null;
  const titleId = `${uid}-title`;
  return (
    <Modal titleId={titleId} onClose={onClose} fallbackFocusId="accounts-search">
      <div className="flex items-center gap-3">
        <NetworkLogo src={net.logo} name={net.name} />
        <h2 id={titleId} className="text-lg font-bold text-slate-900">Unlink {net.name} account?</h2>
      </div>
      <div className="mt-3 space-y-2 text-sm text-slate-800">
        <p>You are about to unlink <strong className="break-all">{accountIdentifier(account)}</strong>.</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>Your {net.name} slot becomes available, so you can add another {net.name} account afterwards.</li>
          <li>The record stays in your history; it is not deleted.</li>
          {account.status === "verified" ? <li>This account is verified. If you add it again later it has to be verified again.</li> : <li>Its verification stops.</li>}
        </ul>
      </div>
      <form action={formAction} className="mt-4 space-y-3">
        <input type="hidden" name="accountId" value={account.id} />
        <input type="hidden" name="confirm" value="yes" />
        {state.status === "error" ? <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">{state.message}</p> : null}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" data-autofocus onClick={onClose} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">Cancel</button>
          <Confirm />
        </div>
      </form>
    </Modal>
  );
}
