import { z } from "zod";

/** "" (served at the root) or "/segment[/segment…]" without a trailing slash. */
export const BasePathSchema = z
  .string()
  .regex(/^(\/[A-Za-z0-9._~-]+)*$/, { error: 'Base path must be "" or like "/projects/<slug>"' });
