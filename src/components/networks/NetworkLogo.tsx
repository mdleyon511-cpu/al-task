"use client";

import { useState } from "react";

/**
 * The official network logo from /public/logos/networks/<slug>.svg. If the file is missing the card shows a
 * NEUTRAL generic placeholder (a plain link icon), never an emoji and never a recreated brand mark.
 * The missing files are listed in docs/phase-05-plan.md and by scripts/phase05-check-logos.mjs.
 */
export function NetworkLogo({ src, name, className = "h-10 w-10" }: { src: string; name: string; className?: string }) {
  const [missing, setMissing] = useState(false);
  if (missing) {
    return (
      <span role="img" aria-label={`${name} logo unavailable`} data-logo-missing="true"
        className={`${className} inline-flex shrink-0 items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 text-slate-500`}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden="true" focusable="false">
          <path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1" />
        </svg>
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- small static SVG logos; no image optimisation needed
    <img src={src} alt={`${name} logo`} width={40} height={40} loading="lazy" decoding="async" onError={() => setMissing(true)} className={`${className} shrink-0 object-contain`} />
  );
}
