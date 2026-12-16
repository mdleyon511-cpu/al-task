import { connection } from 'next/server';
export const instant = false;
import { RulesPage, rulesMetadata } from "@/components/content/pages";
export const metadata = rulesMetadata;
export default async function Page() { await connection(); return <RulesPage />; }
