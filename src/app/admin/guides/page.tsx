import { connection } from 'next/server';
export const instant = false;
import { AdminGuideListPage } from "@/components/content/pages";
export const metadata = { title: "Guides — AL Task Admin" };
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) { await connection(); return <AdminGuideListPage searchParams={searchParams} />; }
