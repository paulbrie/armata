import type { Metadata } from "next";
import { NetworksView } from "@/components/networks/networks-view";

export const metadata: Metadata = { title: "Tiny nets" };

// Access: anyone (routes-control.ts); the exposed networks (and, signed in, yours) load client-side into $networks.
export default function NetworksPage() {
  return <NetworksView />;
}
