import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminShell } from "@/components/phase06/AdminView";
import { Empty, cardCls } from "@/components/phase06/ui";
import { requireAdmin } from "@/lib/admin/server";
import { requireVerifiedUser } from "@/lib/auth/session";
import { isSupportedTimeZone } from "@/lib/settings/core";
import { isUuid } from "@/lib/common/core/flow";
import { ANNOUNCEMENT_STATUSES, CATEGORIES, FILTERS, LIMITS, STATUS_LABEL, canArchive, canEdit, canExpire, canPublish, canRetry, canSchedule, canUnschedule, isAnnouncementStatus, parseListQuery, statusLabel, type AnnouncementStatus } from "@/lib/notifications/core/model";
import { dt, type Loose } from "@/lib/phase06/pages";
import { AnnouncementControl, AnnouncementForm, GroupForm, GroupMemberForm, MarkAllReadForm, NotificationItem, PreferencesForm, type Row } from "./NotificationForms";

type Sp = Record<string, string | string[] | undefined>;
const obj = (v: unknown): Row => (v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {});
const arr = (v: unknown): Row[] => (Array.isArray(v) ? (v as Row[]) : []);
const s = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const link = "text-sm font-semibold text-indigo-700 underline";

export const notificationsMetadata = { title: "Notifications — AL Task" };

// ---------------------------------------------------------------- user inbox (one shared inbox for the whole account)
export async function NotificationsPage({ searchParams }: { searchParams: Promise<Sp> }) {
  const { supabase, user } = await requireVerifiedUser("/account/notifications");
  const db = supabase as unknown as Loose;
  const q = parseListQuery(await searchParams);
  const [list, active, preference] = await Promise.all([
    db.rpc("my_notifications_list", { p_filter: q.filter, p_category: q.category, p_limit: LIMITS.pageSize, p_offset: (q.page - 1) * LIMITS.pageSize }),
    db.rpc("my_active_announcements", { p_limit: 3 }),
    supabase.from("user_preferences").select("time_zone").eq("user_id", user.id).maybeSingle(),
  ]);
  const timeZone = isSupportedTimeZone(preference.data?.time_zone) ? preference.data.time_zone : "UTC";
  const d = list.error ? null : obj(list.data);
  const items = arr(d?.items);
  const href = (over: Partial<{ filter: string; category: string | null; page: number }>) => {
    const f = over.filter ?? q.filter; const c = over.category === undefined ? q.category : over.category; const p = over.page ?? 1;
    const u = new URLSearchParams(); if (f !== "all") u.set("filter", f); if (c) u.set("category", c); if (p > 1) u.set("page", String(p));
    const qs = u.toString(); return `/account/notifications${qs ? `?${qs}` : ""}`;
  };
  return (
    <main className="mx-auto w-full max-w-3xl space-y-5 px-4 py-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-2xl font-bold tracking-tight">Notifications</h1><p className="text-sm text-slate-700">One inbox for your whole AL Task account, in Worker and Advertiser mode.</p></div>
        <div className="flex gap-4"><Link className={link} href="/account/notifications/preferences">Preferences</Link><Link className={link} href="/account">Account</Link></div>
      </header>
      {!active.error && arr(active.data).length ? (
        <section aria-label="Announcements" className="space-y-2">
          {arr(active.data).map((a) => (
            <article key={s(a.id)} className={`rounded-xl border p-4 ${a.is_important === true ? "border-amber-400 bg-amber-50" : "border-sky-200 bg-sky-50"}`}>
              <h2 className="text-sm font-semibold">{a.is_important === true ? "Important: " : ""}{s(a.title)}</h2>
              <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-800">{s(a.body)}</p>
            </article>
          ))}
        </section>
      ) : null}
      <nav aria-label="Filters" className="flex flex-wrap items-center gap-2 text-sm">
        {FILTERS.map((f) => <Link key={f.id} href={href({ filter: f.id })} aria-current={q.filter === f.id ? "page" : undefined} className={`rounded-full border px-3 py-1 font-semibold ${q.filter === f.id ? "border-indigo-600 bg-indigo-600 text-white" : "border-slate-300 bg-white text-slate-800"}`}>{f.label}{f.id === "unread" && d ? ` (${num(d.unread)})` : ""}</Link>)}
        <span className="mx-1 text-slate-400" aria-hidden="true">|</span>
        <Link href={href({ category: null })} aria-current={!q.category ? "page" : undefined} className={`rounded-full border px-3 py-1 font-semibold ${!q.category ? "border-slate-700 bg-slate-700 text-white" : "border-slate-300 bg-white text-slate-800"}`}>Every category</Link>
        {CATEGORIES.map((c) => <Link key={c.id} href={href({ category: c.id })} aria-current={q.category === c.id ? "page" : undefined} className={`rounded-full border px-3 py-1 ${q.category === c.id ? "border-slate-700 bg-slate-700 font-semibold text-white" : "border-slate-300 bg-white text-slate-800"}`}>{c.label}</Link>)}
      </nav>
      {d ? <MarkAllReadForm category={q.category} disabled={num(d.unread) === 0} /> : null}
      {!d ? <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">Notifications could not be loaded. Please reload the page.</p>
        : items.length === 0 ? <Empty>{q.filter === "unread" ? "You have no unread notifications." : "No notifications yet. Updates about your tasks, campaigns, wallet and support tickets will appear here."}</Empty>
        : <ul className="space-y-3" aria-label="Notification history">{items.map((n) => <NotificationItem key={s(n.id)} n={n} timeZone={timeZone} />)}</ul>}
      {d ? <nav aria-label="Pages" className="flex items-center justify-between text-sm">
        {q.page > 1 ? <Link className={link} href={href({ page: q.page - 1 })}>← Newer</Link> : <span />}
        {d.hasNext === true ? <Link className={link} href={href({ page: q.page + 1 })}>Older →</Link> : <span />}
      </nav> : null}
    </main>
  );
}

