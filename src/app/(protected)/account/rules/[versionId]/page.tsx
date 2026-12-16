import { connection } from 'next/server';
export const instant = false;
import { notFound } from "next/navigation";
import { RuleVersionPage, rulesMetadata } from "@/components/content/pages";
import { isUuid } from "@/lib/common/core/flow";
export const metadata = rulesMetadata;
export default async function Page({ params }: { params: Promise<{ versionId: string }> }) { await connection(); const { versionId } = await params; if (!isUuid(versionId)) notFound(); return <RuleVersionPage id={versionId.toLowerCase()} />; }
