import { connection } from 'next/server';
export const instant = false;
import { AdminGuideNewPage } from "@/components/content/pages";
export const metadata = { title: "New guide — AL Task Admin" };
export default async function Page() { await connection(); return <AdminGuideNewPage />; }
