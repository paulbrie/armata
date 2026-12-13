import { redirect } from "next/navigation";

// #945: Lite Sim is gone (one simulator, Armata's engine): its old links and bookmarks land on /training.
export default function LiteSimTrainingPage() {
  redirect("/training");
}
