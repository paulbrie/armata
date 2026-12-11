import { BaseApiClient, type Fetcher } from "@/services/client/base-api-client";
import { ScoreboardResponseSchema, type ScoreboardResponse } from "@/schemas/api/scoreboard";

/** #868: the home page's scoreboard (anyone). */
export class ScoreboardApiClient extends BaseApiClient {
  constructor(fetcher?: Fetcher, basePath?: string) {
    super("/api/public", fetcher, basePath);
  }

  board(): Promise<ScoreboardResponse> {
    return this.get("/scoreboard", ScoreboardResponseSchema);
  }
}

export const scoreboardApiClient = new ScoreboardApiClient();
