import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminShell } from "@/components/phase06/AdminView";
import { Empty, cardCls } from "@/components/phase06/ui";
import { requireAdmin } from "@/lib/admin/server";
import { requireVerifiedUser } from "@/lib/auth/session";
import { isUuid } from "@/lib/common/core/flow";
import { GUIDE_STATUSES, GUIDE_STATUS_LABEL, LIMITS, RULE_STATES, formatDate, formatDateTime, isGuideStatus, isKind, isSlug, parseHelpQuery, type GuideStatus } from "@/lib/content/core/model";
import type { Loose } from "@/lib/phase06/pages";
import { AcknowledgeForm, CategoryForm, GuideControl, GuideForm, RuleControl, RuleForm, type Row } from "./ContentForms";
import { SafeMarkdown } from "./SafeMarkdown";

type Sp = Record<string, string | string[] | undefined>;
const obj = (v: unknown): Row => (v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {});
const arr = (v: unknown): Row[] => (Array.isArray(v) ? (v as Row[]) : []);
const s = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const link = "text-sm font-semibold text-indigo-700 underline";
const alertCls = "rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900";
const Err = ({ children }: { children: string }) => <p role="alert" className={alertCls}>{children}</p>;
const one = (sp: Sp, k: string) => { const v = sp[k]; return typeof v === "string" ? v : Array.isArray(v) ? v[0] : undefined; };
const pageOf = (sp: Sp) => Math.min(10_000, Math.max(1, Number.parseInt(one(sp, "page") ?? "1", 10) || 1));

export const helpMetadata = { title: "Help Center — AL Task" };
export const rulesMetadata = { title: "AL Task Rules" };

const Pager = ({ page, hasNext, href }: { page: number; hasNext: boolean; href: (p: number) => string }) => (
  <nav aria-label="Pages" className="flex items-center justify-between text-sm">
    {page > 1 ? <Link className={link} href={href(page - 1)}>← Previous</Link> : <span />}
    {hasNext ? <Link className={link} href={href(page + 1)}>Next →</Link> : <span />}
  </nav>
);

