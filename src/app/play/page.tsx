import type { Metadata } from "next";
import { env } from "@/lib/env";
import { PlayView } from "@/components/play/play-view";

export const metadata: Metadata = { title: "Play" };

// Access: signed-in users (routes-control.ts). The game's address is static config, read at build time.
export default function PlayPage() {
  return <PlayView siteUrl={env.ARMATA_SITE_URL} />;
}
