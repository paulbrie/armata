/**
 * Creates a user (or, with --reset, sets an existing user's password).
 *
 *   npm run user:create -- --email admin@example.com --password 'a long password' --role admin
 *   npm run user:create -- --email admin@example.com --password 'a new long password' --reset
 *
 * Runs with `--conditions=react-server` so the services' `import "server-only"` resolves.
 */
import { parseArgs } from "node:util";
import { z } from "zod";
import { RoleSchema } from "@/schemas/common/roles";
import { createUser, findUserByEmail, setUserPassword } from "@/services/server/usersService";
import { ConflictError } from "@/lib/errors";

const ArgsSchema = z.object({
  email: z.string({ error: "--email is required" }),
  password: z.string({ error: "--password is required" }),
  role: RoleSchema.default("user"),
  reset: z.boolean().default(false),
});

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      email: { type: "string" },
      password: { type: "string" },
      role: { type: "string" },
      reset: { type: "boolean" },
    },
  });
  const args = ArgsSchema.parse(values);

  try {
    const user = await createUser({ email: args.email, password: args.password, role: args.role });
    console.log(`created ${user.role} ${user.email} (${user.id})`);
  } catch (error) {
    if (!(error instanceof ConflictError) || !args.reset) throw error;
    const existing = await findUserByEmail(args.email);
    if (!existing) throw error;
    const user = await setUserPassword(existing.id, args.password);
    console.log(`reset the password of ${user.email} (${user.id})`);
  }
}

main()
  .then(() => process.exit(0))
  .catch((error: unknown) => {
    console.error(error instanceof z.ZodError ? z.prettifyError(error) : error instanceof Error ? error.message : error);
    process.exit(1);
  });
