import { redirect } from "next/navigation";

// #733: /lite is /training now (Armata Sim; Lite Sim at /training/lite). Old links and bookmarks land there.
export default function LitePage() {
  redirect("/training");
}
