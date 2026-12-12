/**
 * #945: the agent's side of the owner's chat on the status page (super admins write there). `watch` prints each of the
 * owner's lines as it arrives (one JSON line each; it marks them read) and keeps running, for the agent's watcher;
 * `reply` posts the agent's answer; `thread` shows the latest.
 *
 *   npm run status:chat -- watch [--every 3]
 *   npm run status:chat -- reply "…"
 *   npm run status:chat -- thread
 *
 * Runs with `--conditions=react-server` so the services' `import "server-only"` resolves.
 */
import { parseArgs } from "node:util";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { latestLines, postAgentLine, takeOwnerLines } from "@/services/server/statusChatService";

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { every: { type: "string" } } });
  const [command, ...rest] = positionals;
  if (command === "watch") {
    const every = z.coerce.number().min(1).max(60).default(3).parse(values.every);
    for (;;) {
      try {
        for (const line of await takeOwnerLines()) console.log(JSON.stringify({ id: line.id, at: line.createdAt, owner: line.body }));
      } catch (error) {
        console.error(error instanceof Error ? error.message : error);
      }
      await sleep(every * 1000);
    }
  }
  if (command === "reply") {
    const line = await postAgentLine(rest.join(" "));
    return void console.log(`#${line.id} posted`);
  }
  if (command === "thread") {
    for (const line of await latestLines(30)) console.log(`#${line.id} ${line.createdAt.slice(0, 16)}Z ${line.author}: ${line.body}`);
    return;
  }
  throw new Error('usage: watch [--every 3] | reply "…" | thread');
}

main()
  .then(() => process.exit(0))
  .catch((error: unknown) => {
    console.error(error instanceof z.ZodError ? z.prettifyError(error) : error instanceof Error ? error.message : error);
    process.exit(1);
  });
