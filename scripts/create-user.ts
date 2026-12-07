/**
 * Authorises an account (#434: Google is the only way in; there are no passwords). A new email gets an approved
 * account its owner's first Google sign-in links; an existing one is approved now (and given --role when passed).
 * SUPER_ADMIN_EMAILS make themselves admins on sign-in; this is for anyone else, or before the first sign-in.
 *
 *   npm run user:create -- --email someone@example.com
 *   npm run user:create -- --email someone@example.com --role admin
 *
 * Runs with `--conditions=react-server` so the services' `import "server-only"` resolves.
 */
import { parseArgs } from "node:util";
import { z } from "zod";
import { RoleSchema } from "@/schemas/common/roles";
import { createUser } from "@/services/server/usersService";

const ArgsSchema = z.object({
  email: z.string({ error: "--email is required" }),
  role: RoleSchema.optional(),
});

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { email: { type: "string" }, role: { type: "string" } } });
  const args = ArgsSchema.parse(values);
  const { user, created } = await createUser({ email: args.email, role: args.role });
  console.log(`${created ? "created" : "authorised"} ${user.role} ${user.email} (${user.id}): they sign in with Google`);
}

main()
  .then(() => process.exit(0))
  .catch((error: unknown) => {
    console.error(error instanceof z.ZodError ? z.prettifyError(error) : error instanceof Error ? error.message : error);
    process.exit(1);
  });
