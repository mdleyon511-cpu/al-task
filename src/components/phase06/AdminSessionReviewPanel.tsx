import Link from "next/link";
import type { AdminSessionReviewPage, AdminSessionReviewItem } from "@/lib/admin/core/session-review";
import { summarizeAdminUserAgent } from "@/lib/admin/core/session-review";

const formatDate = (value: string | null): string => value
  ? `${new Date(value).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} UTC`
  : "—";

function sessionState(item: AdminSessionReviewItem): string {
  if (item.is_current_session) return "Current session";
  if (item.session_limit_state === "past_limit") return "Past configured limit";
  if (item.session_limit_state === "no_limit") return "No time limit";
  return "Within configured limit";
}

export function AdminSessionReviewPanel({ page, data, error }: {
  page: number;
  data: AdminSessionReviewPage | null;
  error: boolean;
}) {
  const pageSize = data?.limit ?? 25;
  const total = data?.totalCount ?? 0;
  const hasPrevious = page > 1;
  const hasNext = !!data && page * pageSize < total;
  return (
    <section id="admin-session-review" aria-labelledby="admin-session-review-title" className="mt-6 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="admin-session-review-title" className="text-lg font-bold">Admin Session Review</h2>
          <p className="mt-1 max-w-3xl text-sm text-slate-700">
            Read-only session metadata for Admin accounts. Access and refresh tokens are never returned. Network addresses are masked to a /24 IPv4 or /64 IPv6 prefix.
          </p>
        </div>
        {data ? <p className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">{total} session{total === 1 ? "" : "s"}</p> : null}
      </div>
      <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-950">
        A session past its configured time limit may remain in Auth until the next refresh check. This page does not revoke or terminate sessions.
      </p>
      {error ? (
        <p role="alert" className="mt-4 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">
          Session review could not be loaded. Your session may lack the required Super Admin permission.
        </p>
      ) : !data || data.items.length === 0 ? (
        <p className="mt-4 rounded-lg border border-dashed border-slate-300 p-5 text-sm text-slate-600">No retained Admin sessions were found.</p>
      ) : (
        <div className="mt-4 space-y-3">
          {data.items.map((item, index) => (
            <article key={`${item.username ?? "admin"}-${item.created_at ?? "unknown"}-${index}`} className="rounded-xl border border-slate-200 p-3 sm:p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-semibold text-slate-900">{item.username ? `@${item.username}` : "Unnamed Admin"}</p>
                  <p className="mt-0.5 text-xs text-slate-600">{item.role_codes.length ? item.role_codes.join(", ") : "Admin role"}</p>
                </div>
                <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${item.is_current_session ? "bg-indigo-50 text-indigo-800" : "bg-slate-100 text-slate-700"}`}>
                  {sessionState(item)}
                </span>
              </div>
              <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-3 text-sm sm:grid-cols-2 xl:grid-cols-3">
                <div><dt className="text-xs text-slate-500">Signed in</dt><dd className="mt-0.5 text-slate-900">{formatDate(item.created_at)}</dd></div>
                <div><dt className="text-xs text-slate-500">Last refreshed</dt><dd className="mt-0.5 text-slate-900">{formatDate(item.last_refreshed_at)}</dd></div>
                <div><dt className="text-xs text-slate-500">Configured time limit</dt><dd className="mt-0.5 text-slate-900">{formatDate(item.not_after)}</dd></div>
                <div><dt className="text-xs text-slate-500">Authentication assurance</dt><dd className="mt-0.5 text-slate-900">{item.aal ?? "Not recorded"}</dd></div>
                <div><dt className="text-xs text-slate-500">Masked network prefix</dt><dd className="mt-0.5 font-mono text-xs text-slate-900">{item.ip_prefix ?? "Not recorded"}</dd></div>
                <div><dt className="text-xs text-slate-500">Browser / device</dt><dd className="mt-0.5 text-slate-900">{summarizeAdminUserAgent(item.user_agent)}</dd></div>
              </dl>
            </article>
          ))}
        </div>
      )}
      {data && (hasPrevious || hasNext) ? (
        <nav aria-label="Admin session review pages" className="mt-4 flex items-center gap-4 text-sm">
          {hasPrevious ? <Link className="font-medium text-indigo-700 underline" href={`/admin/admin-security?sessions_page=${page - 1}#admin-session-review`}>Previous</Link> : null}
          <span className="text-slate-600">Page {page}</span>
          {hasNext ? <Link className="font-medium text-indigo-700 underline" href={`/admin/admin-security?sessions_page=${page + 1}#admin-session-review`}>Next</Link> : null}
        </nav>
      ) : null}
    </section>
  );
}
