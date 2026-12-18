import { connection } from 'next/server';
export const instant = false;
import { NotificationPreferencesPage } from "@/components/notifications/pages";
export const metadata = { title: "Notification preferences — AL Task" };
export default async function Page() { await connection(); return <NotificationPreferencesPage />; }
