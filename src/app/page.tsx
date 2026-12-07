import type { Metadata } from "next";
import { HomeView } from "@/components/home/home-view";

export const metadata: Metadata = {
  title: { absolute: "Armata arena: how small can a commander be?" },
  description:
    "An arena in Armata's real-time battles: tiny nets of a few hundred weights, teams of them, leading language models and trained open models, against the same enemy on the same maps.",
};

export default function HomePage() {
  return <HomeView />;
}