export async function NotificationPreferencesPage() {
  const { supabase } = await requireVerifiedUser("/account/notifications/preferences");
  const r = await (supabase as unknown as Loose).rpc("my_notification_preferences");
  return (
    <main className="mx-auto w-full max-w-2xl space-y-5 px-4 py-8">
      <p><Link className={link} href="/account/notifications">← Notifications</Link></p>
      <header><h1 className="text-2xl font-bold tracking-tight">Notification preferences</h1><p className="text-sm text-slate-700">Choose which kinds of in-app notifications you want to receive.</p></header>
      {r.error ? <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">Your preferences could not be loaded. Please reload the page.</p> : <PreferencesForm items={arr(r.data)} />}
    </main>
  );
}

// ---------------------------------------------------------------- admin
const ADMIN_BASE = "/admin/announcements";
const STATUS_BADGE: Record<string, string> = { draft: "bg-slate-200 text-slate-900", scheduled: "bg-sky-100 text-sky-900", publishing: "bg-indigo-100 text-indigo-900", published: "bg-emerald-100 text-emerald-900", expired: "bg-amber-100 text-amber-900", archived: "bg-slate-100 text-slate-700" };
const Badge = ({ status }: { status: unknown }) => <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_BADGE[s(status)] ?? STATUS_BADGE.draft}`}>{statusLabel(status)}</span>;
const audienceText = (a: Row) => [a.target_all === true ? "All users" : null, a.target_workers === true ? "Workers" : null, a.target_advertisers === true ? "Advertisers" : null, num(a.group_count) ? `${num(a.group_count)} group(s)` : null].filter(Boolean).join(", ") || "—";

function Counts({ c }: { c: Row }) {
  const cells: Array<[string, unknown]> = [["Recipients", c.total], ["Delivered", c.delivered], ["Skipped (preference)", c.skipped_preference], ["Skipped (expired)", c.skipped_expired], ["Failed", c.failed], ["Pending", c.pending]];
  return <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">{cells.map(([k, v]) => <div key={k} className="rounded-lg bg-slate-50 p-2"><dt className="text-xs text-slate-600">{k}</dt><dd className="text-lg font-bold">{num(v)}</dd></div>)}</dl>;
}

export async function AdminAnnouncementListPage({ searchParams }: { searchParams: Promise<Sp> }) {
  const { supabase, permissions, email } = await requireAdmin("announcements", ADMIN_BASE);
  const sp = await searchParams;
  const one = (k: string) => { const v = sp[k]; return typeof v === "string" ? v : Array.isArray(v) ? v[0] : undefined; };
  const status = isAnnouncementStatus(one("status")) ? (one("status") as AnnouncementStatus) : null;
  const audience = ["all", "workers", "advertisers", "groups"].includes(one("audience") ?? "") ? one("audience")! : null;
  const search = (one("q") ?? "").slice(0, 100);
  const page = Math.min(10_000, Math.max(1, Number.parseInt(one("page") ?? "1", 10) || 1));
  const r = await (supabase as unknown as Loose).rpc("admin_announcement_list", { p_status: status, p_audience: audience, p_search: search || null, p_limit: 20, p_offset: (page - 1) * 20 });
  const d = r.error ? null : obj(r.data);
  const qs = (p: number) => { const u = new URLSearchParams(); if (status) u.set("status", status); if (audience) u.set("audience", audience); if (search) u.set("q", search); if (p > 1) u.set("page", String(p)); const t = u.toString(); return `${ADMIN_BASE}${t ? `?${t}` : ""}`; };
  return (
    <AdminShell permissions={permissions} current="announcements" email={email}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-2xl font-bold tracking-tight">Announcements</h1><p className="mt-1 text-sm text-slate-700">Publishing is accepted immediately; delivery runs in batches. The counts show what was really delivered.</p></div>
        <div className="flex gap-3 text-sm font-semibold">
          {permissions.has("announcements.groups") || permissions.has("announcements.view") ? <Link className={link} href={`${ADMIN_BASE}/groups`}>Groups</Link> : null}
          {permissions.has("announcements.create") ? <Link href={`${ADMIN_BASE}/new`} className="rounded-lg bg-indigo-600 px-4 py-2 text-white hover:bg-indigo-700">New announcement</Link> : null}
        </div>
      </div>
      <form method="get" className="mt-4 flex flex-wrap items-end gap-3" role="search">
        <div><label htmlFor="q" className="block text-xs font-medium text-slate-800">Search title</label><input id="q" name="q" defaultValue={search} maxLength={100} className="mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm" /></div>
        <div><label htmlFor="st" className="block text-xs font-medium text-slate-800">Status</label><select id="st" name="status" defaultValue={status ?? ""} className="mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"><option value="">Any</option>{ANNOUNCEMENT_STATUSES.map((x) => <option key={x} value={x}>{STATUS_LABEL[x]}</option>)}</select></div>
        <div><label htmlFor="au" className="block text-xs font-medium text-slate-800">Audience</label><select id="au" name="audience" defaultValue={audience ?? ""} className="mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"><option value="">Any</option><option value="all">All users</option><option value="workers">Workers</option><option value="advertisers">Advertisers</option><option value="groups">Selected groups</option></select></div>
        <button type="submit" className="rounded-lg bg-slate-700 px-4 py-2 text-sm font-semibold text-white">Filter</button>
      </form>
      <div className="mt-4 space-y-3">
        {!d ? <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">The list could not be loaded.</p>
          : arr(d.items).length === 0 ? <Empty>No announcements match.</Empty>
          : arr(d.items).map((a) => {
            const c = obj(a.counts);
            return (
              <article key={s(a.id)} className={cardCls}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0"><h2 className="truncate text-base font-semibold"><Link className="underline" href={`${ADMIN_BASE}/${s(a.id)}`}>{s(a.title)}</Link></h2>
                    <p className="mt-1 text-xs text-slate-700">{audienceText(a)} · created {dt(a.created_at)}{a.scheduled_for ? ` · scheduled ${dt(a.scheduled_for)}` : ""}{a.published_at ? ` · published ${dt(a.published_at)}` : ""}{a.expires_at ? ` · expires ${dt(a.expires_at)}` : ""}{a.legacy === true ? " · created before Phase 08 (no delivery history)" : ""}</p></div>
                  <Badge status={a.effective_status} />
                </div>
                {num(c.total) > 0 ? <p className="mt-2 text-xs text-slate-800">Delivered {num(c.delivered)} of {num(c.total)} · failed {num(c.failed)} · pending {num(c.pending)}</p> : null}
              </article>
            );
          })}
      </div>
      {d ? <nav aria-label="Pages" className="mt-4 flex items-center justify-between text-sm">{page > 1 ? <Link className={link} href={qs(page - 1)}>← Previous</Link> : <span />}{d.hasNext === true ? <Link className={link} href={qs(page + 1)}>Next →</Link> : <span />}</nav> : null}
    </AdminShell>
  );
}

async function groupOptions(db: Loose) {
  const g = await db.rpc("admin_group_list");
  return g.error ? [] : arr(g.data).filter((x) => x.is_archived !== true).map((x) => ({ id: s(x.id), name: s(x.name) }));
}

export async function AdminAnnouncementNewPage() {
  const { supabase, permissions, email } = await requireAdmin("announcements", `${ADMIN_BASE}/new`);
  if (!permissions.has("announcements.create")) notFound();
  const groups = permissions.has("announcements.view") ? await groupOptions(supabase as unknown as Loose) : [];
  return (
    <AdminShell permissions={permissions} current="announcements" email={email}>
      <p><Link className={link} href={ADMIN_BASE}>← All announcements</Link></p>
      <h1 className="mt-2 mb-4 text-2xl font-bold tracking-tight">New announcement</h1>
      <AnnouncementForm groups={groups} selected={[]} canSchedule={permissions.has("announcements.schedule")} />
    </AdminShell>
  );
}

export async function AdminAnnouncementDetailPage({ id }: { id: string }) {
  const { supabase, permissions, email } = await requireAdmin("announcements", `${ADMIN_BASE}/${id}`);
  const db = supabase as unknown as Loose;
  const r = await db.rpc("admin_announcement_get", { p_id: id });
  if (r.error) notFound();
  const d = obj(r.data); const a = obj(d.announcement); const p = obj(d.permissions); const c = obj(d.counts);
  const status: AnnouncementStatus = isAnnouncementStatus(a.effective_status) ? a.effective_status : "draft";
  const stored: AnnouncementStatus = isAnnouncementStatus(a.status) ? a.status : "draft";
  const groups = await groupOptions(db);
  const selected = arr(d.groups).map((g) => s(g.id));
  const editable = canEdit(stored) && a.legacy !== true && p.edit === true;
  const events = Array.isArray(d.events) ? arr(d.events) : null;
  const failed = Array.isArray(d.failed) ? arr(d.failed) : null;
  return (
    <AdminShell permissions={permissions} current="announcements" email={email}>
      <p><Link className={link} href={ADMIN_BASE}>← All announcements</Link></p>
      <header className={`${cardCls} mt-3`}>
        <p className="flex flex-wrap items-center gap-2"><Badge status={status} />{a.legacy === true ? <span className="text-xs text-slate-700">Created before Phase 08: no delivery history exists for it.</span> : null}</p>
        <h1 className="mt-2 text-xl font-bold tracking-tight">{s(a.title)}</h1>
        <p className="mt-1 text-xs text-slate-700">{audienceText({ ...a, group_count: arr(d.groups).length })}{arr(d.groups).length ? ` (${arr(d.groups).map((g) => s(g.name)).join(", ")})` : ""} · created {dt(a.created_at)}{a.scheduled_for ? ` · scheduled ${dt(a.scheduled_for)}` : ""}{a.published_at ? ` · published ${dt(a.published_at)}` : ""}{a.expires_at ? ` · expires ${dt(a.expires_at)}` : ""}{a.expired_at ? ` · expired ${dt(a.expired_at)}` : ""}</p>
        {!editable ? <p className="mt-3 whitespace-pre-wrap break-words text-sm">{s(a.body)}</p> : null}
      </header>
      {a.legacy !== true ? (
        <section className={`${cardCls} mt-4`} aria-labelledby="delivery"><h2 id="delivery" className="mb-2 text-sm font-semibold">Delivery status</h2>
          <Counts c={c} />
          {stored === "publishing" ? <p className="mt-2 text-xs text-slate-700">{a.snapshot_done === true ? "Delivery is in progress." : "Building the recipient list."} The scheduler continues automatically; you can also run a batch now.</p> : null}
          {failed && failed.length ? <div className="mt-3"><p className="text-xs font-semibold text-red-800">Failed deliveries (latest {failed.length})</p><ul className="mt-1 space-y-1 text-xs">{failed.map((f) => <li key={s(f.user_id)} className="font-mono">{s(f.user_id)} · attempts {num(f.attempts)} · {s(f.error)}</li>)}</ul></div> : null}
          <div className="mt-3 flex flex-wrap gap-4">
            {stored === "publishing" && p.publish === true ? <AnnouncementControl id={id} kind="process" label="Run a delivery batch now" /> : null}
            {canRetry(stored) && p.retry === true && num(c.failed) > 0 ? <AnnouncementControl id={id} kind="retry" label="Retry failed deliveries" /> : null}
          </div>
        </section>
      ) : null}
      {editable ? <div className="mt-4"><AnnouncementForm a={a} groups={groups} selected={selected} canSchedule={p.schedule === true} /></div> : null}
      <section className={`${cardCls} mt-4 space-y-4`} aria-labelledby="actions"><h2 id="actions" className="text-sm font-semibold">Actions</h2>
        <div className="flex flex-wrap gap-6">
          {canPublish(stored) && p.publish === true && a.legacy !== true ? <AnnouncementControl id={id} kind="publish" label="Publish now" tone="primary" confirm="I confirm that this will be delivered to the selected audience." /> : null}
          {canSchedule(stored) && p.schedule === true && a.legacy !== true ? <AnnouncementControl id={id} kind="schedule" label="Schedule" withTime /> : null}
          {canUnschedule(stored) && p.schedule === true ? <AnnouncementControl id={id} kind="unschedule" label="Back to draft" /> : null}
          {canExpire(stored) && p.expire === true ? <AnnouncementControl id={id} kind="expire" label="Expire now" tone="danger" confirm="Recipients will no longer see this announcement. Delivery history is kept." /> : null}
          {canArchive(stored) && p.edit === true ? <AnnouncementControl id={id} kind="archive" label="Archive" /> : null}
        </div>
      </section>
      {events ? (
        <section className={`${cardCls} mt-4`} aria-labelledby="audit"><h2 id="audit" className="text-sm font-semibold">History &amp; audit</h2>
          {events.length === 0 ? <p className="mt-2 text-sm text-slate-700">No events yet.</p> : <ol className="mt-2 space-y-1 text-sm">{events.map((e, i) => <li key={i}><span className="text-xs text-slate-600">{dt(e.created_at)}</span> · {s(e.type).replace(/_/g, " ")}{e.from || e.to ? ` (${s(e.from) || "—"} → ${s(e.to) || "—"})` : ""}</li>)}</ol>}
        </section>
      ) : null}
    </AdminShell>
  );
}

export async function AdminGroupsPage() {
  const { supabase, permissions, email } = await requireAdmin("announcements", `${ADMIN_BASE}/groups`);
  const r = await (supabase as unknown as Loose).rpc("admin_group_list");
  const canManage = permissions.has("announcements.groups");
  return (
    <AdminShell permissions={permissions} current="announcements" email={email}>
      <p><Link className={link} href={ADMIN_BASE}>← All announcements</Link></p>
      <h1 className="mt-2 text-2xl font-bold tracking-tight">User groups</h1>
      <p className="mb-4 mt-1 text-sm text-slate-700">Groups let you target announcements at selected users. Membership is frozen when an announcement is published.</p>
      {canManage ? <div className="mb-5 max-w-md"><GroupForm /></div> : null}
      {r.error ? <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">Groups could not be loaded.</p>
        : arr(r.data).length === 0 ? <Empty>No groups yet.</Empty>
        : <ul className="space-y-2">{arr(r.data).map((g) => <li key={s(g.id)} className={`${cardCls} flex flex-wrap items-center justify-between gap-2`}><div><Link className="font-semibold underline" href={`${ADMIN_BASE}/groups/${s(g.id)}`}>{s(g.name)}</Link>{g.is_archived === true ? <span className="ml-2 text-xs text-slate-600">(archived)</span> : null}<p className="text-xs text-slate-700">{num(g.members)} member(s){g.description ? ` · ${s(g.description)}` : ""}</p></div></li>)}</ul>}
    </AdminShell>
  );
}

export async function AdminGroupDetailPage({ id, searchParams }: { id: string; searchParams: Promise<Sp> }) {
  if (!isUuid(id)) notFound();
  const { supabase, permissions, email } = await requireAdmin("announcements", `${ADMIN_BASE}/groups/${id}`);
  const db = supabase as unknown as Loose;
  const sp = await searchParams;
  const page = Math.min(1000, Math.max(1, Number.parseInt(typeof sp.page === "string" ? sp.page : "1", 10) || 1));
  const [all, mem] = await Promise.all([db.rpc("admin_group_list"), db.rpc("admin_group_members", { p_group_id: id, p_limit: 50, p_offset: (page - 1) * 50 })]);
  const g = arr(all.data).find((x) => s(x.id) === id);
  if (all.error || !g) notFound();
  const canManage = permissions.has("announcements.groups") && g.is_archived !== true;
  const members = mem.error ? [] : arr(mem.data);
  return (
    <AdminShell permissions={permissions} current="announcements" email={email}>
      <p><Link className={link} href={`${ADMIN_BASE}/groups`}>← All groups</Link></p>
      <h1 className="mt-2 text-xl font-bold tracking-tight">{s(g.name)}{g.is_archived === true ? " (archived)" : ""}</h1>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <section className="space-y-2 lg:col-span-2" aria-labelledby="members"><h2 id="members" className="text-sm font-semibold">Members ({num(g.members)})</h2>
          {members.length === 0 ? <Empty>No members on this page.</Empty> : <ul className="space-y-2">{members.map((m) => <li key={s(m.user_id)} className={`${cardCls} flex items-center justify-between gap-2`}><span className="text-sm"><strong>{s(m.username) || "—"}</strong> <span className="font-mono text-xs text-slate-600">{s(m.user_id)}</span></span>{canManage ? <GroupMemberForm groupId={id} kind="remove" userId={s(m.user_id)} label="Remove" tone="danger" /> : null}</li>)}</ul>}
          <nav aria-label="Pages" className="flex justify-between text-sm">{page > 1 ? <Link className={link} href={`?page=${page - 1}`}>← Previous</Link> : <span />}{members.length === 50 ? <Link className={link} href={`?page=${page + 1}`}>Next →</Link> : <span />}</nav>
        </section>
        {canManage ? <aside className="space-y-4" aria-label="Group controls"><GroupForm g={g} /><div className={cardCls}><h2 className="mb-2 text-sm font-semibold">Add members</h2><GroupMemberForm groupId={id} kind="add" label="Add members" tone="primary" /></div><div className={cardCls}><GroupMemberForm groupId={id} kind="archive" label="Archive group" tone="danger" /></div></aside> : null}
      </div>
    </AdminShell>
  );
}
