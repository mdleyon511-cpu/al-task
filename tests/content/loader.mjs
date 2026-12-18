// Test-only copy of the Notification test loader with the Content (guides / rules) Server Actions stubbed too. Not part of the application.
// Node module hooks used ONLY by the render tests: they let plain Node load the project's
// .tsx files (TypeScript's own transpiler, no bundler) and stub the Next.js modules.
// Nothing here is part of the application.
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

let cfg;
let ts;
const STUBS = { "next/link": "link.mjs", "next/navigation": "navigation.mjs", "@/lib/notifications/actions": "notification-actions.mjs", "@/lib/content/actions": "content-actions.mjs" };
const BARE = /^(react|react-dom)(\/|$)/;
const EXT = [".ts", ".tsx", "/index.ts", "/index.tsx"];
const probe = (base) => (existsSync(base) && /\.[a-z]+$/.test(base) ? base : EXT.map((e) => base + e).find(existsSync));

export function initialize(data) {
  cfg = data;
  ts = createRequire(data.resolveFrom)("typescript");
}

export async function resolve(specifier, context, next) {
  if (specifier === "server-only") return { url: "data:text/javascript,export default {}", shortCircuit: true };
  if (STUBS[specifier]) return { url: pathToFileURL(join(cfg.stubs, STUBS[specifier])).href, shortCircuit: true };
  if (specifier.startsWith("@/")) {
    const rel = specifier.slice(2);
    // Phase 03 files (Avatar, validation) live in the real project's src; PHASE03_SRC is a sandbox-only fallback.
    const found = probe(join(cfg.src, rel)) ?? (cfg.fallbackSrc ? probe(join(cfg.fallbackSrc, rel)) : undefined);
    if (!found) throw new Error(`Cannot resolve ${specifier}`);
    return { url: pathToFileURL(found).href, shortCircuit: true };
  }
  if (specifier.startsWith(".") && context.parentURL?.startsWith("file:") && !/\.[a-z]+$/.test(specifier)) {
    const found = probe(join(dirname(fileURLToPath(context.parentURL)), specifier));
    if (found) return { url: pathToFileURL(found).href, shortCircuit: true };
  }
  if (BARE.test(specifier)) {
    try { return await next(specifier, context); } catch (e) {
      const r = createRequire(cfg.resolveFrom).resolve(specifier);
      return { url: pathToFileURL(r).href, format: "commonjs", shortCircuit: true };
    }
  }
  return next(specifier, context);
}

export async function load(url, context, next) {
  if (url.startsWith("file:") && url.endsWith(".tsx")) {
    const out = ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      fileName: fileURLToPath(url),
    });
    return { format: "module", source: out.outputText, shortCircuit: true };
  }
  return next(url, context);
}
