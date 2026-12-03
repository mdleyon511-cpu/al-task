export const instant = false;
import { notFound } from "next/navigation";
import { SupportDetailPage, supportMetadata } from "@/components/support/pages";
import { isUuid } from "@/lib/common/core/flow";
export const metadata = supportMetadata;
export default async function Page({ params }: { params: Promise<{ id: string }> }) { const { id } = await params; if (!isUuid(id)) notFound(); return <SupportDetailPage mode="advertiser" id={id.toLowerCase()} />; }
