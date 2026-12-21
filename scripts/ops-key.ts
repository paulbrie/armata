import { createOpsKey, listOpsKeys, revokeOpsKey } from "@/services/server/opsKeysService";
import { AppError } from "@/lib/errors";

async function main() {
  const [command, name, extra] = process.argv.slice(2);
  if (command === "list" && !name) console.table(await listOpsKeys());
  else if (command === "create" && name && !extra) console.log("Ops key (shown once)", await createOpsKey(name));
  else if (command === "revoke" && name && !extra) await revokeOpsKey(name);
  else throw new Error();
}

main().then(() => process.exit(0), (error) => {
  console.error(error instanceof AppError ? error.message : "Check DATABASE_URL, migrations and usage: npm run ops:key -- create <name> | revoke <name> | list");
  process.exit(1);
});
