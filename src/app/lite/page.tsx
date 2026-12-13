import { redirect } from "next/navigation";

// #733: /lite is /training now. Old links and bookmarks land there.
export default function LitePage() {
  redirect("/training");
}
