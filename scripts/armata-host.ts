/**
 * Hosts a private Armata room for an agent, without a person at the game: the agent on Red, the built-in AI
 * on Blue, the battle started once the agent (the worker must be running: `npm run agent`) takes its seat.
 * The host stays to watch until Ctrl-C or --minutes, then leaves (which ends the battle).
 *
 *   npm run agent:host -- --agent <agent id>            seat that agent (its credential, from the database)
 *   npm run agent:host -- --credential <32 hex digits>  seat any AI credential
 *   npm run agent:host -- --agent <id> --minutes 10
 */
import { parseArgs } from "node:util";
import { registerAi } from "@/lib/armata/lobby";
import { and, eq } from "drizzle-orm";
import { env } from "@/lib/env";
import { db } from "@/lib/db";
import { agents, users } from "@/lib/db/schema";
import { hostRoom } from "@/lib/armata/host";
import { CredentialSchema } from "@/schemas/entities/agent";

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { agent: { type: "string" }, credential: { type: "string" }, minutes: { type: "string" } } });
  let credential = values.credential ? CredentialSchema.parse(values.credential) : null;
  let ai: string | undefined;
  let callsign = "AI";
  if (!credential && values.agent) {
    if (env.ARMATA_KEY && !env.ARMATA_OWNER_EMAIL) throw new Error("Set ARMATA_OWNER_EMAIL");
    const [row] = await db.select({ name: agents.name, credential: agents.credential }).from(agents)
      .innerJoin(users, eq(users.id, agents.ownerId))
      .where(and(eq(agents.id, values.agent), env.ARMATA_OWNER_EMAIL ? eq(users.email, env.ARMATA_OWNER_EMAIL) : undefined)).limit(1);
    if (!row) throw new Error(`no agent ${values.agent}`);
    if (env.ARMATA_KEY) ai = (await registerAi({ lobby: env.ARMATA_LOBBY_URL, name: row.name, key: env.ARMATA_KEY })).id;
    credential = row.credential;
    callsign = row.name.slice(0, 16);
  }
  if (!credential) throw new Error("pass --agent <id> or --credential <hex>");

  const controller = new AbortController();
  const room = await hostRoom({
    lobby: env.ARMATA_LOBBY_URL,
    bot: credential,
    ai,
    callsign,
    log: (line) => console.log(line),
    signal: controller.signal,
  });
  console.log(`room ${room.code}: battle ${room.ticket.battle} is on. Ctrl-C leaves (and ends it).`);

  let leaving = false;
  const leave = async () => {
    if (leaving) return;
    leaving = true;
    await room.leave();
    controller.abort();
    process.exit(0);
  };
  process.on("SIGINT", () => void leave());
  process.on("SIGTERM", () => void leave());
  if (values.minutes) setTimeout(() => void leave(), Number(values.minutes) * 60_000);
  await new Promise(() => {});
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
