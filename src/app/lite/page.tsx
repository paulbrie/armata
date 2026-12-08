import type { Metadata } from "next";
import { LiteView } from "@/components/lite/lite-view";

export const metadata: Metadata = { title: "Lite" };

// Access: signed-in users (routes-control.ts). Everything runs in the browser: the simulator, the training (a Web
// Worker) and the 3D view; the networks stay in the browser's storage or a file (#469).
export default function LitePage() {
  return <LiteView />;
}
