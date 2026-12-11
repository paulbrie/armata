import { z } from "zod";
import { EmailSchema, IsoDateTimeSchema } from "@/schemas/common/primitives";
import { ExamSchema } from "@/schemas/entities/tnn";

/**
 * Super admins (#441): every kept network as one file, to carry them to another server (this box's to production).
 * Its owner goes by email (ids differ from one server to another); where it came from (a training) stays behind.
 */
export const NETWORKS_EXPORT_FORMAT = "armata-tnn-networks";

export const TransferredNetworkSchema = z.object({
  ownerEmail: EmailSchema,
  name: z.string().trim().min(1).max(80),
  hidden: z.number().int().min(0).max(256),
  inputVersion: z.number().int().positive(),
  weights: z.array(z.number()).min(1).max(65_536),
  generation: z.number().int().nullable(),
  exam: ExamSchema.nullable(),
  exposedAt: IsoDateTimeSchema.nullable(),
  /** #914: /networks names its owner (files from before: no) */
  ownerNamed: z.boolean().optional(),
  createdAt: IsoDateTimeSchema,
});
export type TransferredNetwork = z.output<typeof TransferredNetworkSchema>;

/** GET /api/admin/networks (a file to download); POST /api/admin/networks takes it back */
export const NetworksExportSchema = z.object({
  format: z.literal(NETWORKS_EXPORT_FORMAT),
  formatVersion: z.literal(1),
  exportedAt: IsoDateTimeSchema,
  networks: z.array(TransferredNetworkSchema).max(10_000),
});
export type NetworksExport = z.output<typeof NetworksExportSchema>;

/**
 * POST /api/admin/networks: a file, or one part of it (#446). Request bodies pass through the proxy, which Next buffers
 * up to 10 MB (`proxyClientMaxBodySize`) and cuts beyond it, so the page sends a large file in parts (`importParts`):
 * at most this many networks and about this many bytes each. A network is at most ~1.6 MB of JSON, so any part fits.
 */
export const IMPORT_PART_MAX_NETWORKS = 500;
export const IMPORT_PART_MAX_BYTES = 4_000_000;
/** What the server takes at most (the proxy's buffer): a larger body would arrive cut. */
export const IMPORT_BODY_MAX_BYTES = 10 * 1024 * 1024;
export const NetworksImportRequestSchema = NetworksExportSchema.extend({
  networks: z.array(TransferredNetworkSchema).max(IMPORT_PART_MAX_NETWORKS),
});
export type NetworksImportRequest = z.output<typeof NetworksImportRequestSchema>;

/** POST /api/admin/networks: what the import did */
export const NetworksImportResponseSchema = z.object({
  /** new here */
  imported: z.number().int().nonnegative(),
  /** already here (same owner, name and creation time; or the importer's, from an import before its owner had an account): an import can run twice */
  skipped: z.number().int().nonnegative(),
  /** of the imported, the ones whose owner has no account here: given to the super admin who imported them */
  toImporter: z.number().int().nonnegative(),
});
export type NetworksImportResponse = z.output<typeof NetworksImportResponseSchema>;
