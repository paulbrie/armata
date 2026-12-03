import { BaseApiClient, type Fetcher } from "@/services/client/base-api-client";
import {
  CreateTrainingRequestSchema,
  NetworkResponseSchema,
  NetworksResponseSchema,
  RenameNetworkRequestSchema,
  TrainingActionRequestSchema,
  TrainingActionResponseSchema,
  TrainingResponseSchema,
  TrainingsResponseSchema,
  type CreateTrainingRequest,
  type NetworkResponse,
  type NetworksResponse,
  type RenameNetworkRequest,
  type TrainingActionRequest,
  type TrainingActionResponse,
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
