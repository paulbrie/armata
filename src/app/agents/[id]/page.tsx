import { Suspense } from "react";
import type { Metadata } from "next";
import { AgentLogView } from "@/components/agents/agent-log-view";

export const metadata: Metadata = { title: "Agent" };

// Access: signed-in users (routes-control.ts); the owner or an admin (the API checks). A static shell: the agent and
// its log load client-side into $agentLog (#448).
export default function AgentPage() {
  return (
    <Suspense>
      <AgentLogView />
    </Suspense>
  );
}