// =============================================================== USER: Help Center
export async function HelpHomePage() {
  const { supabase } = await requireVerifiedUser("/account/help");
  const db = supabase as unknown as Loose;
  const [cats, featured, rules] = await Promise.all([db.rpc("help_categories"), db.rpc("help_guides_list", { p_kind: "guide", p_limit: 30, p_offset: 0 }), db.rpc("my_rules_overview")]);
  const categories = cats.error ? null : arr(cats.data).filter((c) => num(c.guide_count) + num(c.faq_count) > 0);
  const guides = featured.error ? [] : arr(obj(featured.data).items);
  const pending = rules.error ? 0 : num(obj(rules.data).pendingCount);
  return (
    <main className="mx-auto w-full max-w-4xl space-y-6 px-4 py-8">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight">Help Center</h1>
        <p className="text-sm text-slate-700">Guides for Workers and Advertisers, answers to common questions, and the AL Task Rules.</p>
      </header>
      <form action="/account/help/guides" method="get" role="search" className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1"><label htmlFor="help-q" className="block text-sm font-medium text-slate-800">Search the Help Center</label>
          <input id="help-q" name="q" type="search" maxLength={LIMITS.searchMax} placeholder="For example: verification code" className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600" /></div>
        <button type="submit" className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2">Search</button>
      </form>
      <nav aria-label="Help shortcuts" className="flex flex-wrap gap-3 text-sm">
        <Link href="/account/help/guides" className="rounded-full border border-slate-300 bg-white px-3 py-1 font-semibold">All guides</Link>
        <Link href="/account/help/faq" className="rounded-full border border-slate-300 bg-white px-3 py-1 font-semibold">FAQ</Link>
        <Link href="/account/rules" className="rounded-full border border-slate-300 bg-white px-3 py-1 font-semibold">AL Task Rules{pending > 0 ? ` (${pending} to acknowledge)` : ""}</Link>
        <Link href="/account" className="rounded-full border border-slate-300 bg-white px-3 py-1 font-semibold">Account</Link>
      </nav>
      {pending > 0 ? <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">There {pending === 1 ? "is 1 rule version" : `are ${pending} rule versions`} waiting for your acknowledgement. <Link className="font-semibold underline" href="/account/rules">Open the rules</Link>.</p> : null}
      <section aria-labelledby="cats" className="space-y-3"><h2 id="cats" className="text-lg font-semibold">Browse by category</h2>
        {!categories ? <Err>The categories could not be loaded. Please reload the page.</Err>
          : categories.length === 0 ? <Empty>No help articles have been published yet. Please check back soon.</Empty>
          : <ul className="grid gap-3 sm:grid-cols-2">{categories.map((c) => (
            <li key={s(c.id)} className={cardCls}>
              <h3 className="text-base font-semibold"><Link className="underline" href={`/account/help/guides?category=${encodeURIComponent(s(c.slug))}`}>{s(c.name)}</Link></h3>
              {c.description ? <p className="mt-1 text-sm text-slate-700">{s(c.description)}</p> : null}
              <p className="mt-2 text-xs text-slate-600">{num(c.guide_count)} guide(s){num(c.faq_count) ? ` · ${num(c.faq_count)} FAQ` : ""}</p>
            </li>))}</ul>}
      </section>
      {guides.length ? (
        <section aria-labelledby="start" className="space-y-3"><h2 id="start" className="text-lg font-semibold">Guides</h2>
          <ul className="divide-y divide-slate-200 rounded-2xl border border-slate-200 bg-white">{guides.map((g) => (
            <li key={s(g.id)} className="p-4"><Link className="font-semibold text-indigo-700 underline" href={`/account/help/guides/${s(g.slug)}`}>{s(g.title)}</Link><p className="mt-1 text-sm text-slate-700">{s(g.summary)}</p><p className="mt-1 text-xs text-slate-600">{s(g.category_name)}</p></li>))}</ul>
        </section>) : null}
    </main>
  );
}

export async function HelpGuidesPage({ searchParams }: { searchParams: Promise<Sp> }) {
  const { supabase } = await requireVerifiedUser("/account/help/guides");
  const db = supabase as unknown as Loose;
  const q = parseHelpQuery(await searchParams);
  const [list, cats] = await Promise.all([
    db.rpc("help_guides_list", { p_q: q.q || null, p_category: q.category, p_kind: q.kind, p_limit: LIMITS.pageSize, p_offset: (q.page - 1) * LIMITS.pageSize }),
    db.rpc("help_categories"),
  ]);
  const d = list.error ? null : obj(list.data);
  const items = arr(d?.items);
  const categories = cats.error ? [] : arr(cats.data);
  const current = categories.find((c) => s(c.slug) === q.category);
  const href = (p: number, over: Partial<{ category: string | null; kind: string | null }> = {}) => {
    const u = new URLSearchParams(); const c = over.category === undefined ? q.category : over.category; const k = over.kind === undefined ? q.kind : over.kind;
    if (q.q) u.set("q", q.q); if (c) u.set("category", c); if (k) u.set("kind", k); if (p > 1) u.set("page", String(p));
    const t = u.toString(); return `/account/help/guides${t ? `?${t}` : ""}`;
  };
  return (
    <main className="mx-auto w-full max-w-4xl space-y-5 px-4 py-8">
      <p><Link className={link} href="/account/help">← Help Center</Link></p>
      <header><h1 className="text-2xl font-bold tracking-tight">{current ? s(current.name) : q.kind === "faq" ? "Frequently asked questions" : "All guides"}</h1>
        {current?.description ? <p className="text-sm text-slate-700">{s(current.description)}</p> : null}</header>
      <form method="get" role="search" className="flex flex-wrap items-end gap-3">
        {q.category ? <input type="hidden" name="category" value={q.category} /> : null}{q.kind ? <input type="hidden" name="kind" value={q.kind} /> : null}
        <div className="min-w-0 flex-1"><label htmlFor="g-q" className="block text-sm font-medium text-slate-800">Search</label>
          <input id="g-q" name="q" type="search" defaultValue={q.q} maxLength={LIMITS.searchMax} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600" /></div>
        <button type="submit" className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700">Search</button>
      </form>
      <nav aria-label="Categories" className="flex flex-wrap gap-2 text-sm">
        <Link href={href(1, { category: null })} aria-current={!q.category ? "page" : undefined} className={`rounded-full border px-3 py-1 font-semibold ${!q.category ? "border-indigo-600 bg-indigo-600 text-white" : "border-slate-300 bg-white text-slate-800"}`}>Every category</Link>
        {categories.map((c) => <Link key={s(c.id)} href={href(1, { category: s(c.slug) })} aria-current={q.category === s(c.slug) ? "page" : undefined} className={`rounded-full border px-3 py-1 ${q.category === s(c.slug) ? "border-indigo-600 bg-indigo-600 font-semibold text-white" : "border-slate-300 bg-white text-slate-800"}`}>{s(c.name)}</Link>)}
      </nav>
      {!d ? <Err>The guides could not be loaded. Please reload the page.</Err>
        : items.length === 0 ? <Empty>{q.q ? `No guides match “${q.q}”. Try different words or another category.` : "There are no guides here yet."}</Empty>
        : <ul className="space-y-3" aria-label="Guides">{items.map((g) => (
          <li key={s(g.id)} className={cardCls}>
            <h2 className="text-base font-semibold"><Link className="text-indigo-700 underline" href={g.kind === "faq" ? `/account/help/faq#${s(g.slug)}` : `/account/help/guides/${s(g.slug)}`}>{s(g.title)}</Link></h2>
            {g.summary ? <p className="mt-1 text-sm text-slate-800">{s(g.summary)}</p> : null}
            <p className="mt-2 text-xs text-slate-600">{s(g.category_name)}{g.kind === "faq" ? " · FAQ" : ""} · Updated {formatDate(g.updated_at ?? g.published_at)}</p>
          </li>))}</ul>}
      {d ? <Pager page={q.page} hasNext={d.hasNext === true} href={href} /> : null}
    </main>
  );
}

export async function HelpGuideDetailPage({ slug }: { slug: string }) {
  if (!isSlug(slug)) notFound();
  const { supabase } = await requireVerifiedUser(`/account/help/guides/${slug}`);
  const r = await (supabase as unknown as Loose).rpc("help_guide_get", { p_slug: slug });
  if (r.error) return <main className="mx-auto w-full max-w-3xl space-y-4 px-4 py-8"><p><Link className={link} href="/account/help">← Help Center</Link></p><Err>This guide could not be loaded. Please reload the page.</Err></main>;
  if (!r.data) notFound();                      // missing, draft, archived, wrong audience or unpublished category: all look the same
  const g = obj(r.data); const cat = obj(g.category); const related = arr(g.related);
  const updated = s(g.updatedAt) && s(g.updatedAt) !== s(g.publishedAt);
  return (
    <main className="mx-auto w-full max-w-3xl space-y-5 px-4 py-8">
      <p><Link className={link} href={`/account/help/guides?category=${encodeURIComponent(s(cat.slug))}`}>← {s(cat.name)}</Link></p>
      <article className={cardCls}>
        <header><h1 className="text-2xl font-bold tracking-tight">{s(g.title)}</h1>
          <p className="mt-2 text-xs text-slate-600">Published {formatDate(g.publishedAt)}{updated ? ` · Updated ${formatDate(g.updatedAt)}` : ""}{num(g.version) > 1 ? ` · Version ${num(g.version)}` : ""}</p>
          {g.summary ? <p className="mt-3 text-base text-slate-800">{s(g.summary)}</p> : null}</header>
        <SafeMarkdown source={s(g.content)} />
      </article>
      {related.length ? <section aria-labelledby="rel" className="space-y-2"><h2 id="rel" className="text-lg font-semibold">Related guides</h2>
        <ul className="space-y-2">{related.map((x) => <li key={s(x.slug)} className={cardCls}><Link className="font-semibold text-indigo-700 underline" href={`/account/help/guides/${s(x.slug)}`}>{s(x.title)}</Link><p className="mt-1 text-sm text-slate-700">{s(x.summary)}</p></li>)}</ul></section> : null}
      <nav className="flex gap-4" aria-label="More help"><Link className={link} href="/account/help/faq">FAQ</Link><Link className={link} href="/account/rules">AL Task Rules</Link></nav>
    </main>
  );
}

export async function HelpFaqPage() {
  const { supabase } = await requireVerifiedUser("/account/help/faq");
  const r = await (supabase as unknown as Loose).rpc("help_faq");
  const items = r.error ? null : arr(r.data);
  const groups = new Map<string, { name: string; rows: Row[] }>();
  for (const f of items ?? []) { const k = s(f.category_slug); if (!groups.has(k)) groups.set(k, { name: s(f.category_name), rows: [] }); groups.get(k)!.rows.push(f); }
  return (
    <main className="mx-auto w-full max-w-3xl space-y-5 px-4 py-8">
      <p><Link className={link} href="/account/help">← Help Center</Link></p>
      <header><h1 className="text-2xl font-bold tracking-tight">Frequently asked questions</h1><p className="text-sm text-slate-700">Short answers to common questions. Need more detail? Open the matching guide.</p></header>
      {!items ? <Err>The FAQ could not be loaded. Please reload the page.</Err>
        : items.length === 0 ? <Empty>No questions have been published yet.</Empty>
        : [...groups.entries()].map(([k, grp]) => (
          <section key={k} aria-labelledby={`faq-${k}`} className="space-y-2"><h2 id={`faq-${k}`} className="text-lg font-semibold">{grp.name}</h2>
            {grp.rows.map((f) => (
              <details key={s(f.id)} id={s(f.slug)} className={`${cardCls} group`}>
                <summary className="cursor-pointer text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">{s(f.question)}</summary>
                <div className="mt-2"><SafeMarkdown source={s(f.answer)} /></div>
              </details>))}
          </section>))}
    </main>
  );
}

// =============================================================== USER: Rules Center
const STATE_BADGE: Record<string, string> = { current: "bg-emerald-100 text-emerald-900", upcoming: "bg-sky-100 text-sky-900", superseded: "bg-slate-200 text-slate-800" };
const StateBadge = ({ state }: { state: unknown }) => <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${STATE_BADGE[s(state)] ?? STATE_BADGE.superseded}`}>{RULE_STATES[s(state) as keyof typeof RULE_STATES] ?? "Version"}</span>;
const NewBadge = () => <span className="ml-1 inline-block rounded bg-indigo-600 px-1.5 py-0.5 text-[10px] font-bold uppercase text-white">New</span>;

function VersionCard({ v, heading, full }: { v: Row; heading: string; full: boolean }) {
  return (
    <article className={cardCls} aria-labelledby={`v-${s(v.id)}`}>
      <p className="flex flex-wrap items-center gap-2"><StateBadge state={v.state} />{v.isNew === true ? <NewBadge /> : null}<span className="text-xs text-slate-600">{heading}</span></p>
      <h2 id={`v-${s(v.id)}`} className="mt-2 text-xl font-bold tracking-tight">{s(v.title)} <span className="text-sm font-normal text-slate-600">· version {num(v.versionNumber)}</span></h2>
      <p className="mt-1 text-xs text-slate-600">Published {formatDateTime(v.publishedAt)} · {s(v.state) === "upcoming" ? "takes effect" : "effective since"} {formatDateTime(v.effectiveAt)}</p>
      {s(v.changeSummary) ? <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-950"><strong>What changed:</strong> {s(v.changeSummary)}</p> : null}
      {full ? <div className="mt-3"><SafeMarkdown source={s(v.content)} /></div> : null}
      <div className="mt-4">{s(v.state) === "superseded"
        ? <p className="text-sm text-slate-700">{v.acknowledgedAt ? `You acknowledged this version on ${formatDate(v.acknowledgedAt)}.` : "This version has been replaced; it can no longer be acknowledged."}</p>
        : <AcknowledgeForm versionId={s(v.id)} acknowledgedAt={v.acknowledgedAt ? s(v.acknowledgedAt) : null} title={s(v.title)} />}</div>
    </article>
  );
}

export async function RulesPage() {
  const { supabase } = await requireVerifiedUser("/account/rules");
  const r = await (supabase as unknown as Loose).rpc("my_rules_overview");
  const d = r.error ? null : obj(r.data);
  const rules = arr(d?.rules);
  return (
    <main className="mx-auto w-full max-w-3xl space-y-5 px-4 py-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-2xl font-bold tracking-tight">AL Task Rules</h1><p className="text-sm text-slate-700">The rules that apply to every Worker and Advertiser. Please read them and acknowledge each version.</p></div>
        <nav aria-label="Rules navigation" className="flex gap-4"><Link className={link} href="/account/rules/history">Previous versions</Link><Link className={link} href="/account/rules/acknowledgements">My acknowledgements</Link><Link className={link} href="/account/help">Help</Link></nav>
      </header>
      {d && num(d.pendingCount) > 0 ? <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{num(d.pendingCount)} version(s) waiting for your acknowledgement.</p> : null}
      {!d ? <Err>The rules could not be loaded. Please reload the page.</Err>
        : rules.length === 0 ? <Empty>No rules have been published yet.</Empty>
        : rules.map((rule) => {
          const cur = obj(rule.current); const up = obj(rule.upcoming);
          return (
            <section key={s(rule.ruleId)} className="space-y-4" aria-label={s(rule.title)}>
              {up.id ? <VersionCard v={up} heading="Published ahead of its effective date" full /> : null}
              {cur.id ? <VersionCard v={cur} heading="Currently in force" full /> : null}
              {num(rule.versionCount) > 1 ? <p className="text-sm"><Link className={link} href={`/account/rules/history?rule=${s(rule.ruleId)}`}>See the {num(rule.versionCount) - 1} earlier version(s)</Link></p> : null}
            </section>);
        })}
    </main>
  );
}

export async function RulesHistoryPage({ searchParams }: { searchParams: Promise<Sp> }) {
  const { supabase } = await requireVerifiedUser("/account/rules/history");
  const sp = await searchParams; const page = pageOf(sp); const rule = one(sp, "rule");
  const ruleId = isUuid(rule) ? rule : null;
  const r = await (supabase as unknown as Loose).rpc("my_rule_history", { p_rule_id: ruleId, p_limit: LIMITS.pageSize, p_offset: (page - 1) * LIMITS.pageSize });
  const d = r.error ? null : obj(r.data);
  const items = arr(d?.items);
  const href = (p: number) => { const u = new URLSearchParams(); if (ruleId) u.set("rule", ruleId); if (p > 1) u.set("page", String(p)); const t = u.toString(); return `/account/rules/history${t ? `?${t}` : ""}`; };
  return (
    <main className="mx-auto w-full max-w-3xl space-y-5 px-4 py-8">
      <p><Link className={link} href="/account/rules">← AL Task Rules</Link></p>
      <header><h1 className="text-2xl font-bold tracking-tight">Rule versions</h1><p className="text-sm text-slate-700">Every published version is kept exactly as it was published.</p></header>
      {!d ? <Err>The history could not be loaded. Please reload the page.</Err>
        : items.length === 0 ? <Empty>No versions have been published yet.</Empty>
        : <ol className="space-y-3" aria-label="Rule versions">{items.map((v) => (
          <li key={s(v.id)} className={cardCls}>
            <p className="flex flex-wrap items-center gap-2"><StateBadge state={v.state} />{v.isNew === true ? <NewBadge /> : null}{v.acknowledgedAt ? <span className="text-xs font-semibold text-emerald-800">Acknowledged {formatDate(v.acknowledgedAt)}</span> : null}</p>
            <h2 className="mt-1 text-base font-semibold"><Link className="text-indigo-700 underline" href={`/account/rules/${s(v.id)}`}>{s(v.ruleTitle)} — version {num(v.versionNumber)}</Link></h2>
            <p className="mt-1 text-xs text-slate-600">Published {formatDate(v.publishedAt)} · effective {formatDate(v.effectiveAt)}</p>
            {s(v.changeSummary) ? <p className="mt-2 text-sm text-slate-800">{s(v.changeSummary)}</p> : null}
          </li>))}</ol>}
      {d ? <Pager page={page} hasNext={d.hasNext === true} href={href} /> : null}
    </main>
  );
}

export async function RuleVersionPage({ id }: { id: string }) {
  if (!isUuid(id)) notFound();
  const { supabase } = await requireVerifiedUser(`/account/rules/${id}`);
  const r = await (supabase as unknown as Loose).rpc("my_rule_version_get", { p_version_id: id });
  if (r.error) return <main className="mx-auto w-full max-w-3xl space-y-4 px-4 py-8"><p><Link className={link} href="/account/rules">← AL Task Rules</Link></p><Err>This rule version could not be loaded. Please reload the page.</Err></main>;
  if (!r.data) notFound();                      // unpublished / unknown ids are indistinguishable
  const v = obj(r.data);
  return (
    <main className="mx-auto w-full max-w-3xl space-y-5 px-4 py-8">
      <p className="flex gap-4"><Link className={link} href="/account/rules">← AL Task Rules</Link><Link className={link} href={`/account/rules/history?rule=${s(v.ruleId)}`}>All versions</Link></p>
      <VersionCard v={v} heading={s(v.ruleTitle)} full />
      <nav aria-label="Neighbouring versions" className="flex justify-between text-sm">
        {v.previousId ? <Link className={link} href={`/account/rules/${s(v.previousId)}`}>← Previous version</Link> : <span />}
        {v.nextId ? <Link className={link} href={`/account/rules/${s(v.nextId)}`}>Next version →</Link> : <span />}
      </nav>
    </main>
  );
}

export async function RuleAcknowledgementsPage({ searchParams }: { searchParams: Promise<Sp> }) {
  const { supabase } = await requireVerifiedUser("/account/rules/acknowledgements");
  const page = pageOf(await searchParams);
  const r = await (supabase as unknown as Loose).rpc("my_rule_acknowledgements", { p_limit: LIMITS.pageSize, p_offset: (page - 1) * LIMITS.pageSize });
  const d = r.error ? null : obj(r.data); const items = arr(d?.items);
  return (
    <main className="mx-auto w-full max-w-3xl space-y-5 px-4 py-8">
      <p><Link className={link} href="/account/rules">← AL Task Rules</Link></p>
      <header><h1 className="text-2xl font-bold tracking-tight">My acknowledgements</h1><p className="text-sm text-slate-700">The exact rule versions you acknowledged, and when.</p></header>
      {!d ? <Err>Your acknowledgements could not be loaded. Please reload the page.</Err>
        : items.length === 0 ? <Empty>You have not acknowledged any rule version yet.</Empty>
        : <ul className="space-y-3">{items.map((a) => (
          <li key={s(a.id)} className={cardCls}><p className="text-sm font-semibold"><Link className="text-indigo-700 underline" href={`/account/rules/${s(a.version_id)}`}>{s(a.rule_title)} — version {num(a.version_number)}</Link></p>
            <p className="mt-1 text-xs text-slate-600">Acknowledged {formatDateTime(a.acknowledged_at)} · <StateBadge state={a.state} /></p></li>))}</ul>}
      {d ? <Pager page={page} hasNext={d.hasNext === true} href={(p) => `/account/rules/acknowledgements${p > 1 ? `?page=${p}` : ""}`} /> : null}
    </main>
  );
}

// =============================================================== ADMIN: guides
const G_BASE = "/admin/guides";
const G_BADGE: Record<string, string> = { draft: "bg-slate-200 text-slate-900", published: "bg-emerald-100 text-emerald-900", archived: "bg-amber-100 text-amber-900" };
const GBadge = ({ status }: { status: unknown }) => <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${G_BADGE[s(status)] ?? G_BADGE.draft}`}>{GUIDE_STATUS_LABEL[s(status) as GuideStatus] ?? "Draft"}</span>;

