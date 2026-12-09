import type { Metadata } from "next";
import { LiteView } from "@/components/lite/lite-view";

export const metadata: Metadata = { title: "Training · Armata Sim" };

// Access: signed-in users (routes-control.ts). Everything runs in the browser: the battles (Armata's engine, in Web
// Workers), the training and the networks, kept in the browser's storage, a file or a save on the server (#469, #733).
export default function TrainingPage() {
  return <LiteView sim="armata" />;
}
