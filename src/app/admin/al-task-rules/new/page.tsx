import { connection } from 'next/server';
export const instant = false;
import { AdminRuleNewPage } from "@/components/content/pages";
export const metadata = { title: "New rule set — AL Task Admin" };
export default async function Page() { await connection(); return <AdminRuleNewPage />; }
