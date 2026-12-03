import type { Metadata } from "next";
import { AgentsView } from "@/components/agents/agents-view";

export const metadata: Metadata = { title: "Agents" };

// Access: signed-in users (routes-control.ts); the list loads client-side into $agents.
export default function AgentsPage() {
  return <AgentsView />;
}
