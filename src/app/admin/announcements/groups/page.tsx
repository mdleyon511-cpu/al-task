import { connection } from 'next/server';
export const instant = false;
import { AdminGroupsPage } from "@/components/notifications/pages";
export const metadata = { title: "User groups — AL Task Admin" };
export default async function Page() { await connection(); return <AdminGroupsPage />; }
