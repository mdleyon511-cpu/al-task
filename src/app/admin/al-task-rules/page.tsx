import { connection } from 'next/server';
export const instant = false;
import { AdminRuleListPage } from "@/components/content/pages";
export const metadata = { title: "AL Task Rules — AL Task Admin" };
export default async function Page() { await connection(); return <AdminRuleListPage />; }
