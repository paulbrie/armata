import { BaseApiClient, type Fetcher } from "@/services/client/base-api-client";
import {
  BattleReviewResponseSchema,
  BattlesResponseSchema,
  DecisionDetailResponseSchema,
  type BattleReviewResponse,
  type BattlesResponse,
  type DecisionDetailResponse,
} from "@/schemas/api/battles";

/** #457, the battles' review. */
export class BattlesApiClient extends BaseApiClient {
  constructor(fetcher?: Fetcher, basePath?: string) {
    super("/api/battles", fetcher, basePath);
  }

  /** newest first; `agent`: one AI's; `before`: the page after the battle that started then */
  list(query: { agent?: string | null; before?: string | null } = {}): Promise<BattlesResponse> {
    const params = new URLSearchParams();
    if (query.agent) params.set("agent", query.agent);
    if (query.before) params.set("before", query.before);
    const search = params.size ? `?${params}` : "";
    return this.get(search, BattlesResponseSchema);
  }

  review(id: string): Promise<BattleReviewResponse> {
    return this.get(`/${encodeURIComponent(id)}`, BattleReviewResponseSchema);
  }

  decision(id: string, decisionId: number): Promise<DecisionDetailResponse> {
    return this.get(`/${encodeURIComponent(id)}/decisions/${decisionId}`, DecisionDetailResponseSchema);
  }
}

export const battlesApiClient = new BattlesApiClient();
