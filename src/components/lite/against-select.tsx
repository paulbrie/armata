"use client";

import { useId } from "react";
import { useDeepSubject } from "subjecto/react";
import { Label } from "@/components/ui/label";
import { $lite } from "@/store/subjects";
import { refreshLiteServerSaves, setLiteAgainst } from "@/store/actions/lite";
import type { LiteAgainst } from "@/store/types";

/** The choice as the select's value: "training", "rules", "mirror", or `save:<id>`. */
const valueOf = (against: LiteAgainst) => (against.choice === "save" ? `save:${against.saveId}` : against.choice);

/** Who red is in the evaluation and the battle on screen: East's rules, these networks, or networks kept on the server. */
export function againstLabel(against: LiteAgainst, opponent: string): string {
  switch (against.choice) {
    case "rules":
      return "Armata's AI";
    case "mirror":
      return "these networks (mirror)";
    case "save":
      return `“${against.name ?? "a save"}”`;
    default:
      return opponent === "self" ? "these networks (self-play)" : "Armata's AI";
  }
}

export function AgainstSelect() {
  const [against] = useDeepSubject($lite, "against");
  const [saves] = useDeepSubject($lite, "serverSaves");
  const [opponent] = useDeepSubject($lite, "config/opponent");
  const [busy] = useDeepSubject($lite, "serverBusy");
  const id = useId();
  const value = valueOf(against);
  // the chosen save, even while the list isn't read (or no longer holds it)
  const listed = saves ?? [];
  const missing = against.choice === "save" && !listed.some((save) => save.id === against.saveId);
  return (
    <div className="flex items-center gap-1.5">
      <Label htmlFor={id} className="text-sm" title="Red's side in the evaluation (the Training card's numbers, the chart's line) and in the battle on screen">
        Red plays
      </Label>
      <select
        id={id}
        className="h-8 max-w-56 rounded-lg border bg-background px-2 text-sm"
        value={value}
        disabled={opponent === "none" || against.busy}
        onFocus={() => {
          if ($lite.getValue().serverSaves === null) void refreshLiteServerSaves();
        }}
        onChange={(event) => void setLiteAgainst(event.target.value)}
      >
        <option value="training">As in training{opponent === "self" ? " (self-play; evaluation: Armata's AI)" : " (Armata's AI)"}</option>
        <option value="rules">Armata&apos;s AI</option>
        <option value="mirror">These networks (mirror)</option>
        {(listed.length > 0 || missing) && (
          <optgroup label="Saved on the server">
            {missing && <option value={value}>{against.name ?? "This save"}</option>}
            {listed.map((save) => (
              <option key={save.id} value={`save:${save.id}`}>
                {save.name} (gen {save.generation})
              </option>
            ))}
          </optgroup>
        )}
        {saves === null && busy === "list" && <option disabled>Saved networks: reading…</option>}
      </select>
    </div>
  );
}
