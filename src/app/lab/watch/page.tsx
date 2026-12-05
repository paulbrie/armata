import type { Metadata } from "next";
import { WatchView } from "@/components/lab/watch-view";

export const metadata: Metadata = { title: "Watch a game · Lab" };

// Access: signed-in users (routes-control.ts); the networks load client-side into $lab.
export default function LabWatchPage() {
  return <WatchView />;
}
