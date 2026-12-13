"use client";

import { useId } from "react";
import { Loader2 } from "lucide-react";
import { useDeepSubject } from "subjecto/react";
import { Label } from "@/components/ui/label";
import { $lite } from "@/store/subjects";
import { refreshLiteServerSaves, setLiteAgainst, setLiteWest } from "@/store/actions/lite";
import type { LiteAgainst, LiteWest } from "@/store/types";
import type { LiteScript } from "@/lib/lite/armata/script-names";

/** The choice as the select's value: "training", "rules", "mirror", `script:<name>`, or `save:<id>`. */
const valueOf = (against: LiteAgainst) => (against.choice === "save" ? `save:${against.saveId}` : against.choice === "script" ? `script:${against.script}` : against.choice);

/** #931: our scripts as East plays them on screen. */
const SCRIPT_LABELS: Record<LiteScript, string> = {
  sentinel: "the Sentinel (our rules)",
  phalanx: "the Phalanx (our rules: massed infantry)",
  battery: "the Battery (our rules: the Phalanx with artillery)",
  column: "the Column (our rules: the Battery's numbers searched, its tanks with the infantry)",
};

/** Who red is in the battle on screen: East's rules, these networks, or networks kept on the server. */
export function againstLabel(against: LiteAgainst, opponent: string): string {
  switch (against.choice) {
    case "rules":
      return "Armata's AI";
    case "mirror":
      return "these networks (mirror)";
    case "script":
      return SCRIPT_LABELS[against.script];
    case "save":
      return `“${against.name ?? "a save"}”`;
    default:
      return opponent === "self" ? "these networks (self-play)" : opponent === "sentinel" ? "the Sentinel (our rules)" : opponent === "pool" ? "the pool, each in turn" : "Armata's AI";
  }
}

/**
 * Who red is in the evaluation: as in training (self-play's against Armata's AI, a yardstick that doesn't move); a
 * pool's, its fixed opponents (Armata's AI, the Sentinel), its saves only when it holds nothing else (`evaluationPool`).
 */
export function evaluationLabel(opponent: string, pool: readonly string[] = []): string {
  if (opponent === "sentinel") return "the Sentinel (our rules)";
  if (opponent !== "pool") return "Armata's AI";
  const fixed = pool.filter((entry) => !entry.startsWith("save:"));
  if (fixed.length) return fixed.map((entry) => (entry === "sentinel" ? "the Sentinel" : entry === "phalanx" ? "the Phalanx" : entry === "battery" ? "the Battery" : entry === "column" ? "the Column" : `Armata's AI ${entry.slice(3)}`)).join(", ");
  return pool.length ? "the pool's saves" : "Armata's AI";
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
      <Label htmlFor={id} className="text-sm" title="East (red) in the battle on screen; the evaluation (the Training card's numbers, the chart's line) stays as in training">
        East plays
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
        <option value="training">
          As in training{opponent === "self" ? " (self-play)" : opponent === "sentinel" ? " (the Sentinel)" : opponent === "pool" ? " (the pool, each in turn)" : " (Armata's AI)"}
        </option>
        <option value="rules">Armata&apos;s AI</option>
        <option value="script:sentinel">The Sentinel (our rules)</option>
        <option value="script:phalanx">The Phalanx (our rules: massed infantry)</option>
        <option value="script:battery">The Battery (our rules: the Phalanx with artillery)</option>
        <option value="script:column">The Column (our rules: the Battery&apos;s numbers searched, its tanks with the infantry)</option>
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
      {against.busy && <Loader2 aria-label="Loading the save" className="size-4 text-muted-foreground motion-safe:animate-spin" />}
    </div>
  );
}

/** Who West (blue) is in the battle on screen: the training's networks as they are, or networks kept on the server. */
export function westLabel(west: LiteWest, generation: number): string {
  return west.saveId ? `“${west.name ?? "a save"}” (gen ${west.generation ?? "?"})` : `the training's networks (gen ${generation})`;
}

export function WestSelect() {
  const [west] = useDeepSubject($lite, "west");
  const [saves] = useDeepSubject($lite, "serverSaves");
  const [busy] = useDeepSubject($lite, "serverBusy");
  const id = useId();
  const value = west.saveId ? `save:${west.saveId}` : "training";
  const listed = saves ?? [];
  const missing = west.saveId !== null && !listed.some((save) => save.id === west.saveId);
  return (
    <div className="flex items-center gap-1.5">
      <Label htmlFor={id} className="text-sm" title="West (blue) in the battle on screen; the training and its evaluation always play the training's networks">
        West plays
      </Label>
      <select
        id={id}
        className="h-8 max-w-56 rounded-lg border bg-background px-2 text-sm"
        value={value}
        disabled={west.busy}
        onFocus={() => {
          if ($lite.getValue().serverSaves === null) void refreshLiteServerSaves();
        }}
        onChange={(event) => void setLiteWest(event.target.value)}
      >
        <option value="training">The training&apos;s networks</option>
        {(listed.length > 0 || missing) && (
          <optgroup label="Saved on the server">
            {missing && <option value={value}>{west.name ?? "This save"}</option>}
            {listed.map((save) => (
              <option key={save.id} value={`save:${save.id}`}>
                {save.name} (gen {save.generation})
              </option>
            ))}
          </optgroup>
        )}
        {saves === null && busy === "list" && <option disabled>Saved networks: reading…</option>}
      </select>
      {west.busy && <Loader2 aria-label="Loading the save" className="size-4 text-muted-foreground motion-safe:animate-spin" />}
    </div>
  );
}
