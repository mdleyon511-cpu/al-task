import { connection } from "next/server";
export const instant = false;
import { AdminSupportListPage } from "@/components/support/pages";
export const metadata = { title: "Support Tickets — AL Task Admin" };
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) { await connection(); return <AdminSupportListPage searchParams={searchParams} />; }
