import { connection } from 'next/server';
export const instant = false;
import { NotificationsPage, notificationsMetadata } from "@/components/notifications/pages";
export const metadata = notificationsMetadata;
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) { await connection(); return <NotificationsPage searchParams={searchParams} />; }
