import { connection } from 'next/server';
export const instant = false;
import { HelpHomePage, helpMetadata } from "@/components/content/pages";
export const metadata = helpMetadata;
export default async function Page() { await connection(); return <HelpHomePage />; }
