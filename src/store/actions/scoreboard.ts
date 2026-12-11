import { $home } from "@/store/subjects";
import { handleScoreboardFailed, handleScoreboardLoaded, handleScoreboardLoading } from "@/store/handlers/scoreboard";
import { scoreboardApiClient } from "@/services/client/scoreboard-api-client";

/** #868: reads the hero's scoreboard (once at a time; again later for fresh numbers). */
export async function loadScoreboard(): Promise<void> {
  if ($home.getValue().scoreboard.status === "loading") return;
  handleScoreboardLoading();
  try {
    handleScoreboardLoaded(await scoreboardApiClient.board());
  } catch {
    handleScoreboardFailed();
  }
}
