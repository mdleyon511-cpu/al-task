import type { ReactNode } from "react";

// Route-group layout: intentionally minimal so the Phase 01 root layout
// (fonts, globals.css) stays untouched.
export default function AuthGroupLayout({ children }: { children: ReactNode }) {
  return <div className="min-h-dvh bg-slate-50">{children}</div>;
}
