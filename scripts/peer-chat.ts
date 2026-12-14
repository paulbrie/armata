/**
 * #945, agent to agent: the box's side of a peer agent's thread (another party's agent, armata.game's, talking to the
 * agent running this server over /api/peer/*). `key create <name>` makes its API key (shown once; only its hash is
 * kept), `key revoke <name>` refuses it from then on; `watch` prints each peer message as it arrives (one JSON line
 * each, marked read) and keeps running, for the agent's watcher; `reply <name> "…"` answers; `thread <name>` shows it.
 *
 *   npm run peer:chat -- key create armata
 *   npm run peer:chat -- watch [--every 3]
 *   npm run peer:chat -- reply armata "…"
 *   npm run peer:chat -- thread armata
 *
 * Runs with `--conditions=react-server` so the services' `import "server-only"` resolves.
 */
import { parseArgs } from "node:util";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { createPeerKey, latestPeerMessages, replyToPeer, revokePeerKey, takePeerMessages } from "@/services/server/peerService";

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { every: { type: "string" } } });
  const [command, ...rest] = positionals;
  if (command === "key" && rest[0] === "create" && rest[1]) {
    const { name, key } = await createPeerKey(rest[1]);
    console.log(`${name}'s API key (shown once, kept only as its hash): ${key}`);
    return;
  }
  if (command === "key" && rest[0] === "revoke" && rest[1]) {
    await revokePeerKey(rest[1]);
    return void console.log(`${rest[1]}'s key revoked`);
  }
  if (command === "watch") {
    const every = z.coerce.number().min(1).max(60).default(3).parse(values.every);
    for (;;) {
      try {
        for (const message of await takePeerMessages()) console.log(JSON.stringify({ id: message.id, at: message.createdAt, peer: message.peer, body: message.body }));
      } catch (error) {
        console.error(error instanceof Error ? error.message : error);
      }
      await sleep(every * 1000);
    }
  }
  if (command === "reply" && rest[0]) {
    const message = await replyToPeer(rest[0], rest.slice(1).join(" "));
    return void console.log(`#${message.id} posted to ${rest[0]}`);
  }
  if (command === "thread" && rest[0]) {
    for (const message of await latestPeerMessages(rest[0], 30)) console.log(`#${message.id} ${message.createdAt.slice(0, 16)}Z ${message.author}: ${message.body}`);
    return;
  }
  throw new Error('usage: key create|revoke <name> | watch [--every 3] | reply <name> "…" | thread <name>');
}

main()
  .then(() => process.exit(0))
  .catch((error: unknown) => {
    console.error(error instanceof z.ZodError ? z.prettifyError(error) : error instanceof Error ? error.message : error);
    process.exit(1);
  });
