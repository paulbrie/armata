import type { Metadata } from "next";
import { Barlow_Condensed } from "next/font/google";
import { HomeView } from "@/components/home/home-view";

// armata.game's display face (#429): tall condensed capitals
const display = Barlow_Condensed({ variable: "--font-display", subsets: ["latin"], weight: ["500", "600"] });

export const metadata: Metadata = {
  title: { absolute: "Armata arena: how small can a commander be?" },
  description:
    "An arena in Armata's real-time battles: tiny nets of a few hundred weights, teams of them, leading language models and trained open models, against the same enemy on the same maps.",
};

export default function HomePage() {
  return <HomeView fontClassName={display.variable} />;
}
