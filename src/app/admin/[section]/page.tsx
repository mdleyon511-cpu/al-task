import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { SectionView } from "@/components/phase06/SectionView";
import { sectionBySlug } from "@/lib/admin/core/sections";
import type { Sp } from "@/lib/admin/loader";

export default function AdminSectionPage({ params, searchParams }: { params: Promise<{ section: string }>; searchParams: Promise<Sp> }) {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-slate-600">Loading...</div>}>
      <AdminSectionContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}
async function AdminSectionContent({ params, searchParams }: { params: Promise<{ section: string }>; searchParams: Promise<Sp> }) {
  const { section } = await params;
  const s = sectionBySlug(section);
  if (!s) notFound();
  if (s.id === "dashboard") redirect("/admin");
  return <SectionView slug={section} searchParams={searchParams} />;
}