export async function AdminGuideListPage({ searchParams }: { searchParams: Promise<Sp> }) {
  const { supabase, permissions, email } = await requireAdmin("guides", G_BASE);
  const sp = await searchParams; const db = supabase as unknown as Loose;
  const status = isGuideStatus(one(sp, "status")) ? (one(sp, "status") as GuideStatus) : null;
  const kind = isKind(one(sp, "kind")) ? one(sp, "kind")! : null;
  const cat = isUuid(one(sp, "category")) ? one(sp, "category")! : null;
  const search = (one(sp, "q") ?? "").slice(0, LIMITS.searchMax); const page = pageOf(sp);
  const [r, cats] = await Promise.all([
    db.rpc("admin_guide_list", { p_status: status, p_category: cat, p_kind: kind, p_search: search || null, p_limit: LIMITS.adminPageSize, p_offset: (page - 1) * LIMITS.adminPageSize }),
    db.rpc("admin_guide_category_list"),
  ]);
  const d = r.error ? null : obj(r.data); const categories = cats.error ? [] : arr(cats.data);
  const qs = (p: number) => { const u = new URLSearchParams(); if (status) u.set("status", status); if (kind) u.set("kind", kind); if (cat) u.set("category", cat); if (search) u.set("q", search); if (p > 1) u.set("page", String(p)); const t = u.toString(); return `${G_BASE}${t ? `?${t}` : ""}`; };
  const sel = "mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm";
  return (
    <AdminShell permissions={permissions} current="guides" email={email}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-2xl font-bold tracking-tight">Guides &amp; FAQ</h1><p className="mt-1 text-sm text-slate-700">Drafts are never visible to users. Publishing creates a new immutable version.</p></div>
        <div className="flex gap-3 text-sm font-semibold">
          <Link className={link} href={`${G_BASE}/categories`}>Categories</Link>
          {permissions.has("guides.create") ? <Link href={`${G_BASE}/new`} className="rounded-lg bg-indigo-600 px-4 py-2 text-white hover:bg-indigo-700">New guide</Link> : null}
        </div>
      </div>
      <form method="get" role="search" className="mt-4 flex flex-wrap items-end gap-3">
        <div><label htmlFor="gq" className="block text-xs font-medium text-slate-800">Search title or slug</label><input id="gq" name="q" defaultValue={search} maxLength={LIMITS.searchMax} className={sel} /></div>
        <div><label htmlFor="gs" className="block text-xs font-medium text-slate-800">Status</label><select id="gs" name="status" defaultValue={status ?? ""} className={sel}><option value="">Any</option>{GUIDE_STATUSES.map((x) => <option key={x} value={x}>{GUIDE_STATUS_LABEL[x]}</option>)}</select></div>
        <div><label htmlFor="gk" className="block text-xs font-medium text-slate-800">Type</label><select id="gk" name="kind" defaultValue={kind ?? ""} className={sel}><option value="">Any</option><option value="guide">Guide</option><option value="faq">FAQ</option></select></div>
        <div><label htmlFor="gc" className="block text-xs font-medium text-slate-800">Category</label><select id="gc" name="category" defaultValue={cat ?? ""} className={sel}><option value="">Any</option>{categories.map((c) => <option key={s(c.id)} value={s(c.id)}>{s(c.name)}</option>)}</select></div>
        <button type="submit" className="rounded-lg bg-slate-700 px-4 py-2 text-sm font-semibold text-white">Filter</button>
      </form>
      <div className="mt-4 space-y-3">
        {!d ? <Err>The list could not be loaded.</Err>
          : arr(d.items).length === 0 ? <Empty>No guides match.</Empty>
          : arr(d.items).map((g) => (
            <article key={s(g.id)} className={cardCls}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0"><h2 className="truncate text-base font-semibold"><Link className="underline" href={`${G_BASE}/${s(g.id)}`}>{s(g.title)}</Link></h2>
                  <p className="mt-1 text-xs text-slate-700">{s(g.category_name)} · {s(g.kind) === "faq" ? "FAQ" : "Guide"} · {s(g.audience)} · /{s(g.slug)} · updated {formatDate(g.updated_at)}{g.last_published_at ? ` · last published ${formatDate(g.last_published_at)}` : ""}</p></div>
                <p className="flex gap-2"><GBadge status={g.status} />{g.has_draft === true && s(g.status) !== "draft" ? <span className="rounded-full bg-sky-100 px-2 py-0.5 text-xs font-semibold text-sky-900">Unpublished draft</span> : null}</p>
              </div>
            </article>))}
      </div>
      {d ? <div className="mt-4"><Pager page={page} hasNext={d.hasNext === true} href={qs} /></div> : null}
    </AdminShell>
  );
}

