export const instant = false;
import { SupportListPage, supportMetadata } from "@/components/support/pages";
export const metadata = supportMetadata;
export default function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) { return <SupportListPage mode="advertiser" searchParams={searchParams} />; }
