import { createHash } from "node:crypto";

/** Free text cannot reliably distinguish X-Player credentials from battle or build IDs. */
export const redactCredentials = (text: string): string =>
  text.replace(/\b[0-9a-f]{32}\b/gi, (id) => "…" + createHash("sha256").update(id).digest("hex").slice(0, 6));
