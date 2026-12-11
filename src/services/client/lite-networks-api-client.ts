import { BaseApiClient, type Fetcher } from "@/services/client/base-api-client";
import {
  ExposedLiteNetworksResponseSchema,
  HomeLiteNetworksResponseSchema,
  HomeLiteSaveResponseSchema,
  LiteNetworkResponseSchema,
  LiteNetworkSummaryResponseSchema,
  LiteNetworksResponseSchema,
  TrainingBattlesResponseSchema,
  type ExposedLiteNetworksResponse,
  type HomeLiteNetworksResponse,
  type HomeLiteSaveResponse,
  type LiteNetworkResponse,
  type LiteNetworkSummary,
  type TrainingBattlesResponse,
} from "@/schemas/api/lite";
import { OkResponseSchema, type OkResponse } from "@/schemas/api/common";
import type { LiteSave } from "@/schemas/entities/lite";
import { LabMapResponseSchema, type LabMapResponse } from "@/schemas/api/tnn";

/** /lite's networks saved on the server (the signed-in user's). */
export class LiteNetworksApiClient extends BaseApiClient {
  constructor(fetcher?: Fetcher, basePath?: string) {
    super("/api/lite/networks", fetcher, basePath);
  }

  list(): Promise<{ networks: LiteNetworkSummary[] }> {
    return this.get("", LiteNetworksResponseSchema);
  }

  /** the save goes as the page holds it (the server checks it as Import does) */
  save(name: string, save: LiteSave): Promise<{ network: LiteNetworkSummary }> {
    return this.post("", LiteNetworkSummaryResponseSchema, { name, save });
  }

  load(id: string): Promise<LiteNetworkResponse> {
    return this.get(`/${encodeURIComponent(id)}`, LiteNetworkResponseSchema);
  }

  remove(id: string): Promise<OkResponse> {
    return this.delete(`/${encodeURIComponent(id)}`, OkResponseSchema);
  }

  /** #667 (admins): show this save on the home page's battle, or stop */
  setHome(id: string, home: boolean): Promise<{ network: LiteNetworkSummary }> {
    return this.put(`/${encodeURIComponent(id)}/home`, LiteNetworkSummaryResponseSchema, { home });
  }

  /** show this save on /networks (anyone can download it), or take it off */
  setExposed(id: string, exposed: boolean): Promise<{ network: LiteNetworkSummary }> {
    return this.put(`/${encodeURIComponent(id)}/exposed`, LiteNetworkSummaryResponseSchema, { exposed });
  }
}

export const liteNetworksApiClient = new LiteNetworksApiClient();

/** #667, anyone: the saves the home page's battle picks its sides from (none: plain rules), and one's networks (#669). */
export class HomeLiteApiClient extends BaseApiClient {
  constructor(fetcher?: Fetcher, basePath?: string) {
    super("/api/public/lite", fetcher, basePath);
  }

  home(): Promise<HomeLiteNetworksResponse> {
    return this.get("/home", HomeLiteNetworksResponseSchema);
  }

  homeSave(id: string): Promise<HomeLiteSaveResponse> {
    return this.get(`/home/${encodeURIComponent(id)}`, HomeLiteSaveResponseSchema);
  }
}

export const homeLiteApiClient = new HomeLiteApiClient();

/** Where anyone downloads a battlegroup shown on /networks (its save: /training's Import reads it). */
export const exposedLiteFilePath = (id: string) => `/api/public/lite/networks/${encodeURIComponent(id)}`;

/** Anyone: the battlegroups their owners show on /networks (no networks; each one's file at `exposedLiteFilePath`). */
export class ExposedLiteApiClient extends BaseApiClient {
  constructor(fetcher?: Fetcher, basePath?: string) {
    super("/api/public/lite/networks", fetcher, basePath);
  }

  list(): Promise<ExposedLiteNetworksResponse> {
    return this.get("", ExposedLiteNetworksResponseSchema);
  }
}

export const exposedLiteApiClient = new ExposedLiteApiClient();

/** #733: the home page's battle's maps (public: only its seeds). */
export class HomeMapsApiClient extends BaseApiClient {
  constructor(fetcher?: Fetcher, basePath?: string) {
    super("/api/public/maps", fetcher, basePath);
  }

  map(seed: number, duel: boolean, size: string): Promise<LabMapResponse> {
    const params = new URLSearchParams();
    if (duel) params.set("duel", "1");
    if (size !== "small") params.set("size", size);
    const query = params.toString();
    return this.get(`/${seed}${query ? `?${query}` : ""}`, LabMapResponseSchema);
  }
}

export const homeMapsApiClient = new HomeMapsApiClient();

/** Training battles: a tab's latest added to its person's count, and everyone's total (anyone: the home page's). */
export class TrainingBattlesApiClient extends BaseApiClient {
  constructor(fetcher?: Fetcher, basePath?: string) {
    super("/api", fetcher, basePath);
  }

  add(battles: number): Promise<OkResponse> {
    return this.post("/lite/battles", OkResponseSchema, { battles });
  }

  total(): Promise<TrainingBattlesResponse> {
    return this.get("/public/training-battles", TrainingBattlesResponseSchema);
  }
}

/** (its reports kept alive: the last one goes as the page closes) */
export const trainingBattlesApiClient = new TrainingBattlesApiClient((input, init) => fetch(input, { ...init, keepalive: true }));
