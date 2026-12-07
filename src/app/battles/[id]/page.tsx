import { Suspense } from "react";
import type { Metadata } from "next";
import { BattleReviewView } from "@/components/battles/battle-review-view";

export const metadata: Metadata = { title: "Battle" };

// Access: signed-in users (routes-control.ts); the agent's owner or an admin (the API checks). A static shell: the
// battle and its decisions load client-side into $battleReview (#457).
export default function BattlePage() {
  return (
    <Suspense>
      <BattleReviewView />
    </Suspense>
  );
}
