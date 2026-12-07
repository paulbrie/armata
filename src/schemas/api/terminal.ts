import { z } from "zod";

/** The admins' web terminal (#428): shells on the server, in the browser. */

export const TerminalSizeSchema = z.object({
  cols: z.number().int().min(20).max(400),
  rows: z.number().int().min(5).max(200),
});
export type TerminalSize = z.output<typeof TerminalSizeSchema>;

export const TerminalInfoSchema = z.object({
  id: z.uuid(),
  startedAt: z.iso.datetime(),
  ended: z.boolean(),
  exitCode: z.number().int().nullable(),
});
export type TerminalInfo = z.output<typeof TerminalInfoSchema>;

/** GET /api/admin/terminal: whether this server has the terminal on, and the admin's shells */
export const TerminalsResponseSchema = z.object({ enabled: z.boolean(), terminals: z.array(TerminalInfoSchema) });
export type TerminalsResponse = z.output<typeof TerminalsResponseSchema>;

/** POST /api/admin/terminal: a new shell, of the browser terminal's size */
export const OpenTerminalRequestSchema = TerminalSizeSchema;
export type OpenTerminalRequest = z.input<typeof OpenTerminalRequestSchema>;
export const OpenTerminalResponseSchema = z.object({ terminal: TerminalInfoSchema });
export type OpenTerminalResponse = z.output<typeof OpenTerminalResponseSchema>;

/** GET /api/admin/terminal/:id/output?after=N (long-poll) */
export const TerminalOutputQuerySchema = z.object({ after: z.coerce.number().int().min(0).default(0) });
export const TerminalOutputResponseSchema = z.object({
  /** the bytes after `after`, base64 */
  data: z.string(),
  next: z.number().int().min(0),
  ended: z.boolean(),
  exitCode: z.number().int().nullable(),
});
export type TerminalOutputResponse = z.output<typeof TerminalOutputResponseSchema>;

/** POST /api/admin/terminal/:id/input: keys, as the terminal sends them */
export const TerminalInputRequestSchema = z.object({ data: z.string().min(1).max(64 * 1024) });
export type TerminalInputRequest = z.input<typeof TerminalInputRequestSchema>;

/** POST /api/admin/terminal/:id/resize */
export const ResizeTerminalRequestSchema = TerminalSizeSchema;
export type ResizeTerminalRequest = z.input<typeof ResizeTerminalRequestSchema>;
