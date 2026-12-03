// Imported by src/lib/db/schema.ts with a relative path (drizzle-kit doesn't resolve the "@/" alias), so no imports.

/** Who decides an agent's orders: Claude Code's CLI (`claude -p`), or the scripted baseline. */
export const COMMANDERS = ["claude", "scripted"] as const;

/** Where an agent's worker has it: not running, waiting on the seat stream, seated in a room, in a battle. */
export const AGENT_STATUSES = ["offline", "waiting", "seated", "playing", "error"] as const;

export const BATTLE_STATUSES = ["running", "finished", "failed", "abandoned"] as const;

/** Who wrote a line of an agent's chat (agent_messages.author): the person commanding it, or the agent answering. */
export const MESSAGE_AUTHORS = ["user", "agent"] as const;
