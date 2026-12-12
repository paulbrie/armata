import { BaseApiClient, type Fetcher } from "@/services/client/base-api-client";
import {
  ClaimTrainingResponseSchema,
  CreateTrainingRequestSchema,
  ExposedNetworksResponseSchema,
  ExposeNetworkRequestSchema,
  LabMapResponseSchema,
  NetworkResponseSchema,
  NetworksResponseSchema,
  RenameNetworkRequestSchema,
  TrainingActionRequestSchema,
  TrainingActionResponseSchema,
  TrainingReportRequestSchema,
  TrainingReportResponseSchema,
  TrainingResponseSchema,
  TrainingsResponseSchema,
  type ClaimTrainingResponse,
  type CreateTrainingRequest,
  type ExposedNetworksResponse,
  type ExposeNetworkRequest,
  type LabMapResponse,
  type NetworkResponse,
  type NetworksResponse,
  type RenameNetworkRequest,
  type TrainingActionRequest,
  type TrainingActionResponse,
  type TrainingReportRequest,
  type TrainingReportResponse,
  type TrainingResponse,
  type TrainingsResponse,
} from "@/schemas/api/tnn";
import { OkResponseSchema, type OkResponse } from "@/schemas/api/common";
import { ModuleSourcesSchema, type ModuleSources } from "@/schemas/api/module-sources";

/** The lab's trainings: start, watch, stop, resume, keep a network, delete. */
export class TrainingsApiClient extends BaseApiClient {
  constructor(fetcher?: Fetcher, basePath?: string) {
    super("/api/trainings", fetcher, basePath);
  }

  list(): Promise<TrainingsResponse> {
    return this.get("", TrainingsResponseSchema);
  }

  get_(id: string): Promise<TrainingResponse> {
    return this.get(`/${encodeURIComponent(id)}`, TrainingResponseSchema);
  }

  create(input: CreateTrainingRequest): Promise<TrainingResponse> {
    return this.post("", TrainingResponseSchema, CreateTrainingRequestSchema.parse(input));
  }

  act(id: string, action: TrainingActionRequest): Promise<TrainingActionResponse> {
    return this.post(`/${encodeURIComponent(id)}/actions`, TrainingActionResponseSchema, TrainingActionRequestSchema.parse(action));
  }

  remove(id: string): Promise<OkResponse> {
    return this.delete(`/${encodeURIComponent(id)}`, OkResponseSchema);
  }

  /** This tab plays a browser training (the lab's runner). */
  claim(id: string): Promise<ClaimTrainingResponse> {
    return this.post(`/${encodeURIComponent(id)}/claim`, ClaimTrainingResponseSchema);
  }

  /** The playing tab's report, under its lease. */
  report(id: string, report: TrainingReportRequest): Promise<TrainingReportResponse> {
    return this.post(`/${encodeURIComponent(id)}/run`, TrainingReportResponseSchema, TrainingReportRequestSchema.parse(report));
  }
}

/** The maps a browser trains on (made by the server's command line). */
export class LabMapsApiClient extends BaseApiClient {
  constructor(fetcher?: Fetcher, basePath?: string) {
    super("/api/lab/maps", fetcher, basePath);
  }

  /** `difficulty`: the built-in AI's level (absent: easy); `duel` (#416): no built-in AI, both sides' seats; `size` (#733): absent, small */
  map(seed: string, difficulty?: string, duel = false, size?: string): Promise<LabMapResponse> {
    const params = new URLSearchParams();
    if (duel) params.set("duel", "1");
    else if (difficulty && difficulty !== "easy") params.set("difficulty", difficulty);
    if (size && size !== "small") params.set("size", size);
    const query = params.size ? `?${params.toString()}` : "";
    return this.get(`/${encodeURIComponent(seed)}${query}`, LabMapResponseSchema);
  }
}

/** The networks kept from trainings. */
export class NetworksApiClient extends BaseApiClient {
  constructor(fetcher?: Fetcher, basePath?: string) {
    super("/api/networks", fetcher, basePath);
  }

  list(): Promise<NetworksResponse> {
    return this.get("", NetworksResponseSchema);
  }

  rename(id: string, input: RenameNetworkRequest): Promise<NetworkResponse> {
    return this.patch(`/${encodeURIComponent(id)}`, NetworkResponseSchema, RenameNetworkRequestSchema.parse(input));
  }

  remove(id: string): Promise<OkResponse> {
    return this.delete(`/${encodeURIComponent(id)}`, OkResponseSchema);
  }

  /** On the public /networks page, or off it (#416). */
  expose(id: string, input: ExposeNetworkRequest): Promise<NetworkResponse> {
    return this.put(`/${encodeURIComponent(id)}/exposed`, NetworkResponseSchema, ExposeNetworkRequestSchema.parse(input));
  }
}

/** The public /networks page's list (anyone, #416); a network's file is a plain download link. */
export class ExposedNetworksApiClient extends BaseApiClient {
  constructor(fetcher?: Fetcher, basePath?: string) {
    super("/api/public/networks", fetcher, basePath);
  }

  list(): Promise<ExposedNetworksResponse> {
    return this.get("", ExposedNetworksResponseSchema);
  }
}

/** Where `npm run lab:build` puts the player module's source files, beside the module (public/, anyone). */
export const MODULE_SOURCES_PATH = "/tnn/armata-tnn.sources.json";

/** #932: the files the player module (/networks) is built from, a static file of the build's. */
export class ModuleSourcesApiClient extends BaseApiClient {
  constructor(fetcher?: Fetcher, basePath?: string) {
    super(MODULE_SOURCES_PATH, fetcher, basePath);
  }

  playerModule(): Promise<ModuleSources> {
    return this.get("", ModuleSourcesSchema);
  }
}

export const exposedNetworksApiClient = new ExposedNetworksApiClient();
export const moduleSourcesApiClient = new ModuleSourcesApiClient();
export const trainingsApiClient = new TrainingsApiClient();
export const networksApiClient = new NetworksApiClient();
export const labMapsApiClient = new LabMapsApiClient();