async function categoryOptions(db: Loose) {
  const c = await db.rpc("admin_guide_category_list");
  return c.error ? [] : arr(c.data).map((x) => ({ id: s(x.id), name: s(x.name), published: x.is_published === true }));
}

export async function AdminGuideNewPage() {
  const { supabase, permissions, email } = await requireAdmin("guides", `${G_BASE}/new`);
  if (!permissions.has("guides.create")) notFound();
  const categories = await categoryOptions(supabase as unknown as Loose);
  return (
    <AdminShell permissions={permissions} current="guides" email={email}>
      <p><Link className={link} href={G_BASE}>← All guides</Link></p>
      <h1 className="mt-2 mb-4 text-2xl font-bold tracking-tight">New guide</h1>
      {categories.length === 0 ? <Empty>Create a category first.</Empty> : <GuideForm categories={categories} canSave />}
    </AdminShell>
  );
}

export async function AdminGuideDetailPage({ id }: { id: string }) {
  if (!isUuid(id)) notFound();
  const { supabase, permissions, email } = await requireAdmin("guides", `${G_BASE}/${id}`);
  const db = supabase as unknown as Loose;
  const r = await db.rpc("admin_guide_get", { p_id: id });
  if (r.error) notFound();
  const d = obj(r.data); const g = obj(d.guide); const draft = d.draft ? obj(d.draft) : null; const pub = d.published ? obj(d.published) : null;
  const versions = arr(d.versions); const categories = await categoryOptions(db);
  const status = s(g.status); const archived = status === "archived";
  const canEdit = permissions.has("guides.edit") && !archived;
  const editorSource = draft ?? pub ?? {};
  const shown = draft ?? pub;
  return (
    <AdminShell permissions={permissions} current="guides" email={email}>
      <p><Link className={link} href={G_BASE}>← All guides</Link></p>
      <header className={`${cardCls} mt-3`}>
        <p className="flex flex-wrap items-center gap-2"><GBadge status={status} />{draft && status !== "draft" ? <span className="rounded-full bg-sky-100 px-2 py-0.5 text-xs font-semibold text-sky-900">Unpublished draft</span> : null}</p>
        <h1 className="mt-2 text-xl font-bold tracking-tight">{s(shown?.title) || "Guide"}</h1>
        <p className="mt-1 text-xs text-slate-700">/{s(g.slug)} · {s(g.category)} · {s(g.kind) === "faq" ? "FAQ" : "Guide"} · audience {s(g.audience)} · created {formatDate(g.createdAt)}{g.publishedAt ? ` · first published ${formatDate(g.publishedAt)}` : ""}{pub ? ` · live version ${num(pub.version_number)} published ${formatDate(pub.published_at)}` : " · never published"}{g.archivedAt ? ` · archived ${formatDate(g.archivedAt)}` : ""}</p>
      </header>
      {canEdit ? <div className="mt-4"><GuideForm guide={g} draft={editorSource} categories={categories} canSave /></div>
        : shown ? <section className={`${cardCls} mt-4`} aria-label="Content"><SafeMarkdown source={s(shown.content)} /></section> : null}
      <section className={`${cardCls} mt-4 space-y-4`} aria-labelledby="g-act"><h2 id="g-act" className="text-sm font-semibold">Actions</h2>
        <div className="flex flex-wrap gap-6">
          {draft && !archived && permissions.has("guides.publish") ? <GuideControl id={id} kind="publish" label="Publish draft" tone="primary" revision={g.revision} confirm="I confirm that this draft becomes the version users see. Published versions can never be edited." /> : null}
          {draft && status !== "draft" && !archived && permissions.has("guides.edit") ? <GuideControl id={id} kind="discard" label="Discard draft" tone="danger" confirm="I confirm that this unpublished draft is deleted. The published version is not affected." /> : null}
          {!archived && permissions.has("guides.archive") ? <GuideControl id={id} kind="archive" label="Archive guide" tone="danger" confirm="I confirm that users will no longer see this guide. Its history is kept and it can be restored as a draft." /> : null}
          {archived && permissions.has("guides.archive") ? <GuideControl id={id} kind="restore" label="Restore as draft" tone="neutral" /> : null}
        </div>
        {!draft && !archived ? <p className="text-xs text-slate-600">Nothing to publish: there is no open draft. Restore an earlier version below or edit the guide to start a new draft.</p> : null}
      </section>
      <section className={`${cardCls} mt-4`} aria-labelledby="g-ver"><h2 id="g-ver" className="text-sm font-semibold">Version history</h2>
        <ol className="mt-2 divide-y divide-slate-100 text-sm">{versions.map((v) => (
          <li key={s(v.id)} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span><Link className="font-semibold underline" href={`${G_BASE}/versions/${s(v.id)}`}>Version {num(v.version)}</Link> · {s(v.status)}{v.publishedAt ? ` · published ${formatDate(v.publishedAt)} by ${s(v.publishedBy) || "—"}` : ` · created ${formatDate(v.createdAt)} by ${s(v.createdBy) || "—"}`}{s(v.changeNote) ? ` · ${s(v.changeNote)}` : ""}</span>
            {s(v.status) === "published" && !draft && !archived && permissions.has("guides.edit") ? <GuideControl id={id} kind="restore_version" versionId={s(v.id)} label="Restore into a new draft" /> : null}
          </li>))}</ol>
      </section>
    </AdminShell>
  );
}

