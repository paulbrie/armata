import { Suspense } from "react";
import type { Metadata } from "next";
import { BattlesView } from "@/components/battles/battles-view";

export const metadata: Metadata = { title: "Battles" };

// Access: signed-in users (routes-control.ts); their agents' battles (an admin: everyone's). A static shell: the list
// loads client-side into $battles (#457).
export default function BattlesPage() {
  return (
    <Suspense>
      <BattlesView />
    </Suspense>
  );
}
