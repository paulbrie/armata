"use client";

import { useId, useState } from "react";
import { useDeepSubject } from "subjecto/react";
import { RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { SIDE_COLOR } from "@/components/lite/battlefield";
import { NumberField } from "@/components/lite/number-field";
import { abilitiesOf, ARMY, ARMY_NAME, KIND_LABEL, KINDS, MAX_SEATS, type Abilities, type Side, type UnitKind } from "@/lib/lite/units";
import { $lite } from "@/store/subjects";
import { resetLiteUnits, updateLiteUnits } from "@/store/actions/lite";

/**
 * #473, what each army's machines can do: who carries squads (seats) and who rides, who takes zones, who flies, how
 * fast, how tough, how far it sees, which of its weapons it keeps. From the next generation on, and in the battle
 * watched; armour and each weapon's figures stay the machine's.
 */

const SIDES: Side[] = ["blue", "red"];

export function UnitsCard() {
  // the whole settings (each change replaces them), as the Settings card reads them
  const [config] = useDeepSubject($lite, "config");
  const units = config.units;
  const [army, setArmy] = useState<Side>("blue");
  const changed = Object.keys(units ?? {}).length > 0;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Units</CardTitle>
        <CardDescription>
          What each army&apos;s machines can do. A machine with seats carries the units that ride; changes apply from the next
          generation and to the battle watched. Armour and each weapon&apos;s figures stay the machine&apos;s.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Army" className="inline-flex rounded-lg border p-0.5">
            {SIDES.map((side) => (
              <button
                key={side}
                type="button"
                aria-pressed={army === side}
                className={cn("flex items-center gap-1.5 rounded-md px-3 py-1 text-sm", army === side ? "bg-muted font-medium" : "text-muted-foreground hover:text-foreground")}
                onClick={() => setArmy(side)}
              >
                <span aria-hidden className="size-2 rounded-full" style={{ background: SIDE_COLOR[side] }} />
                {ARMY_NAME[side]}
                {units?.[side] && <span className="text-xs text-muted-foreground">(changed)</span>}
              </button>
            ))}
          </div>
          <Button variant="outline" size="sm" className="ml-auto" disabled={!changed} onClick={() => resetLiteUnits()}>
            <RotateCcw aria-hidden />
            Reset all
          </Button>
        </div>
        {KINDS.map((kind) => (
          <KindAbilities key={`${army}-${kind}`} army={army} kind={kind} change={units?.[army]?.[kind]} />
        ))}
      </CardContent>
    </Card>
  );
}

function KindAbilities({ army, kind, change }: { army: Side; kind: UnitKind; change: Partial<Abilities> | undefined }) {
  const id = useId();
  const machine = ARMY[army][kind];
  const now: Abilities = { ...abilitiesOf(machine), ...change };
  const changed = !!change && Object.keys(change).length > 0;
  const set = (patch: Partial<Abilities>) => updateLiteUnits(army, kind, patch);
  const toggle = (key: "rides" | "captures" | "air", label: string, hint: string, disabled = false) => (
    <label className={cn("flex items-center gap-2 text-sm", disabled && "text-muted-foreground")} title={hint}>
      <input type="checkbox" checked={now[key] && !disabled} disabled={disabled} onChange={(event) => set({ [key]: event.target.checked })} />
      {label}
    </label>
  );
  return (
    <fieldset className={cn("rounded-lg border p-3", changed && "border-amber-500/70")}>
      <legend className="px-1 text-sm font-medium">
        {KIND_LABEL[kind]} <span className="font-normal text-muted-foreground">· {machine.name}</span>
        {changed && <span className="ml-1.5 text-xs font-normal text-amber-600 dark:text-amber-400">changed</span>}
      </legend>
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-seats`} title="Squads it carries (0: none)">
              Seats
            </Label>
            <NumberField id={`${id}-seats`} value={now.seats} step={1} min={0} max={MAX_SEATS} onCommit={(seats) => set({ seats })} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-speed`}>Speed (m/s)</Label>
            <NumberField id={`${id}-speed`} value={now.speed} step={0.5} min={0.1} max={200} onCommit={(speed) => set({ speed })} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-hp`} title="A hit that goes through does up to 100">
              Hit points
            </Label>
            <NumberField id={`${id}-hp`} value={now.hp} step={10} min={1} max={1000} onCommit={(hp) => set({ hp })} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-sight`} title="How far it sees a tank (smaller targets nearer)">
              Sight (m)
            </Label>
            <NumberField id={`${id}-sight`} value={now.sight} step={100} min={0} max={20_000} onCommit={(sight) => set({ sight })} />
          </div>
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {toggle("rides", "Rides", now.seats > 0 ? "A machine with seats doesn't ride" : "Boards a machine with a free seat near it", now.seats > 0)}
          {toggle("captures", "Takes zones", "Counts for taking and holding a zone")}
          {toggle("air", "Flies", "Over buildings, out of reach of ground-only weapons, can't take a zone")}
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">Weapons</span>
          <div className="flex flex-wrap gap-x-5 gap-y-1.5">
            {machine.weapons.map((weapon, w) => (
              <label key={weapon.name} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={now.weapons[w] ?? true}
                  onChange={(event) => set({ weapons: machine.weapons.map((_, other) => (other === w ? event.target.checked : (now.weapons[other] ?? true))) })}
                />
                {weapon.name}
              </label>
            ))}
          </div>
        </div>
        {changed && (
          <Button variant="ghost" size="sm" className="self-start" onClick={() => updateLiteUnits(army, kind, null)}>
            <RotateCcw aria-hidden />
            Back to the {machine.name}&apos;s
          </Button>
        )}
      </div>
    </fieldset>
  );
}
