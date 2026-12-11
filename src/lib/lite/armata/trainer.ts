import { initParams } from "../brain";
import type { LiteConfig, SlotKind, SlotLayout } from "../trainer";
import { ARMATA_KINDS as KINDS } from "./kinds";
import { ARMATA_COMMANDER_NET, SPEND_OUT } from "./commander-net";
import { ARMATA_UNIT_NET } from "./unit-net";

/**
 * #733, /lite's networks on Armata: one per kind (every unit bought of it plays it: in Armata a side buys its whole
 * army), then the commander's. The evolution is lite's (`trainer.ts`); the battles are Armata's, on the maps the
 * server makes (seeds 1 to `config.maps`, or the one map), and the evaluation's on maps 101–103 as before.
 */

export const armataSlotKinds = (): SlotKind[] => [...KINDS.map((): SlotKind => "reserve"), "commander"];

export const ARMATA_LAYOUT: SlotLayout = {
  slotKinds: armataSlotKinds,
  slotNames: () => [...KINDS, "commander"],
  shapeOf: (kind) => (kind === "commander" ? ARMATA_COMMANDER_NET : ARMATA_UNIT_NET),
  fresh(kind, hidden, random) {
    const shape = kind === "commander" ? ARMATA_COMMANDER_NET : ARMATA_UNIT_NET;
    const params = initParams(hidden, random, shape);
    const outputs = shape.inputs * hidden;
    if (kind === "commander") {
      // a fresh commander spends (its credits come every minute: saving them all is losing)
      params[outputs + SPEND_OUT * (hidden + 1) + hidden] = 0.3;
    } else {
      // a fresh unit goes where it's sent (its "go" leans on), rather than standing
      params[outputs + hidden] = 0.55;
    }
    return params;
  },
  mapFor: (config: LiteConfig, random) => (config.sameMap ? config.mapSeed : 1 + Math.floor(random() * Math.max(1, config.maps))),
};

/** The slot a unit of a kind plays (its kind's), and the commander's. */
export const armataSlotOf = (kind: (typeof KINDS)[number]) => KINDS.indexOf(kind);
export const ARMATA_COMMANDER_SLOT = KINDS.length;
