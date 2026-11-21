import { NOT_LINKED, STATUS_INFO, type AccountStatus, type Tone } from "@/lib/networks/core/status";

const TONE: Record<Tone, string> = {
  neutral: "bg-slate-100 text-slate-800 ring-slate-300",
  amber: "bg-amber-50 text-amber-900 ring-amber-300",
  blue: "bg-blue-50 text-blue-900 ring-blue-300",
  green: "bg-green-50 text-green-900 ring-green-300",
  red: "bg-red-50 text-red-900 ring-red-300",
};

/** Text label always shown (colour is never the only signal). */
export function StatusBadge({ status }: { status: AccountStatus | null }) {
  const info = status ? STATUS_INFO[status] : NOT_LINKED;
  return <span data-status={status ?? "not_linked"} className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${TONE[info.tone]}`}>{info.label}</span>;
}
