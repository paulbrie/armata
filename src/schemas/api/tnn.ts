import { z } from "zod";
import {
  CreateTrainingInputSchema,
  PublicNetworkSchema,
  PublicTrainingSchema,
  RenameNetworkInputSchema,
  TrainingActionSchema,
} from "@/schemas/entities/tnn";

/** GET /api/trainings */
export const TrainingsResponseSchema = z.object({ trainings: z.array(PublicTrainingSchema) });
export type TrainingsResponse = z.output<typeof TrainingsResponseSchema>;

/** POST /api/trainings (the lab's form uses it with zodResolver too) */
export const CreateTrainingRequestSchema = CreateTrainingInputSchema;
export type CreateTrainingRequest = z.input<typeof CreateTrainingRequestSchema>;

/** POST /api/trainings, GET /api/trainings/:id */
export const TrainingResponseSchema = z.object({ training: PublicTrainingSchema });
export type TrainingResponse = z.output<typeof TrainingResponseSchema>;

/** POST /api/trainings/:id/actions: stop, resume, keep its best network */
export const TrainingActionRequestSchema = TrainingActionSchema;
export type TrainingActionRequest = z.input<typeof TrainingActionRequestSchema>;

export const TrainingActionResponseSchema = z.object({ training: PublicTrainingSchema, network: PublicNetworkSchema.nullable() });
export type TrainingActionResponse = z.output<typeof TrainingActionResponseSchema>;

/** GET /api/networks */
export const NetworksResponseSchema = z.object({ networks: z.array(PublicNetworkSchema) });
export type NetworksResponse = z.output<typeof NetworksResponseSchema>;

/** PATCH /api/networks/:id */
export const RenameNetworkRequestSchema = RenameNetworkInputSchema;
export type RenameNetworkRequest = z.input<typeof RenameNetworkRequestSchema>;

export const NetworkResponseSchema = z.object({ network: PublicNetworkSchema });
export type NetworkResponse = z.output<typeof NetworkResponseSchema>;
