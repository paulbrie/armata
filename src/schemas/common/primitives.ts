import { z } from "zod";

/** Small shapes every schema shares: an email, an id, a date and time. */

/** Trimmed and lower-cased before validation, so lookups and the unique index agree. */
export const EmailSchema = z
  .string({ error: "Email is required" })
  .trim()
  .toLowerCase()
  .max(254, { error: "Email is too long" })
  .pipe(z.email({ error: "Enter a valid email address" }));

export const UuidSchema = z.uuid();

export const IsoDateTimeSchema = z.iso.datetime({ offset: true });
