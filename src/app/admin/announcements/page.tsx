import { connection } from 'next/server';
export const instant = false;
import { AdminAnnouncementListPage } from "@/components/notifications/pages";
export const metadata = { title: "Announcements — AL Task Admin" };
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) { await connection(); return <AdminAnnouncementListPage searchParams={searchParams} />; }
