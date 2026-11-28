import type { ReactNode } from "react";

export const metadata = { title: "Admin — AL Task", robots: { index: false, follow: false } };
// Authorisation happens in each page/route through requireAdmin(); layouts are not re-run on client navigation.
export default function AdminLayout({ children }: { children: ReactNode }) { return children; }
