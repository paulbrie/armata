import type { Metadata } from "next";
import { ArmoryView } from "@/components/armory/armory-view";

export const metadata: Metadata = { title: "Armory" };

// Access: signed-in users (routes-control.ts). Armata's catalogue loads client-side into $armory (#733).
export default function ArmoryPage() {
  return <ArmoryView />;
}
