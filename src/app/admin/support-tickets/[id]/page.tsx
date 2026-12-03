import { connection } from "next/server";
export const instant = false;
import { notFound } from "next/navigation";
import { AdminSupportDetailPage } from "@/components/support/pages";
import { isUuid } from "@/lib/common/core/flow";
export const metadata = { title: "Support ticket — AL Task Admin" };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { const { id } = await params; if (!isUuid(id)) notFound(); return <AdminSupportDetailPage id={id.toLowerCase()} />; }
