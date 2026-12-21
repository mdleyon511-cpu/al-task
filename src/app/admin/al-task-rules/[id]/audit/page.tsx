import { connection } from "next/server";
export const instant = false;
import { notFound } from "next/navigation";
import { AdminRuleAuditPage } from "@/components/content/pages";
import { isUuid } from "@/lib/common/core/flow";
export const metadata = { title: "Rule audit history — AL Task Admin" };
export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  return <AdminRuleAuditPage id={id.toLowerCase()} searchParams={searchParams} />;
}
