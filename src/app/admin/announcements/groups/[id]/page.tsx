import { connection } from 'next/server';
export const instant = false;
import { notFound } from "next/navigation";
import { AdminGroupDetailPage } from "@/components/notifications/pages";
import { isUuid } from "@/lib/common/core/flow";
export const metadata = { title: "User group — AL Task Admin" };
export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) { await connection(); const { id } = await params; if (!isUuid(id)) notFound(); return <AdminGroupDetailPage id={id.toLowerCase()} searchParams={searchParams} />; }
