/**
 * #945, a save cloned from a script: Training's networks fitted to what a scripted West (the Battery…) saw and said in
 * recorded battles (`npm run lite:duel -- --west script:battery … --record <file>`), its commander's and each kind's
 * (`src/lib/lite/clone.ts`), into a save of `--from`'s settings, which Import, `lite:duel --west file:` and
 * `lite:train --from` read. A kind the script never fielded gets fresh networks. Prints how well each fitted (the share
 * of the targets' variance it explains).
 *
 *   npm run lite:clone -- --from fresh.json --records battery.jsonl[,more.jsonl] --out clone.json [--hidden 16]
 *     [--epochs 60] [--batch 64] [--rate 0.003] [--max 60000] [--seed 1] [--plain]
 *
 * #945: the commander's buying scores (and "spend") are fitted by how little they vary (`varianceWeights`; `--plain`:
 * every output alike, as before): a script's barely move, and fitted loosely a small error flips the kind it buys (G.1
 * bought a fifth of the Column's howitzers). It prints how often each network picks what the script picked: the kind
 * the commander buys next, the intent (go, engage, hold, back) each kind's units take.
 */
import { readFile, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { createReadStream } from "node:fs";
import { choiceAgreement, fitClone, varianceWeights } from "@/lib/lite/clone";
import { ARMATA_LAYOUT } from "@/lib/lite/armata/trainer";
import { ARMATA_KINDS } from "@/lib/lite/armata/kinds";
import { ARMATA_COMMANDER_NET, COMMANDER_OUTPUT_NAMES } from "@/lib/lite/armata/commander-net";
import { ARMATA_UNIT_NET } from "@/lib/lite/armata/unit-net";
import { LITE_SAVE_VERSION, LiteSaveSchema } from "@/schemas/entities/lite";

function options(argv: string[]) {
  const named: Record<string, string> = {};
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]!;
    if (arg.startsWith("--")) named[arg.slice(2)] = argv[++index] ?? "";
  }
  return named;
}

function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** a uniform sample of at most `max` rows (reservoir), so a long recording fits in memory */
function reservoir(max: number, random: () => number) {
  const rows: number[][] = [];
  let seen = 0;
  return {
    rows,
    add(row: number[]) {
      seen++;
      if (rows.length < max) rows.push(row);
      else {
        const j = Math.floor(random() * seen);
        if (j < max) rows[j] = row;
      }
    },
    get seen() {
      return seen;
    },
  };
}

async function main(): Promise<void> {
  const named = options(process.argv.slice(2));
  if (!named.from || !named.records || !named.out) throw new Error("usage: --from <save.json> --records <a.jsonl[,b.jsonl]> --out <clone.json> [--hidden 16] [--epochs 60] [--batch 64] [--rate 0.003] [--max 60000] [--seed 1]");
  const template = LiteSaveSchema.parse(JSON.parse(await readFile(named.from, "utf8")));
  const hidden = Number(named.hidden ?? template.config.hidden);
  const max = Number(named.max ?? 60_000);
  const random = seeded(Number(named.seed ?? 1));
  const slots = [...ARMATA_KINDS, "commander"] as const;
  const data = new Map(slots.map((slot) => [slot, reservoir(max, random)]));
  let battles = 0;
  for (const file of named.records.split(",")) {
    for await (const line of createInterface({ input: createReadStream(file) })) {
      if (!line.trim()) continue;
      const battle = JSON.parse(line) as { commander: number[][]; units: Record<string, number[][]> };
      battles++;
      for (const row of battle.commander) data.get("commander")!.add(row);
      for (const [kind, rows] of Object.entries(battle.units)) for (const row of rows) data.get(kind as (typeof slots)[number])?.add(row);
    }
  }
  console.error(`${battles} battles recorded`);
  const kinds = ARMATA_LAYOUT.slotKinds(template.config);
  const out = [];
  for (const [index, slot] of slots.entries()) {
    const shape = slot === "commander" ? ARMATA_COMMANDER_NET : ARMATA_UNIT_NET;
    // a record from before inputs were added at the end: those read 0, as kept networks read them
    const rows = data.get(slot)!.rows.map((row) => {
      const missing = shape.inputs + shape.outputs - row.length;
      if (missing <= 0 || missing > 8) return row;
      const inputs = row.length - shape.outputs;
      return [...row.slice(0, inputs), ...new Array<number>(missing).fill(0), ...row.slice(inputs)];
    });
    const bad = rows.find((row) => row.length !== shape.inputs + shape.outputs);
    if (bad) throw new Error(`${slot}: a sample of ${bad.length} numbers, the network takes ${shape.inputs} + ${shape.outputs}`);
    if (rows.length < 200) {
      console.log(`${slot.padEnd(10)} ${String(rows.length).padStart(6)} samples: too few, fresh networks`);
      out.push({ kind: kinds[index]!, params: Array.from(ARMATA_LAYOUT.fresh(kinds[index]!, hidden, random)) });
      continue;
    }
    const inputs = rows.map((row) => Float32Array.from(row.slice(0, shape.inputs)));
    const targets = rows.map((row) => Float32Array.from(row.slice(shape.inputs)));
    const started = Date.now();
    // #945: the outputs a choice is made among: the commander's buying scores; a unit's intents (go, engage, hold, back)
    const choice = slot === "commander" ? COMMANDER_OUTPUT_NAMES.flatMap((name, o) => (name.startsWith("buy ") ? [o] : [])) : [0, 1, 2, 3];
    const buyAndSpend = new Set(COMMANDER_OUTPUT_NAMES.flatMap((name, o) => (name.startsWith("buy ") || name === "spend" ? [o] : [])));
    const outputWeights =
      slot === "commander" && named.plain === undefined ? varianceWeights(targets).map((weight, o) => (buyAndSpend.has(o) ? weight : 1)) : undefined;
    const fit = fitClone(inputs, targets, {
      hidden,
      epochs: Number(named.epochs ?? 60),
      batch: Number(named.batch ?? 64),
      rate: Number(named.rate ?? 0.003),
      random,
      ...(outputWeights ? { outputWeights } : {}),
    });
    const agreement = choiceAgreement(fit.params, hidden, inputs, targets, choice);
    const variance = fit.outputs.reduce((sum, o) => sum + o.variance, 0) / fit.outputs.length;
    const explained = variance > 0 ? 1 - fit.after / variance : 1;
    const worst = fit.outputs
      .map((o, i) => ({ i, share: o.variance > 1e-6 ? 1 - o.error / o.variance : 1 }))
      .sort((a, b) => a.share - b.share)
      .slice(0, 3)
      .map((o) => `#${o.i} ${(o.share * 100).toFixed(0)}%`)
      .join(", ");
    console.log(
      `${slot.padEnd(10)} ${String(rows.length).padStart(6)} samples (of ${data.get(slot)!.seen}): error ${fit.before.toFixed(4)} → ${fit.after.toFixed(4)}, explains ${(explained * 100).toFixed(0)}% (worst outputs: ${worst}); picks as the script ${(agreement * 100).toFixed(1)}% (${slot === "commander" ? "the kind it buys" : "its intent"}), ${((Date.now() - started) / 1000).toFixed(0)} s`,
    );
    out.push({ kind: kinds[index]!, params: Array.from(fit.params) });
  }
  const save = { version: LITE_SAVE_VERSION, config: { ...template.config, hidden }, rewards: template.rewards, generation: 0, slots: out, history: [] };
  LiteSaveSchema.parse(save);
  await writeFile(named.out, JSON.stringify(save));
  console.error(`wrote ${named.out}`);
}

main()
  .then(() => process.exit(0))
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
