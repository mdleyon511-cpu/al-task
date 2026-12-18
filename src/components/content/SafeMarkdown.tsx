import Link from "next/link";
import type { ReactNode } from "react";
import { parseMarkdown, type Block, type Inline } from "@/lib/content/core/markdown";

// Renders the parsed tree as React elements. It never uses raw HTML injection: every piece of user text becomes a React text node
// (escaped by React), and only a fixed list of elements and safe link targets can appear. Works as a server or client component.
function renderInline(nodes: Inline[]): ReactNode[] {
  return nodes.map((n, i) => {
    switch (n.t) {
      case "text": return n.v;
      case "strong": return <strong key={i}>{renderInline(n.c)}</strong>;
      case "em": return <em key={i}>{renderInline(n.c)}</em>;
      case "code": return <code key={i} className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[0.85em]">{n.v}</code>;
      case "link":
        return n.external
          ? <a key={i} href={n.href} target="_blank" rel="noopener noreferrer nofollow" className="font-medium text-indigo-700 underline">{renderInline(n.c)}<span className="sr-only"> (opens in a new tab)</span></a>
          : <Link key={i} href={n.href} className="font-medium text-indigo-700 underline">{renderInline(n.c)}</Link>;
    }
  });
}

function renderBlock(b: Block, i: number): ReactNode {
  switch (b.t) {
    case "h": {
      const cls = b.level === 2 ? "mt-6 text-xl font-bold tracking-tight" : b.level === 3 ? "mt-5 text-lg font-semibold" : "mt-4 text-base font-semibold";
      const H = (`h${b.level}`) as "h2" | "h3" | "h4";
      return <H key={i} className={cls}>{renderInline(b.c)}</H>;
    }
    case "p": return <p key={i} className="mt-3 break-words leading-relaxed">{renderInline(b.c)}</p>;
    case "ul": return <ul key={i} className="mt-3 list-disc space-y-1 pl-6">{b.items.map((it, j) => <li key={j} className="break-words">{renderInline(it)}</li>)}</ul>;
    case "ol": return <ol key={i} className="mt-3 list-decimal space-y-1 pl-6">{b.items.map((it, j) => <li key={j} className="break-words">{renderInline(it)}</li>)}</ol>;
    case "quote": return <blockquote key={i} className="mt-3 border-l-4 border-slate-300 bg-slate-50 px-4 py-2 text-slate-800">{renderInline(b.c)}</blockquote>;
    case "code": return <pre key={i} className="mt-3 overflow-x-auto rounded-lg bg-slate-900 p-3 text-sm text-slate-50"><code>{b.v}</code></pre>;
    case "hr": return <hr key={i} className="my-5 border-slate-200" />;
  }
}

export function SafeMarkdown({ source, className = "" }: { source: string; className?: string }) {
  const blocks = parseMarkdown(source);
  return <div className={`text-sm text-slate-900 ${className}`}>{blocks.map(renderBlock)}</div>;
}
