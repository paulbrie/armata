"use client";

import { Fragment, useEffect, useMemo } from "react";
import { useDeepSubject } from "subjecto/react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { cn } from "cn";
import { Input } from "@/components/ui/input";
import { $armory } from "@/store/subjects";
import { loadArmory, setArmoryFilter, sortArmory, toggleArmoryUnit } from "@/store/actions/armory";
import { armoryRows, damageOf, factionsOf, penetrationOf, reachOf, type ArmorySort } from "@/lib/armata/armory";
import type { ArmoryUnit, ArmoryWeapon } from "@/schemas/api/armory";

const CATEGORIES: { key: string; label: string }[] = [
  { key: "all", label: "All" },
  { key: "inf", label: "Infantry" },
  { key: "rec", label: "Recon" },
  { key: "veh", label: "Vehicles" },
  { key: "hel", label: "Helicopters" },
  { key: "air", label: "Aircraft" },
  { key: "sup", label: "Support" },
];
const FACTION_LABELS: Record<string, string> = {
  all: "All",
  us: "US (West)",
  russia: "Russia (East)",
  china: "China",
  eastern: "Eastern (East)",
  europe: "Europe",
};
const factionLabel = (faction: string) => FACTION_LABELS[faction] ?? faction;

const COLUMNS: { sort: ArmorySort; label: string; title: string; value: (unit: ArmoryUnit) => string }[] = [
  { sort: "cost", label: "Cost", title: "Credits", value: (unit) => String(unit.cost) },
  { sort: "hp", label: "HP", title: "A vehicle's hull; a squad's soldiers together", value: (unit) => fig(unit.hp) },
  { sort: "armour", label: "Armour", title: "Front / side / rear / roof", value: (unit) => (unit.armour ? `${fig(unit.armour.front)}/${fig(unit.armour.side)}/${fig(unit.armour.rear)}/${fig(unit.armour.roof)}` : "—") },
  { sort: "speed", label: "km/h", title: "On roads (aircraft: cruise)", value: (unit) => fig(unit.speedKmh) },
  { sort: "sight", label: "Sight", title: "Sees the ground to (m)", value: (unit) => fig(unit.sightM.ground) },
  { sort: "range", label: "Reach", title: "Its longest-ranged weapon (m)", value: (unit) => fig(reachOf(unit) || null) },
  { sort: "penetration", label: "Pen.", title: "Its best penetration", value: (unit) => fig(penetrationOf(unit) || null) },
  { sort: "damage", label: "Dmg", title: "Its hardest hit", value: (unit) => fig(damageOf(unit) || null) },
  { sort: "seats", label: "Seats", title: "Passengers it carries", value: (unit) => fig(unit.seats) },
];

function fig(value: number | null | undefined): string {
  return value === null || value === undefined ? "—" : String(Math.round(value * 10) / 10);
}

function weaponTargets(weapon: ArmoryWeapon): string {
  const parts = [weapon.ground ? "ground" : null, weapon.air ? `air${weapon.airRangeM ? ` (${fig(weapon.airRangeM)} m)` : ""}` : null].filter(Boolean);
  return parts.join(", ") || "—";
}

