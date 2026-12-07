/**
 * Opens a session for an account and prints its cookie value (#434: with Google the only way in, this is how the
 * Playwright smoke signs its test account in: e2e/global-setup.ts). The account is authorised first (as
 * `npm run user:create` would). It writes to the database directly: whoever can run it can already do anything there.
 *
 *   npm run session:create -- --email e2e@example.com [--hours 1]
 *
 * Runs with `--conditions=react-server` so the services' `import "server-only"` resolves.
 */
import { parseArgs } from "node:util";
import { z } from "zod";
import { createUser } from "@/services/server/usersService";
import { createSession } from "@/services/server/sessionsService";

const ArgsSchema = z.object({
  email: z.string({ error: "--email is required" }),
  hours: z.coerce.number().positive().max(24 * 7).default(1),
});

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { email: { type: "string" }, hours: { type: "string" } } });
  const args = ArgsSchema.parse(values);
  const { user } = await createUser({ email: args.email });
  const { token } = await createSession(user.id, Math.round(args.hours * 3600), "command-line");
  // the token alone on stdout (the caller reads it); the rest on stderr
  console.error(`a ${args.hours} h session for ${user.email} (${user.id})`);
  console.log(token);
}

main()
  .then(() => process.exit(0))
  .catch((error: unknown) => {
    console.error(error instanceof z.ZodError ? z.prettifyError(error) : error instanceof Error ? error.message : error);
    process.exit(1);
  });
