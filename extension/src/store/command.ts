import type { DecisionEntry, OrderOutcome } from "@/schemas/entities/agent";

/**
 * #768, the Command tab: the commander's decisions in the format of /lite's Commander card (a time, then each change
 * as a tagged line and the reasons behind it), newest first.
 *
 * A lite network's commander (#767) writes its notes one per line in `rationale` (the latest) and `explanation` (more
 * of them, newest last): `<m:ss> <tag>: <text>` plus ` because <r1>; <r2>` when it has reasons (`lib/lite/armata/
 * explain.ts`' NoteTag). Any other commander (Claude, a tiny net, the scripted AI) says what it thought in free text:
 * that shows as its words, then the orders it sent and the game's answer to each (its chain of command).
 */

export type NoteTag = "zone" | "stance" | "buy" | "counter" | "resell";
export type CommandTag = NoteTag | "says" | "error" | OrderOutcome["status"];

export interface CommandLine {
  tag: CommandTag;
  text: string;
  /** what drove it (a note's), or why the game refused it (an order's) */
  reasons: string[];
}

export interface CommandEntry {
  /** unique among the entries */
  key: string;
  /** m:ss (a note's own, or the decision's battle time), or "tick N" */
  time: string;
  lines: CommandLine[];
  /** the decision's plan and its "why these choices" in free text, when it has them (folded under the entry) */
  plan: string;
  why: string;
}

const NOTE = /^(\d+:\d{2}) (zone|stance|buy|counter|resell): (.+?)(?: because (.+))?$/;

/** A note line, or null if the line isn't one. */
export function noteLineOf(line: string): { time: string; line: CommandLine } | null {
  const match = NOTE.exec(line.trim());
  if (!match) return null;
  const [, time, tag, text, reasons] = match;
  return {
    time: time!,
    line: {
      tag: tag as NoteTag,
      text: text!.trim(),
      reasons: reasons
        ? reasons
            .split(";")
            .map((reason) => reason.trim())
            .filter(Boolean)
        : [],
    },
  };
}

/** The note lines a text holds, grouped by their time (in the text's order: oldest first); null when it holds none. */
export function notesOf(text: string): { time: string; lines: CommandLine[] }[] | null {
  const notes: { time: string; lines: CommandLine[] }[] = [];
  for (const raw of text.split("\n")) {
    const parsed = noteLineOf(raw);
    if (!parsed) continue;
    const last = notes.at(-1);
    if (last && last.time === parsed.time) last.lines.push(parsed.line);
    else notes.push({ time: parsed.time, lines: [parsed.line] });
  }
  return notes.length ? notes : null;
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

/** The battle's decisions (oldest first, as the feed keeps them) as the Command tab shows them, newest first. */
export function commandEntries(decisions: readonly DecisionEntry[]): CommandEntry[] {
  const entries: CommandEntry[] = [];
  // a note told again by a later record (its explanation keeps older lines) shows once
  const told = new Set<string>();
  for (const decision of decisions) {
    const time = decision.snapshot ? clock(decision.snapshot.timeS) : `tick ${decision.tick}`;
    const notes = notesOf(decision.explanation) ?? notesOf(decision.rationale);
    if (notes) {
      notes.forEach((note, index) => {
        const lines = note.lines.filter((line) => {
          const key = `${note.time}|${line.tag}|${line.text}`;
          if (told.has(key)) return false;
          told.add(key);
          return true;
        });
        // the decision's plan goes with its newest note
        const newest = index === notes.length - 1;
        if (lines.length) entries.push({ key: `${decision.id}-${index}`, time: note.time, lines, plan: newest ? decision.plan : "", why: "" });
      });
      continue;
    }
    // a lite record that changed nothing says nothing: its orders (sent every second) are on the Orders tab
    if (decision.commander === "lite" && !decision.error) continue;
    const lines: CommandLine[] = [];
    if (decision.error) lines.push({ tag: "error", text: decision.error, reasons: [] });
    else if (decision.rationale) lines.push({ tag: "says", text: decision.rationale, reasons: [] });
    for (const outcome of decision.outcomes) {
      const reasons = [...(outcome.error ? [outcome.error] : []), ...(outcome.refusedUnits.length ? [`refused by ${outcome.refusedUnits.join("; ")}`] : [])];
      lines.push({ tag: outcome.status, text: outcome.label, reasons });
    }
    if (lines.length === 0) continue;
    entries.push({ key: `${decision.id}`, time, lines, plan: decision.plan, why: decision.explanation });
  }
  return entries.reverse();
}
