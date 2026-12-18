import { connection } from 'next/server';
export const instant = false;
import { AdminCategoriesPage } from "@/components/content/pages";
export const metadata = { title: "Guide categories — AL Task Admin" };
export default async function Page() { await connection(); return <AdminCategoriesPage />; }
