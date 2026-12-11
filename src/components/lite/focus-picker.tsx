"use client";

import { useDeepSubject } from "subjecto/react";
import { $lite } from "@/store/subjects";
import { updateLiteConfig } from "@/store/actions/lite";
import { ARMATA_KINDS } from "@/lib/lite/armata/kinds";
import type { LiteConfig } from "@/lib/lite/trainer";

/**
 * Focus (`config.train`): the networks that learn. The others play as they are, unperturbed, so the ones ticked read
 * the battles' results through their own nudges alone. None ticked: all of them learn.
 */

type TrainName = LiteConfig["train"][number];

const NAMES: { name: TrainName; label: string }[] = [
  { name: "commander", label: "Commander" },
  ...ARMATA_KINDS.map((name) => ({
    name,
    label: { infantry: "Infantry", tank: "Tanks", helicopter: "Helicopters", transport: "IFVs", artillery: "Artillery", airDefense: "Air defence", supply: "Supply", aircraft: "Jets" }[name],
  })),
];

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
