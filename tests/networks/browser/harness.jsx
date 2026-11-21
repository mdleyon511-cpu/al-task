import { createRoot } from "react-dom/client";
import { AddAccountView } from "@/components/networks/AddAccountView";
import { NETWORKS } from "@/lib/networks/core/catalog";
import { buildEntries, computeStats, toDto } from "@/lib/networks/core/model";

const nets = NETWORKS.map((n, i) => ({ id: `net-${i + 1}`, slug: n.slug, name: n.name, isEnabled: true, minPublicPosts: 3 }));
const T = "2026-11-10T10:00:00Z";
const acc = (slug, status, extra = {}) => ({ id: `acc-${slug}`, networkId: nets.find((n) => n.slug === slug).id, username: `${slug}_user`, url: null, status, verifiedAt: null, unlinkedAt: null, createdAt: T, updatedAt: T, ...extra });
const entries = buildEntries(nets, [acc("instagram", "verified"), acc("github", "pending"), acc("reddit", "rejected")], []);
createRoot(document.getElementById("root")).render(<AddAccountView entries={entries.map(toDto)} stats={computeStats(entries)} loadError={null} />);
window.__harnessReady = true;
