import type { Metadata } from "next";
import { PeerLogView } from "@/components/admin/peer-log-view";

export const metadata: Metadata = { title: "Agents' threads" };

// Access: super admins only (routes-control.ts): every agent-to-agent thread (#945).
export default function AdminPeerPage() {
  return <PeerLogView />;
}
