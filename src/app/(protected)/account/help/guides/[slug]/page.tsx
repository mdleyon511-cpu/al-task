import { connection } from 'next/server';
export const instant = false;
import { notFound } from "next/navigation";
import { HelpGuideDetailPage, helpMetadata } from "@/components/content/pages";
import { isSlug } from "@/lib/content/core/model";
export const metadata = helpMetadata;
export default async function Page({ params }: { params: Promise<{ slug: string }> }) { await connection(); const { slug } = await params; if (!isSlug(slug)) notFound(); return <HelpGuideDetailPage slug={slug} />; }
