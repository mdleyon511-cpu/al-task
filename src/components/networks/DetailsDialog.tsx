"use client";

import { useId } from "react";
import { formatWhen } from "@/lib/dashboard/core/format";
import { getNetwork } from "@/lib/networks/core/catalog";
import { accountIdentifier, type EntryDto } from "@/lib/networks/core/model";
import { STATUS_INFO } from "@/lib/networks/core/status";
import { Modal } from "./Modal";
import { NetworkLogo } from "./NetworkLogo";
import { StatusBadge } from "./StatusBadge";

const ACTION_LABEL: Record<string, string> = { submitted: "Account submitted", verified: "Account verified", rejected: "Account rejected", unlinked: "Account unlinked" };
export const eventLabel = (action: string, newStatusLabel: string) => ACTION_LABEL[action] ?? `Status changed to ${newStatusLabel}`;
const safeHttp = (u: string | null) => (u && /^https?:\/\//i.test(u) ? u : null);

/** Only what the worker may see: own account fields, status, dates, requirements and the safe history (no admin notes, no actor). */
export function DetailsDialog({ entry, onClose, onUnlink }: { entry: EntryDto; onClose: () => void; onUnlink?: () => void }) {
  const uid = useId();
  const net = getNetwork(entry.slug);
  const a = entry.live;
  if (!net || !a) return null;
  const titleId = `${uid}-title`;
  const link = safeHttp(a.url);
  return (
    <Modal titleId={titleId} onClose={onClose} fallbackFocusId="accounts-search">
      <div className="flex items-center gap-3">
        <NetworkLogo src={net.logo} name={net.name} />
        <h2 id={titleId} className="text-lg font-bold text-slate-900">{net.name} account</h2>
      </div>
      <dl className="mt-4 grid grid-cols-[8rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
        <dt className="text-slate-600">Account</dt><dd className="break-all font-medium text-slate-900">{accountIdentifier(a)}</dd>
        <dt className="text-slate-600">Profile link</dt>
        <dd className="break-all">{link ? <a href={link} target="_blank" rel="noopener noreferrer nofollow" className="font-medium text-indigo-700 underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">{link}</a> : <span className="text-slate-700">Not provided</span>}</dd>
        <dt className="text-slate-600">Status</dt><dd><StatusBadge status={a.status} /></dd>
        <dt className="text-slate-600">Submitted</dt><dd className="text-slate-900">{formatWhen(a.createdAt)}</dd>
        <dt className="text-slate-600">Last updated</dt><dd className="text-slate-900">{formatWhen(a.updatedAt)}</dd>
        {a.verifiedAt ? <><dt className="text-slate-600">Verified</dt><dd className="text-slate-900">{formatWhen(a.verifiedAt)}</dd></> : null}
      </dl>
      <p className="mt-3 rounded-lg bg-slate-50 p-3 text-sm text-slate-800" role="note">{STATUS_INFO[a.status].message}</p>
      {a.status === "pending" || a.status === "manual_review" ? (
        <p className="mt-3"><a href={`/worker/accounts/verify/${a.id}`} className="inline-block rounded-lg bg-indigo-600 px-3 py-2 text-sm font-semibold text-white hover:bg-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">Verify this account</a></p>
      ) : null}
      {entry.minPublicPosts !== null ? (
        <p className="mt-3 text-sm text-slate-700"><strong>Verification requirements:</strong> a profile photo, a public profile{entry.minPublicPosts > 0 ? `, at least ${entry.minPublicPosts} public posts` : ""}, and a username that matches the one you submitted.</p>
      ) : null}
      {entry.history.length ? (
        <div className="mt-3">
          <h3 className="text-sm font-semibold text-slate-800">History</h3>
          <ol className="mt-1 space-y-1 text-sm text-slate-700">
            {entry.history.map((h) => <li key={h.id}>{formatWhen(h.createdAt)} — {eventLabel(h.action, STATUS_INFO[h.newStatus].label)}</li>)}
          </ol>
        </div>
      ) : null}
      <p className="mt-3 text-xs text-slate-600">One account per network: to add a different {net.name} account, unlink this one first.</p>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        {onUnlink ? <button type="button" onClick={onUnlink} className="rounded-lg border border-red-300 px-4 py-2 text-sm font-medium text-red-800 hover:bg-red-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-700">Unlink account</button> : null}
        <button type="button" data-autofocus onClick={onClose} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2">Close</button>
      </div>
    </Modal>
  );
}