export async function AdminGuideVersionPage({ id }: { id: string }) {
  if (!isUuid(id)) notFound();
  const { supabase, permissions, email } = await requireAdmin("guides", `${G_BASE}/versions/${id}`);
  const r = await (supabase as unknown as Loose).rpc("admin_guide_version_get", { p_version_id: id });
  if (r.error) notFound();
  const v = obj(r.data);
  return (
    <AdminShell permissions={permissions} current="guides" email={email}>
      <p><Link className={link} href={`${G_BASE}/${s(v.guideId)}`}>← Back to the guide</Link></p>
      <header className={`${cardCls} mt-3`}><p className="text-xs text-slate-700">Version {num(v.version)} · {s(v.status)} · {s(v.category)} · {s(v.kind)} · audience {s(v.audience)}{v.publishedAt ? ` · published ${formatDateTime(v.publishedAt)} by ${s(v.publishedBy) || "—"}` : ""}</p>
        <h1 className="mt-1 text-xl font-bold tracking-tight">{s(v.title)}</h1>{s(v.summary) ? <p className="mt-1 text-sm text-slate-800">{s(v.summary)}</p> : null}{s(v.changeNote) ? <p className="mt-1 text-xs text-slate-700">Change note: {s(v.changeNote)}</p> : null}</header>
      <section className={`${cardCls} mt-4`} aria-label="Preview"><p className="mb-2 text-xs font-semibold text-slate-600">Preview (read-only; a published version can never be changed)</p><SafeMarkdown source={s(v.content)} /></section>
    </AdminShell>
  );
}

