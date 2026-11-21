import { Suspense } from "react";
import { AddAccountView } from "@/components/networks/AddAccountView";
import { PageSkeleton } from "@/components/dashboard/parts";
import { requireMode } from "@/lib/dashboard/access";
import { loadNetworkAccounts } from "@/lib/networks/core/data";
import { buildEntries, computeStats, toDto } from "@/lib/networks/core/model";

export const metadata = { title: "Add Account — AL Task" };

export default function AccountsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Accounts />
    </Suspense>
  );
}

async function Accounts() {
  // Re-validated here as well (layouts are not re-run on every client navigation). The user id comes from the session.
  const { db, userId } = await requireMode("worker", "/worker/accounts");
  const d = await loadNetworkAccounts(db, userId);
  const failed = d.networks.status === "error" || d.accounts.status === "error";
  // Never show invented numbers: when the account list could not be read, the page says so instead of "0 linked".
  const entries = buildEntries(
    d.networks.status === "ok" ? d.networks.data : [],
    d.accounts.status === "ok" ? d.accounts.data : [],
    d.events.status === "ok" ? d.events.data : [],
  );
  const loadError = d.networks.status === "error" ? d.networks.message : d.accounts.status === "error" ? d.accounts.message : null;
  return <AddAccountView entries={entries.map(toDto)} stats={failed ? null : computeStats(entries)} loadError={loadError} />;
}
