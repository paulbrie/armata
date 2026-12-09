import type { UnitInfo } from "@/lib/armata/situation";
import { KINDS, type UnitKind } from "../units";

/**
 * #733, lite's five kinds as Armata's machines. The networks keep their shape (one per kind, then the commander's),
 * and every unit of a kind is the faction's machine of that kind (#668's mapping): what the commander buys, and
 * whose network plays it. Any other unit (East's built-in AI buys from its whole catalogue) counts as the kind
 * nearest to it, for what the networks see of the enemy.
 */

export const VARIANTS: Record<string, Record<UnitKind, string>> = {
  us: {
    infantry: "rifle_squad",
    tank: "us_m1_abrams_sep_v3_trophy",
    helicopter: "ah_64e_guardian",
    transport: "us_m2_bradley_ifv_m2a4",
    artillery: "us_m109_paladin_m109a7",
  },
  eastern: {
    infantry: "eastern_rifle_squad",
    tank: "eastern_t_90_t_90m_proryv",
    helicopter: "eastern_ka_52_alligator_ka_52m",
    transport: "eastern_bmp_ifv_family_bmp_3",
    artillery: "eastern_2s19_msta_s_2s19m2",
  },
  europe: {
    infantry: "rifle_squad",
    tank: "europe_leopard_2_2a7v",
    helicopter: "europe_ec665_tiger_had",
    transport: "europe_cv90_cv9040c",
    artillery: "europe_pzh_2000_tracked_155_mm_howitzer",
  },
};

/**
 * The carrier a faction's squad is bought in: Armata's skirmish sells squads only aboard a carrier (a squad on foot is
 * refused as "not_offered", #733), so "infantry" is a squad in the faction's IFV, lite's pairing.
 */
export const SQUAD_CARRIERS: Record<string, string> = {
  us: "us_m2_bradley_ifv_m2a4",
  eastern: "eastern_bmp_ifv_family_bmp_3",
  europe: "europe_cv90_cv9040c",
};

export const squadCarrierOf = (faction: string | null): string => SQUAD_CARRIERS[faction ?? "us"] ?? SQUAD_CARRIERS.us!;

/** The faction's machine of each kind (an unknown faction: West's). */
export const variantsOf = (faction: string | null): Record<UnitKind, string> => VARIANTS[faction ?? "us"] ?? VARIANTS.us!;

/** The kind a unit of Armata's counts as: its category and roles, as near as lite's five come. */
export function kindOfInfo(info: Pick<UnitInfo, "category" | "roles" | "seats"> | undefined): UnitKind {
  if (!info) return "infantry";
  const roles = info.roles;
  switch (info.category) {
    case "inf":
      return "infantry";
    case "hel":
    case "air":
      return "helicopter";
    case "sup":
      return roles.includes("artillery") ? "artillery" : "transport";
    case "veh":
      return roles.includes("mbt") || roles.includes("light_tank") ? "tank" : "transport";
    case "rec":
      return (info.seats ?? 0) > 0 || roles.includes("light_vehicle") ? "transport" : "infantry";
    default:
      return "infantry";
  }
}

/** The kind of a unit by its key (`rifle_squad`…), from the battle's catalogue. */
export function kindOfKey(units: Record<string, UnitInfo>, key: string): UnitKind {
  const variants = Object.values(VARIANTS);
  for (const variant of variants) {
    const kind = KINDS.find((each) => variant[each] === key);
    if (kind) return kind;
  }
  return kindOfInfo(units[key]);
}