export async function AdminCategoriesPage() {
  const { supabase, permissions, email } = await requireAdmin("guides", `${G_BASE}/categories`);
  const r = await (supabase as unknown as Loose).rpc("admin_guide_category_list");
  const can = permissions.has("guides.categories");
  return (
    <AdminShell permissions={permissions} current="guides" email={email}>
      <p><Link className={link} href={G_BASE}>← All guides</Link></p>
      <h1 className="mt-2 text-2xl font-bold tracking-tight">Guide categories</h1>
      <p className="mb-4 mt-1 text-sm text-slate-700">A category must be visible before any guide in it can be published or seen by users.</p>
      {can ? <div className="mb-5 max-w-3xl"><CategoryForm /></div> : null}
      {r.error ? <Err>Categories could not be loaded.</Err>
        : arr(r.data).length === 0 ? <Empty>No categories yet.</Empty>
        : <ul className="space-y-3">{arr(r.data).map((c) => (
          <li key={s(c.id)} className="space-y-2"><p className="text-xs text-slate-700">{num(c.guide_count)} guide(s), {num(c.published_count)} published</p>{can ? <CategoryForm c={c} /> : <div className={cardCls}><strong>{s(c.name)}</strong> · /{s(c.slug)} · {c.is_published === true ? "visible" : "hidden"}</div>}</li>))}</ul>}
    </AdminShell>
  );
}

