import type { Metadata } from "next";
import { LabView } from "@/components/lab/lab-view";

export const metadata: Metadata = { title: "Lab" };

// Access: signed-in users (routes-control.ts); trainings and networks load client-side into $lab.
export default function LabPage() {
  return <LabView />;
}
