"use client";

import { useId } from "react";
import { useDeepSubject } from "subjecto/react";
import { NumberField } from "@/components/lite/number-field";
import { $lite } from "@/store/subjects";
import { updateLiteConfig } from "@/store/actions/lite";
import { ARMATA_KINDS, type ArmataKind } from "@/lib/lite/armata/kinds";
import type { LiteConfig } from "@/lib/lite/trainer";

/**
 * Focus (`config.train`): the networks that learn. The others play as they are, unperturbed, so the ones ticked read
 * the battles' results through their own nudges alone. None ticked: all of them learn.
 */

type TrainName = LiteConfig["train"][number];

const KIND_LABELS: Record<ArmataKind, string> = { infantry: "Infantry", tank: "Tanks", helicopter: "Helicopters", transport: "IFVs", artillery: "Artillery", airDefense: "Air defence", supply: "Supply", aircraft: "Jets" };

const NAMES: { name: TrainName; label: string }[] = [{ name: "commander", label: "Commander" }, ...ARMATA_KINDS.map((name) => ({ name, label: KIND_LABELS[name] }))];

export function FocusPicker() {
  // (the settings as a whole: a nested path goes stale when they are replaced)
  const [config] = useDeepSubject($lite, "config");
  const chosen = new Set<TrainName>(config.train);
  const toggle = (name: TrainName, on: boolean) => {
    const next = NAMES.map((each) => each.name).filter((each) => (each === name ? on : chosen.has(each)));
    updateLiteConfig({ train: next });
  };
  return (
    <fieldset className="flex min-w-0 basis-full flex-col gap-1.5">
      <legend
        className="text-sm"
        title="The networks not ticked play as they are, unperturbed: the ones ticked learn from their own nudges alone, a clearer signal. A kind the commander doesn't buy has no battles to learn from, ticked or not"
      >
        Networks that learn {chosen.size === 0 ? "(none ticked: all of them)" : `(${chosen.size} of ${NAMES.length}; the others play as they are)`}
      </legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {NAMES.map(({ name, label }) => (
          <label key={name} className="flex items-center gap-1.5 text-sm">
            <input type="checkbox" checked={chosen.has(name)} onChange={(event) => toggle(name, event.target.checked)} />
            {label}
          </label>
        ))}
        {chosen.size > 0 && (
          <button type="button" className="text-xs text-muted-foreground underline" onClick={() => updateLiteConfig({ train: [] })}>
            All learn
          </button>
        )}
      </div>
    </fieldset>
  );
}

/**
 * #930, a drill (`config.drill`): the least of each kind West's commander keeps, bought before its own choice, in
 * training and evaluation alike; so a kind it never buys has battles to learn from with the commander frozen.
 */
export function DrillPicker() {
  const [config] = useDeepSubject($lite, "config");
  const id = useId();
  const set = (kind: ArmataKind, count: number) => {
    const next = { ...config.drill };
    if (count > 0) next[kind] = count;
    else delete next[kind];
    updateLiteConfig({ drill: next });
  };
  const drilled = Object.values(config.drill).filter((count) => (count ?? 0) > 0).length;
  return (
    <fieldset className="flex min-w-0 basis-full flex-col gap-1.5">
      <legend
        className="text-sm"
        title="West's commander keeps at least this many of a kind (those lost bought again), bought before its own choice and saved for while it can't pay; in training and evaluation alike. For a kind it never buys: tick it alone under Networks that learn"
      >
        Drill: West always fields at least {drilled === 0 ? "(none: the commander buys as it chooses)" : ""}
      </legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {ARMATA_KINDS.map((kind) => (
          <label key={kind} htmlFor={`${id}-${kind}`} className="flex items-center gap-1.5 text-sm">
            <span className="w-14">
              <NumberField id={`${id}-${kind}`} value={config.drill[kind] ?? 0} step={1} min={0} max={24} onCommit={(value) => set(kind, Math.round(value))} />
            </span>
            {KIND_LABELS[kind]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * #945, deterministic experts (`config.experts`): a kind's units played by a rule written by hand instead of their
 * network, in training, evaluation and live play alike. The Apache's: helicopters stay close to the front line (in
 * reach, they hold and fire; within 2.5 km of an enemy on the ground, they close; else to their zone) and pull back
 * when an enemy missile flies near them.
 */
export function ExpertsPicker() {
  const [config] = useDeepSubject($lite, "config");
  const id = useId();
  const apache = config.experts.includes("apache");
  return (
    <fieldset className="flex min-w-0 basis-full flex-col gap-1.5">
      <legend className="text-sm" title="A kind's units played by a hand-written rule instead of their network (training, evaluation and live play)">
        Deterministic experts
      </legend>
      <label htmlFor={`${id}-apache`} className="flex items-center gap-2 text-sm" title="Helicopters stay close to the front line and pull back when an enemy missile flies near them">
        <input
          id={`${id}-apache`}
          type="checkbox"
          checked={apache}
          onChange={(event) => updateLiteConfig({ experts: event.target.checked ? ["apache"] : [] })}
        />
        Helicopters: the Apache rule (close to the front, pulling back from missiles)
      </label>
    </fieldset>
  );
}
