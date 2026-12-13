import { ANNOTATIONS_MAX, type WatcherNote } from "@/lib/armata/annotations";
import type { BattleContext } from "@/lib/armata/situation";
import type { PlainView } from "@/schemas/armata/view";
import { ZONE_NAMES, type KindOrder } from "./commander-net";
import { ARMATA_KINDS as KINDS, type ArmataKind } from "./kinds";
import type { UnitChoice } from "./seat";

/**
 * #945, a Training network's battle for the people watching it (armata.game's annotations for watchers, a debugging
 * aid): its commander's latest word on the map, and over its units what each one's network chose this second
 * ("engage T-90M #7" with an arrow to it, "fall back", "go: middle zone"…). The telling ones first: engaging, falling
 * back, being repaired, then the rest, up to the battle server's limit. Pure.
 */

/** What it reads of the seat: each unit's choice, its kind, its order as sent, the kinds' zones. */
export interface AnnotatedSeat {
  readonly decisions: ReadonlyMap<number, { intent: UnitChoice }>;
  kindOf(unitId: number): ArmataKind | null;
  orderOf(unitId: number): string | null;
  /** #945: a unit played by a deterministic expert (the Apache's), why it chose what it did, in words */
  reasonOf?(unitId: number): string | null;
  readonly kindOrders: readonly KindOrder[];
}

/** a choice's place in the order shown: the telling first */
const RANK: Record<UnitChoice, number> = { engage: 0, back: 1, repair: 2, cover: 3, ride: 3, serve: 3, hold: 4, go: 5 };

const zoneWord = (zone: number) => `${ZONE_NAMES[zone] ?? `zone ${zone + 1}`} zone`;

/** What it reads of the view: our units' ids, and the enemies identified (their kind, for an arrow's name). */
export interface AnnotatedView {
  own: readonly Pick<PlainView["own"][number], "id">[];
  identified: readonly Pick<PlainView["identified"][number], "id" | "kind">[];
}

export function liteAnnotations(seat: AnnotatedSeat, view: AnnotatedView, context: Pick<BattleContext, "units" | "home">, commanderLine: string | null): WatcherNote[] {
  const notes: WatcherNote[] = [];
  if (commanderLine) notes.push({ id: "commander", text: `Commander: ${commanderLine}`, at: [context.home[0]!, context.home[1]!] });
  const nameOf = (kind: string) => context.units[kind]?.name ?? kind.replaceAll("_", " ");
  const units = view.own
    .flatMap((unit) => {
      const decision = seat.decisions.get(unit.id);
      const kind = seat.kindOf(unit.id);
      return decision && kind ? [{ unit, intent: decision.intent, kind }] : [];
    })
    .sort((a, b) => RANK[a.intent] - RANK[b.intent] || a.unit.id - b.unit.id)
    .slice(0, ANNOTATIONS_MAX - notes.length);
  for (const { unit, intent, kind } of units) {
    const order = seat.orderOf(unit.id);
    const target = order?.startsWith("attack:") ? Number(order.slice("attack:".length)) : null;
    const enemy = target !== null ? view.identified.find((each) => each.id === target) : undefined;
    const zone = seat.kindOrders[KINDS.indexOf(kind)]?.zone ?? 0;
    const text =
      intent === "engage"
        ? enemy
          ? `engage ${nameOf(enemy.kind)} #${enemy.id}`
          : "engage"
        : intent === "back"
          ? "fall back"
          : intent === "repair"
            ? "to repair"
            : intent === "cover"
              ? "take cover"
              : intent === "ride"
                ? "ride"
                : intent === "serve"
                  ? "serve"
                  : intent === "hold"
                    ? "hold"
                    : `go: ${zoneWord(zone)}`;
    // an expert's unit says why (an engagement keeps its target's name)
    const why = seat.reasonOf?.(unit.id) ?? null;
    notes.push({ id: `unit-${unit.id}`, text: why && !(intent === "engage" && enemy) ? why : text, unit: unit.id, ...(intent === "engage" && enemy ? { to: { unit: enemy.id } } : {}) });
  }
  return notes;
}
