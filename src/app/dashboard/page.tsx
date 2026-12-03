import type { Metadata } from "next";
import { DashboardView } from "@/components/dashboard/dashboard-view";

export const metadata: Metadata = { title: "Dashboard" };

// Access is enforced by src/proxy.ts (routes-control.ts: signed-in users only); the user comes from the store.
export default function DashboardPage() {
  return <DashboardView />;
}