// =============================================================== ADMIN: rules
const R_BASE = "/admin/al-task-rules";
const R_BADGE: Record<string, string> = { draft: "bg-slate-200 text-slate-900", current: "bg-emerald-100 text-emerald-900", upcoming: "bg-sky-100 text-sky-900", superseded: "bg-slate-100 text-slate-700", discarded: "bg-amber-100 text-amber-900", published: "bg-emerald-100 text-emerald-900" };
const RBadge = ({ state }: { state: unknown }) => <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${R_BADGE[s(state)] ?? R_BADGE.draft}`}>{s(state) || "draft"}</span>;

export async function AdminRuleListPage() {
  const { supabase, permissions, email } = await requireAdmin("al-task-rules", R_BASE);
  const r = await (supabase as unknown as Loose).rpc("admin_rule_list");
  return (
    <AdminShell permissions={permissions} current="al-task-rules" email={email}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-2xl font-bold tracking-tight">AL Task Rules</h1><p className="mt-1 text-sm text-slate-700">Published versions are immutable. A change is a new version with its own effective date.</p></div>
        {permissions.has("rules.create") ? <Link href={`${R_BASE}/new`} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700">New rule set</Link> : null}
      </div>
      <div className="mt-4 space-y-3">
        {r.error ? <Err>The rules could not be loaded.</Err>
          : arr(r.data).length === 0 ? <Empty>No rules yet.</Empty>
          : arr(r.data).map((x) => (
            <article key={s(x.id)} className={cardCls}>
              <h2 className="text-base font-semibold"><Link className="underline" href={`${R_BASE}/${s(x.id)}`}>{s(x.title)}</Link></h2>
              <p className="mt-1 text-xs text-slate-700">/{s(x.slug)} · {x.current_version ? `current version ${num(x.current_version)} (since ${formatDate(x.current_effective_at)})` : "no version in force"}{x.upcoming_version ? ` · version ${num(x.upcoming_version)} takes effect ${formatDate(x.upcoming_effective_at)}` : ""}{x.draft_version ? ` · draft version ${num(x.draft_version)}` : ""} · {num(x.published_versions)} published</p>
            </article>))}
      </div>
    </AdminShell>
  );
}

export async function AdminRuleNewPage() {
  const { permissions, email } = await requireAdmin("al-task-rules", `${R_BASE}/new`);
  if (!permissions.has("rules.create")) notFound();
  return (
    <AdminShell permissions={permissions} current="al-task-rules" email={email}>
      <p><Link className={link} href={R_BASE}>← All rules</Link></p>
      <h1 className="mt-2 mb-4 text-2xl font-bold tracking-tight">New rule set</h1>
      <RuleForm />
    </AdminShell>
  );
}

export async function AdminRuleDetailPage({ id }: { id: string }) {
  if (!isUuid(id)) notFound();
  const { supabase, permissions, email } = await requireAdmin("al-task-rules", `${R_BASE}/${id}`);
  const r = await (supabase as unknown as Loose).rpc("admin_rule_get", { p_rule_id: id });
  if (r.error) notFound();
  const d = obj(r.data); const rule = obj(d.rule); const draft = d.draft ? obj(d.draft) : null; const current = d.current ? obj(d.current) : null; const versions = arr(d.versions);
  const canEdit = permissions.has("rules.edit");
  return (
    <AdminShell permissions={permissions} current="al-task-rules" email={email}>
      <p><Link className={link} href={R_BASE}>← All rules</Link></p>
      <h1 className="mt-2 text-xl font-bold tracking-tight">{s(rule.title)} <span className="text-sm font-normal text-slate-600">/{s(rule.slug)}</span></h1>
      {permissions.has("rules.audit") ? <p className="mt-2 text-sm"><Link className={link} href={R_BASE + "/" + id + "/audit"}>View rule change history</Link></p> : null}
      {rule.isActive === false ? <p className="mt-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">This rule set is inactive: users do not see it and new versions cannot be published.</p> : null}
      {canEdit && rule.isActive !== false ? <section className="mt-4" aria-labelledby="r-edit"><h2 id="r-edit" className="mb-2 text-sm font-semibold">{draft ? `Draft (version ${num(draft.version_number)})` : "Start a new version"}</h2>
        <RuleForm rule={rule} draft={draft ?? undefined} current={current ?? undefined} /></section> : null}
      {draft ? (
        <section className={`${cardCls} mt-4 space-y-4`} aria-labelledby="r-act"><h2 id="r-act" className="text-sm font-semibold">Publish or discard the draft</h2>
          <div className="flex flex-wrap gap-6">
            {permissions.has("rules.publish") ? <RuleControl versionId={s(draft.id)} kind="publish" label="Publish version" tone="primary" revision={draft.revision} withDate effectiveAt={draft.effective_at}
              confirm={`I confirm that this version becomes immutable and visible to users.${draft.is_important === true ? " All users will be notified." : ""}`} /> : null}
            {permissions.has("rules.edit") ? <RuleControl versionId={s(draft.id)} kind="discard" label="Discard draft" tone="danger" confirm="I confirm that this unpublished draft is discarded." /> : null}
          </div>
        </section>) : null}
      <section className={`${cardCls} mt-4`} aria-labelledby="r-ver"><h2 id="r-ver" className="text-sm font-semibold">Versions</h2>
        <ol className="mt-2 divide-y divide-slate-100 text-sm">{versions.map((v) => (
          <li key={s(v.id)} className="py-2"><Link className="font-semibold underline" href={`${R_BASE}/versions/${s(v.id)}`}>Version {num(v.version)}</Link> <RBadge state={v.state} />
            <span className="text-xs text-slate-700"> · {s(v.title)}{v.publishedAt ? ` · published ${formatDate(v.publishedAt)} by ${s(v.publishedBy) || "—"} · effective ${formatDate(v.effectiveAt)}` : ` · created ${formatDate(v.createdAt)}`}{v.isImportant === true ? " · important" : ""}{v.acknowledgements != null ? ` · ${num(v.acknowledgements)} acknowledgement(s)` : ""}</span>
            {s(v.changeSummary) ? <p className="text-xs text-slate-700">{s(v.changeSummary)}</p> : null}</li>))}</ol>
      </section>
    </AdminShell>
  );
}

export async function AdminRuleVersionPage({ id }: { id: string }) {
  if (!isUuid(id)) notFound();
  const { supabase, permissions, email } = await requireAdmin("al-task-rules", `${R_BASE}/versions/${id}`);
  const r = await (supabase as unknown as Loose).rpc("admin_rule_version_get", { p_version_id: id });
  if (r.error) notFound();
  const v = obj(r.data);
  return (
    <AdminShell permissions={permissions} current="al-task-rules" email={email}>
      <p><Link className={link} href={`${R_BASE}/${s(v.ruleId)}`}>← Back to the rule set</Link></p>
      <header className={`${cardCls} mt-3`}><p className="flex flex-wrap items-center gap-2"><RBadge state={v.status} /><span className="text-xs text-slate-700">Version {num(v.version)}{v.publishedAt ? ` · published ${formatDateTime(v.publishedAt)} by ${s(v.publishedBy) || "—"} · effective ${formatDateTime(v.effectiveAt)}` : ` · created ${formatDateTime(v.createdAt)} by ${s(v.createdBy) || "—"}`}{v.isImportant === true ? " · important change" : ""}</span></p>
        <h1 className="mt-1 text-xl font-bold tracking-tight">{s(v.title)}</h1>{s(v.changeSummary) ? <p className="mt-1 text-sm text-slate-800">What changed: {s(v.changeSummary)}</p> : null}
        {v.announcementId && permissions.has("announcements.view") ? <p className="mt-2 text-xs"><Link className={link} href={`/admin/announcements/${s(v.announcementId)}`}>Open the notification delivery for this version</Link></p> : null}</header>
      <section className={`${cardCls} mt-4`} aria-label="Preview"><p className="mb-2 text-xs font-semibold text-slate-600">Preview (exactly what users see{s(v.status) === "published" ? "; this published version can never be changed" : ""})</p><SafeMarkdown source={s(v.content)} /></section>
    </AdminShell>
  );
}


// =============================================================== ADMIN: immutable rule audit history
export async function AdminRuleAuditPage({ id, searchParams }: { id: string; searchParams: Promise<Sp> }) {
  if (!isUuid(id)) notFound();
  const sp = await searchParams;
  const page = pageOf(sp);
  const { supabase, permissions, email } = await requireAdmin("al-task-rules", R_BASE + "/" + id + "/audit");
  if (!permissions.has("rules.audit")) notFound();
  const r = await (supabase as unknown as Loose).rpc("admin_rule_audit_history", {
    p_rule_id: id, p_limit: LIMITS.adminPageSize, p_offset: (page - 1) * LIMITS.adminPageSize,
  });
  const d = r.error ? null : obj(r.data);
  const items = arr(d?.items);
  const total = num(d?.total);
  const snapshot = (label: string, value: unknown) => value == null ? null : (
    <details className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
      <summary className="cursor-pointer text-xs font-semibold text-slate-800">{label} snapshot</summary>
      <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-words text-xs text-slate-700">{JSON.stringify(value, null, 2)}</pre>
    </details>
  );
  const href = (p: number) => p > 1 ? R_BASE + "/" + id + "/audit?page=" + p : R_BASE + "/" + id + "/audit";
  return (
    <AdminShell permissions={permissions} current="al-task-rules" email={email}>
      <p><Link className={link} href={R_BASE + "/" + id}>← Back to the rule set</Link></p>
      <header className="mt-2 space-y-1">
        <h1 className="text-2xl font-bold tracking-tight">Rule change history</h1>
        <p className="text-sm text-slate-700">Immutable activity records for this rule set and its versions. Reasons are internal audit notes.</p>
      </header>
      {r.error ? <Err>The rule audit history could not be loaded.</Err>
        : items.length === 0 ? <Empty>No change history has been recorded for this rule set yet.</Empty>
        : <ol className="space-y-3" aria-label="Rule audit events">
          {items.map((event) => (
            <li key={s(event.id)} className={cardCls}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div><p className="font-semibold">{s(event.action).replaceAll("_", " ")}</p>
                  <p className="mt-1 text-xs text-slate-600">{s(event.actorUsername) || "Admin account"} · {formatDateTime(event.createdAt)}</p>
                </div>
                <span className="rounded-full border border-slate-300 px-2 py-0.5 text-xs text-slate-700">{s(event.entityType)}</span>
              </div>
              {s(event.reason) ? <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3"><p className="text-xs font-semibold text-amber-950">Change reason</p><p className="mt-1 whitespace-pre-wrap text-sm text-amber-950">{s(event.reason)}</p></div>
                : <p className="mt-2 text-xs text-slate-500">No reason was captured for this event (legacy record).</p>}
              {Array.isArray(event.adminRoleCodes) && event.adminRoleCodes.length ? <p className="mt-2 text-xs text-slate-600">Admin roles: {event.adminRoleCodes.map(s).join(", ")}</p> : null}
              {event.announcementId ? <p className="mt-2 text-xs"><Link className={link} href={"/admin/announcements/" + s(event.announcementId)}>Open linked announcement</Link></p> : null}
              <div className="mt-2 grid gap-2 md:grid-cols-2">{snapshot("Before", event.beforeData)}{snapshot("After", event.afterData)}</div>
            </li>
          ))}
        </ol>}
      {!r.error && total > 0 ? <p className="text-xs text-slate-600">{total} audit event(s)</p> : null}
      {!r.error && d ? <Pager page={page} hasNext={d.hasNext === true} href={href} /> : null}
    </AdminShell>
  );
}
