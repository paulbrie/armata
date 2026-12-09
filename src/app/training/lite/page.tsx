import type { Metadata } from "next";
import { LiteView } from "@/components/lite/lite-view";

export const metadata: Metadata = { title: "Training · Lite Sim" };

// Access: signed-in users (routes-control.ts). Lite Sim (#733): Armata's battles distilled, in the browser's Web
// Workers, to try a training quickly before it runs on Armata's engine (/training).
export default function LiteSimTrainingPage() {
  return <LiteView sim="lite" />;
}
