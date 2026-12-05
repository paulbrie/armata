import { BaseApiClient, type Fetcher } from "@/services/client/base-api-client";
import {
  ClaimTrainingResponseSchema,
  CreateTrainingRequestSchema,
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

  /** `difficulty`: the built-in AI's level (absent: easy) */
  map(seed: string, difficulty?: string): Promise<LabMapResponse> {
    const query = difficulty && difficulty !== "easy" ? `?difficulty=${encodeURIComponent(difficulty)}` : "";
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
}

export const trainingsApiClient = new TrainingsApiClient();
export const networksApiClient = new NetworksApiClient();
export const labMapsApiClient = new LabMapsApiClient();
