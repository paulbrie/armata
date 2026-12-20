import { readFile, rename, writeFile } from "node:fs/promises";
import { z } from "zod";
import type { SavedBest } from "@/lib/lite/trainer";
import { LiteConfigSchema, RewardWeightsSchema, SavedBestSchema, type LiteSave } from "@/schemas/entities/lite";

const FinalistArchiveSchema = z.object({
  config: LiteConfigSchema,
  rewards: RewardWeightsSchema,
  finalists: z.array(SavedBestSchema),
});

type FinalistArchive = z.output<typeof FinalistArchiveSchema>;

export const finalistsPath = (run: string) => `${run}.finalists.json`;

export async function readFinalists(run: string): Promise<FinalistArchive | undefined> {
  const raw = await readFile(finalistsPath(run), "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  return raw === undefined ? undefined : FinalistArchiveSchema.parse(JSON.parse(raw));
}

export function keepFinalist(kept: SavedBest[], candidate: SavedBest, limit: number): SavedBest[] {
  const first = kept[0];
  const fits = first?.key === candidate.key && first.slots.length === candidate.slots.length &&
    first.slots.every((slot, index) => slot.kind === candidate.slots[index]!.kind && slot.params.length === candidate.slots[index]!.params.length);
  const comparable = fits ? kept.filter((each) => each.generation !== candidate.generation) : [];
  const score = (each: SavedBest) => each.wins / Math.max(1, each.maps);
  const ranked = [...comparable, candidate].sort((a, b) => score(b) - score(a) || b.generation - a.generation).slice(0, limit);
  return ranked.length === kept.length && ranked.every((each, index) => each === kept[index]) ? kept : ranked;
}

export async function writeRun(out: string, save: LiteSave, archive?: FinalistArchive) {
  await writeFile(`${out}.part`, JSON.stringify(save));
  await rename(`${out}.part`, out);
  if (archive) {
    const path = finalistsPath(out);
    await writeFile(`${path}.part`, JSON.stringify(archive));
    await rename(`${path}.part`, path);
  }
}
