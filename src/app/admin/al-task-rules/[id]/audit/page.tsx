import { connection } from 'next/server';
export const instant = false;
import { notFound } from 'next/navigation';
import { AdminRuleAuditPage } from '@/components/content/pages';
import { isUuid } from '@/lib/common/core/flow';
import { requireAdmin } from '@/lib/admin/server';
export const metadata = { title: "Rule audit history — AL Task Admin" };
export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  await requireAdmin('al-task-rules', `/admin/al-task-rules/${id}/audit`);
  return <AdminRuleAuditPage id={id.toLowerCase()} searchParams={searchParams} />;
}