function weaponTraits(weapon: ArmoryWeapon): string {
  return [
    weapon.trajectory === "indirect" ? "indirect" : null,
    weapon.guided ? "guided" : null,
    weapon.topAttack ? "top attack" : null,
    weapon.stationary ? "fires halted" : null,
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * The Armory (#733): every unit of Armata's catalogue with its figures, to compare West's choices with East's.
 * One layout for all screens: the table scrolls sideways on a phone; a row opens its weapons.
 */
export function ArmoryView() {
  const [units] = useDeepSubject($armory, "units");
  const [status] = useDeepSubject($armory, "status");
  const [error] = useDeepSubject($armory, "error");
  const [filter] = useDeepSubject($armory, "filter");
  const [open] = useDeepSubject($armory, "open");

  useEffect(() => {
    void loadArmory();
  }, []);

  const rows = useMemo(() => armoryRows(units, filter), [units, filter]);
  const factions = useMemo(() => ["all", ...factionsOf(units)], [units]);

  return (
    <section className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-8 sm:px-6">
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">Armory</h1>
        <p className="max-w-3xl text-muted-foreground">
          Every unit Armata sells, with the figures its simulation plays by, read from a battle&apos;s briefing. West plays the US
          faction, Armata&apos;s built-in AI the Eastern one. Open a unit to see its weapons.
        </p>
      </header>

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-1" role="group" aria-label="Faction">
          {factions.map((faction) => (
            <Chip key={faction} active={filter.faction === faction} onClick={() => setArmoryFilter({ faction })}>
              {factionLabel(faction)}
            </Chip>
          ))}
        </div>
        <div className="flex flex-wrap gap-1" role="group" aria-label="Category">
          {CATEGORIES.map((category) => (
            <Chip key={category.key} active={filter.category === category.key} onClick={() => setArmoryFilter({ category: category.key })}>
              {category.label}
            </Chip>
          ))}
        </div>
        <Input
          type="search"
          placeholder="Search a name, a variant or a role"
          aria-label="Search"
          className="max-w-sm"
          value={filter.query}
          onChange={(event) => setArmoryFilter({ query: event.target.value })}
        />
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}
      {status === "loading" && <p className="text-sm text-muted-foreground">Reading Armata&apos;s catalogue…</p>}

      {status === "ready" && (
        <>
          <p className="text-sm text-muted-foreground">
            {rows.length} of {units.length} units
          </p>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full min-w-[56rem] text-sm">
              <thead className="bg-muted/50 text-left">
                <tr>
                  <SortHeader sort="name" label="Unit" title="Name and variant" />
                  <th className="px-2 py-2 font-medium">Faction</th>
                  <th className="px-2 py-2 font-medium">Type</th>
                  {COLUMNS.map((column) => (
                    <SortHeader key={column.sort} sort={column.sort} label={column.label} title={column.title} numeric />
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((unit) => (
                  <Fragment key={unit.key}>
                    <tr
                      className={cn("cursor-pointer border-t hover:bg-muted/40", open === unit.key && "bg-muted/40")}
                      onClick={() => toggleArmoryUnit(unit.key)}
                      aria-expanded={open === unit.key}
                    >
                      <td className="px-2 py-1.5">
                        <div className="font-medium">{unit.name}</div>
                        {unit.variant && <div className="text-xs text-muted-foreground">{unit.variant}</div>}
                      </td>
                      <td className="px-2 py-1.5 text-xs">{unit.factions.map(factionLabel).join(", ")}</td>
                      <td className="px-2 py-1.5 text-xs">{[unit.category, ...unit.roles].filter(Boolean).join(" · ")}</td>
                      {COLUMNS.map((column) => (
                        <td key={column.sort} className="px-2 py-1.5 text-right tabular-nums">
                          {column.value(unit)}
                        </td>
                      ))}
                    </tr>
                    {open === unit.key && (
                      <tr className="border-t bg-muted/20">
                        <td colSpan={3 + COLUMNS.length} className="px-3 py-3">
                          <UnitDetails unit={unit} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

function SortHeader({ sort, label, title, numeric = false }: { sort: ArmorySort; label: string; title: string; numeric?: boolean }) {
  const [filter] = useDeepSubject($armory, "filter");
  const active = filter.sort === sort;
  const Arrow = filter.descending ? ArrowDown : ArrowUp;
  return (
    <th className={cn("px-2 py-2 font-medium", numeric && "text-right")} aria-sort={active ? (filter.descending ? "descending" : "ascending") : "none"}>
      <button type="button" title={title} onClick={() => sortArmory(sort)} className="inline-flex items-center gap-1 hover:underline">
        {label}
        {active && <Arrow className="size-3" aria-hidden />}
      </button>
    </th>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "rounded-full border px-3 py-1 text-sm",
        active ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted",
      )}
    >
      {children}
    </button>
  );
}

function UnitDetails({ unit }: { unit: ArmoryUnit }) {
  const facts: [string, string][] = [
    ["Key", unit.key],
    ["Movement", `${unit.movement ?? "—"}${unit.speedKmh ? `, ${fig(unit.speedKmh)} km/h` : ""}`],
    ["Body", unit.soldiers ? `${unit.soldiers} soldiers, ${fig(unit.hp)} hp together` : `${fig(unit.hp)} hp${unit.weight ? `, ${unit.weight}` : ""}`],
    ["Sight (m)", `ground ${fig(unit.sightM.ground)}, low air ${fig(unit.sightM.lowAir)}, high air ${fig(unit.sightM.highAir)}`],
    ["Concealment", fig(unit.concealment)],
  ];
  return (
    <div className="flex flex-col gap-3">
      {unit.description && unit.description !== unit.variant && <p className="text-sm">{unit.description}</p>}
      <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
        {facts.map(([label, value]) => (
          <div key={label} className="flex gap-2">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="break-all">{value}</dd>
          </div>
        ))}
      </dl>
      {unit.weapons.length === 0 ? (
        <p className="text-sm text-muted-foreground">No weapons.</p>
      ) : (
        <table className="w-full text-xs">
          <thead className="text-left text-muted-foreground">
            <tr>
              <th className="py-1 pr-2 font-medium">Weapon</th>
              <th className="py-1 pr-2 font-medium">On</th>
              <th className="py-1 pr-2 text-right font-medium">Range</th>
              <th className="py-1 pr-2 text-right font-medium">Pen.</th>
              <th className="py-1 pr-2 text-right font-medium">Dmg</th>
              <th className="py-1 pr-2 text-right font-medium">Blast</th>
              <th className="py-1 pr-2 text-right font-medium">Reload</th>
              <th className="py-1 pr-2 text-right font-medium">Mag.</th>
              <th className="py-1 pr-2 text-right font-medium">Ammo</th>
              <th className="py-1 pr-2 font-medium">Targets</th>
              <th className="py-1 font-medium">Traits</th>
            </tr>
          </thead>
          <tbody>
            {unit.weapons.map((weapon) => (
              <tr key={weapon.id} className="border-t">
                <td className="py-1 pr-2 font-medium">{weapon.name}</td>
                <td className="py-1 pr-2">{weapon.mount ?? "—"}</td>
                <td className="py-1 pr-2 text-right tabular-nums">
                  {weapon.minRangeM ? `${fig(weapon.minRangeM)}–` : ""}
                  {fig(weapon.rangeM)} m
                </td>
                <td className="py-1 pr-2 text-right tabular-nums">{fig(weapon.penetration)}</td>
                <td className="py-1 pr-2 text-right tabular-nums">{fig(weapon.damage)}</td>
                <td className="py-1 pr-2 text-right tabular-nums">{weapon.blastM ? `${fig(weapon.blastM)} m` : "—"}</td>
                <td className="py-1 pr-2 text-right tabular-nums">{weapon.reloadS ? `${fig(weapon.reloadS)} s` : "—"}</td>
                <td className="py-1 pr-2 text-right tabular-nums">{fig(weapon.magazine)}</td>
                <td className="py-1 pr-2 text-right tabular-nums">{weapon.ammo === null ? "∞" : fig(weapon.ammo)}</td>
                <td className="py-1 pr-2">{weaponTargets(weapon)}</td>
                <td className="py-1">{weaponTraits(weapon) || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
