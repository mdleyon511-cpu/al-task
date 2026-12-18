import { connection } from 'next/server';
export const instant = false;
import { HelpGuidesPage, helpMetadata } from "@/components/content/pages";
export const metadata = helpMetadata;
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) { await connection(); return <HelpGuidesPage searchParams={searchParams} />; }
