// Minimal, safe Markdown parser. Pure module: text in, a small typed tree out. It never produces HTML, so a renderer built on it
// (src/components/content/SafeMarkdown.tsx) can only ever create React text nodes and a fixed set of elements.
// Supported: ## / ### / #### headings, paragraphs, - / * / 1. lists, > quotes, ``` code fences, --- rules, **bold**, *italic*, `code`, [label](url).
// Links: https:// / http:// (opened with rel="noopener noreferrer nofollow") or an internal /worker /advertiser /account path. Everything else becomes plain text.
import { safeDestination } from "../../notifications/core/model.ts";

export type Inline =
  | { t: "text"; v: string }
  | { t: "strong"; c: Inline[] }
  | { t: "em"; c: Inline[] }
  | { t: "code"; v: string }
  | { t: "link"; href: string; external: boolean; c: Inline[] };
export type Block =
  | { t: "h"; level: 2 | 3 | 4; c: Inline[] }
  | { t: "p"; c: Inline[] }
  | { t: "ul"; items: Inline[][] }
  | { t: "ol"; items: Inline[][] }
  | { t: "quote"; c: Inline[] }
  | { t: "code"; v: string }
  | { t: "hr" };

export const MAX_MARKDOWN_CHARS = 60_000;
const MAX_INLINE_DEPTH = 4;

/** The only link targets the renderer will ever emit. */
export function safeHref(raw: string): { href: string; external: boolean } | null {
  const u = raw.trim();
  if (u.length === 0 || u.length > 500 || /[\s\u0000-\u001F\u007F<>"'`\\]/.test(u)) return null;
  if (/^https?:\/\//i.test(u)) {
    try { const p = new URL(u); return p.protocol === "https:" || p.protocol === "http:" ? { href: p.href, external: true } : null; } catch { return null; }
  }
  const internal = safeDestination(u);
  return internal ? { href: internal, external: false } : null;
}

export function parseInline(src: string, depth = 0): Inline[] {
  const out: Inline[] = [];
  let buf = "";
  const flush = () => { if (buf) { out.push({ t: "text", v: buf }); buf = ""; } };
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "\\" && i + 1 < src.length && /[\\`*_[\]()#>-]/.test(src[i + 1])) { buf += src[i + 1]; i += 2; continue; }
    if (ch === "`") {
      const end = src.indexOf("`", i + 1);
      if (end > i + 1) { flush(); out.push({ t: "code", v: src.slice(i + 1, end) }); i = end + 1; continue; }
    }
    if (depth < MAX_INLINE_DEPTH && (src.startsWith("**", i) || src.startsWith("__", i))) {
      const m = src.slice(i, i + 2); const end = src.indexOf(m, i + 2);
      if (end > i + 2) { flush(); out.push({ t: "strong", c: parseInline(src.slice(i + 2, end), depth + 1) }); i = end + 2; continue; }
    }
    if (depth < MAX_INLINE_DEPTH && (ch === "*" || ch === "_") && src[i + 1] !== " " && src[i + 1] !== ch) {
      const end = src.indexOf(ch, i + 1);
      if (end > i + 1 && src[end - 1] !== " ") { flush(); out.push({ t: "em", c: parseInline(src.slice(i + 1, end), depth + 1) }); i = end + 1; continue; }
    }
    if (ch === "[" && depth < MAX_INLINE_DEPTH) {
      const close = src.indexOf("](", i + 1);
      const end = close > i ? src.indexOf(")", close + 2) : -1;
      if (close > i && end > close) {
        const label = src.slice(i + 1, close); const target = safeHref(src.slice(close + 2, end));
        flush();
        if (target && label.trim()) out.push({ t: "link", href: target.href, external: target.external, c: parseInline(label, MAX_INLINE_DEPTH) });
        else out.push(...parseInline(label, depth + 1));   // an unsafe or empty target: keep the words, drop the link
        i = end + 1; continue;
      }
    }
    buf += ch; i++;
  }
  flush();
  return out;
}

export function parseMarkdown(input: string): Block[] {
  const lines = String(input ?? "").slice(0, MAX_MARKDOWN_CHARS).replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  const startsBlock = (l: string) => /^(#{1,4})\s/.test(l) || /^\s*([-*]|\d+\.)\s+/.test(l) || /^>\s?/.test(l) || /^```/.test(l) || /^(-{3,}|\*{3,})\s*$/.test(l);
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === "") { i++; continue; }
    if (/^```/.test(line)) {
      const body: string[] = []; i++;
      while (i < lines.length && !/^```/.test(lines[i])) body.push(lines[i++]);
      i++; blocks.push({ t: "code", v: body.join("\n") }); continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) { blocks.push({ t: "h", level: (Math.min(h[1].length + 1, 4)) as 2 | 3 | 4, c: parseInline(h[2].trim()) }); i++; continue; }
    if (/^(-{3,}|\*{3,})\s*$/.test(line)) { blocks.push({ t: "hr" }); i++; continue; }
    if (/^>\s?/.test(line)) {
      const q: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, ""));
      blocks.push({ t: "quote", c: parseInline(q.join(" ").trim()) }); continue;
    }
    const li = /^\s*([-*]|\d+\.)\s+(.*)$/.exec(line);
    if (li) {
      const ordered = /\d/.test(li[1]); const items: Inline[][] = [];
      while (i < lines.length) {
        const m = /^\s*([-*]|\d+\.)\s+(.*)$/.exec(lines[i]);
        if (!m || /\d/.test(m[1]) !== ordered) break;
        let text = m[2]; i++;
        while (i < lines.length && lines[i].trim() !== "" && /^\s{2,}\S/.test(lines[i]) && !startsBlock(lines[i].trim())) text += " " + lines[i++].trim();
        items.push(parseInline(text.trim()));
      }
      blocks.push({ t: ordered ? "ol" : "ul", items }); continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() !== "" && !(para.length && startsBlock(lines[i]))) para.push(lines[i++].trim());
    blocks.push({ t: "p", c: parseInline(para.join(" ")) });
  }
  return blocks;
}

/** Plain text of a block list (used for search snippets and tests). */
export function inlineText(c: Inline[]): string {
  return c.map((n) => (n.t === "text" || n.t === "code" ? n.v : inlineText(n.c))).join("");
}
