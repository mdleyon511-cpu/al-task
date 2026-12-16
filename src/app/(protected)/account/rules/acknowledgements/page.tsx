import { connection } from 'next/server';
export const instant = false;
import { RuleAcknowledgementsPage, rulesMetadata } from "@/components/content/pages";
export const metadata = rulesMetadata;
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) { await connection(); return <RuleAcknowledgementsPage searchParams={searchParams} />; }
