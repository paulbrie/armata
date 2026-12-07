import { z } from "zod";
import {
  CreateTrainingInputSchema,
  ExposedNetworkSchema,
  ExposeNetworkInputSchema,
  PublicNetworkSchema,
  PublicTrainingSchema,
  RenameNetworkInputSchema,
  TrainingActionSchema,
  TrainingReportSchema,
  TrainingRunSchema,
  TrainingStatusSchema,
} from "@/schemas/entities/tnn";

/** GET /api/trainings */
export const TrainingsResponseSchema = z.object({
  trainings: z.array(PublicTrainingSchema),
  /** #456: whether this server plays trainings (SERVER_TRAINING); off, only a browser tab does */
  serverTraining: z.boolean().default(true),
});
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

/** PUT /api/networks/:id/exposed */
export const ExposeNetworkRequestSchema = ExposeNetworkInputSchema;
export type ExposeNetworkRequest = z.input<typeof ExposeNetworkRequestSchema>;

/** GET /api/public/networks (anyone): the networks their owners expose; GET /api/public/networks/:id: NetworkFileSchema */
export const ExposedNetworksResponseSchema = z.object({ networks: z.array(ExposedNetworkSchema) });
export type ExposedNetworksResponse = z.output<typeof ExposedNetworksResponseSchema>;

/** POST /api/trainings/:id/claim: this browser tab plays the training (a browser one, queued or let go) */
export const ClaimTrainingResponseSchema = z.object({ training: PublicTrainingSchema, run: TrainingRunSchema });
export type ClaimTrainingResponse = z.output<typeof ClaimTrainingResponseSchema>;

/** POST /api/trainings/:id/run: the tab's reports under its lease; answers the status (null: deleted) */
export const TrainingReportRequestSchema = TrainingReportSchema;
export type TrainingReportRequest = z.input<typeof TrainingReportRequestSchema>;

export const TrainingReportResponseSchema = z.object({ status: TrainingStatusSchema.nullable(), leaseUntil: z.iso.datetime({ offset: true }).nullable() });
export type TrainingReportResponse = z.output<typeof TrainingReportResponseSchema>;

/** GET /api/lab/maps/:seed: a map's tick-0 state, made by the server's `armata` command line, for the browser's engine */
export const LabMapResponseSchema = z.object({
  map: z.object({
    key: z.string(),
    side: z.string(),
    player: z.string(),
    /** the scenario (JSON text, a few MB), the replay so far (JSON text) and its tick: Battle.resume's arguments */
    scenario: z.string(),
    replay: z.string(),
    tick: z.number().int(),
    /** the player's briefing (BriefingSchema) */
    briefing: z.unknown(),
    /** a duel's map (#416, ?duel=1): the other side's seat (no built-in AI plays it) */
    rival: z.object({ side: z.string(), player: z.string(), briefing: z.unknown() }).optional(),
  }),
});
export type LabMapResponse = z.output<typeof LabMapResponseSchema>;
