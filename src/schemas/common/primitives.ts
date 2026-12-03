import { z } from "zod";

/** Trimmed and lower-cased before validation, so lookups and the unique index agree. */
export const EmailSchema = z
  .string({ error: "Email is required" })
  .trim()
  .toLowerCase()
  .max(254, { error: "Email is too long" })
  .pipe(z.email({ error: "Enter a valid email address" }));

const utf8Length = (value: string): number => new TextEncoder().encode(value).length;

/** A new password: bcrypt only reads the first 72 bytes, so longer ones are refused rather than truncated. */
export const NewPasswordSchema = z
  .string({ error: "Password is required" })
  .min(10, { error: "Use at least 10 characters" })
  .refine((value) => utf8Length(value) <= 72, { error: "Password is too long (72 bytes max)" });

/** A password being checked: no policy hints, just bounds. */
export const PasswordInputSchema = z
  .string({ error: "Password is required" })
  .min(1, { error: "Password is required" })
  .max(256, { error: "Password is too long" });

export const UuidSchema = z.uuid();

export const IsoDateTimeSchema = z.iso.datetime({ offset: true });
