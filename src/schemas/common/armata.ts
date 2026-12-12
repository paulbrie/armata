/**
 * The fixed lists of words the app and its database share about Armata: who commands an agent, where an agent or a
 * battle stands, a training's states, the built-in AI's levels. The database's columns and the Zod schemas both read
 * them, so a new word is added here once.
 */

// Imported by src/lib/db/schema.ts with a relative path (drizzle-kit doesn't resolve the "@/" alias), so no imports.

/** Who decides an agent's orders: Claude Code's CLI (`claude -p`), the scripted baseline, a trained tiny net (the Lab's), or networks saved from /training (#767: a commander and one per kind of unit). */
export const COMMANDERS = ["claude", "scripted", "tnn", "lite"] as const;

/** Where an agent's worker has it: not running, waiting on the seat stream, seated in a room, in a battle. */
export const AGENT_STATUSES = ["offline", "waiting", "seated", "playing", "error"] as const;

export const BATTLE_STATUSES = ["running", "finished", "failed", "abandoned"] as const;

/** Who wrote a line of an agent's chat (agent_messages.author): the person commanding it, or the agent answering. */
export const MESSAGE_AUTHORS = ["user", "agent"] as const;

/**
 * A tiny-net training (tnn_trainings.status): waiting for the trainer, training, asked to stop (it stops after the
 * game under way), stopped by a person, done (its generations played), or failed.
 */
export const TRAINING_STATUSES = ["queued", "running", "stopping", "stopped", "finished", "failed"] as const;
/** where a training's games are played (tnn_trainings.runner): the server's trainer, or a person's browser (the lab page) */
export const TRAINING_RUNNERS = ["server", "browser"] as const;

/**
 * How well the built-in AI plays (a room's `difficulty`): easy is a new room's (and a battle made without one),
 * waiting 20 s to fire, no smoke, no dodging, no falling back, no extra income; medium is the game's default
 * (quick matches) at +30% income, hard +60%.
 */
export const AI_DIFFICULTIES = ["easy", "medium", "hard"] as const;

/**
 * An agent duel (agent_duels.status): waiting for the agent worker, its room being made and the agents seated, its
 * battle under way, over, or failed (the room never started, the worker stopped: `detail` says).
 */
export const DUEL_STATUSES = ["queued", "hosting", "playing", "done", "failed"] as const;
