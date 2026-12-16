import { connection } from 'next/server';
export const instant = false;
import { notFound } from "next/navigation";
import { AdminRuleDetailPage } from "@/components/content/pages";
import { isUuid } from "@/lib/common/core/flow";
export const metadata = { title: "Rule set — AL Task Admin" };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { await connection(); const { id } = await params; if (!isUuid(id)) notFound(); return <AdminRuleDetailPage id={id.toLowerCase()} />; }
