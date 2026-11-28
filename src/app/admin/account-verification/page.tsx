import { Suspense } from "react";
import { SectionView } from "@/components/phase06/SectionView";
import type { Sp } from "@/lib/admin/loader";

export default function VerificationQueuePage({ searchParams }: { searchParams: Promise<Sp> }) {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-slate-600">Loading...</div>}>
      <VerificationQueueContent searchParams={searchParams} />
    </Suspense>
  );
}
async function VerificationQueueContent({ searchParams }: { searchParams: Promise<Sp> }) {
  return <SectionView slug="account-verification" searchParams={searchParams} />;
}
