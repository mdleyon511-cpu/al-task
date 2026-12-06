import { connection } from 'next/server';
export const instant = false;
import { AdminAnnouncementNewPage } from "@/components/notifications/pages";
export const metadata = { title: "New announcement — AL Task Admin" };
export default async function Page() { await connection(); return <AdminAnnouncementNewPage />; }
