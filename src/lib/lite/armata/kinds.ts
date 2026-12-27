import type { UnitInfo } from "@/lib/armata/situation";
import { KINDS } from "../units";

/**
 * #733, the kinds West's networks play on Armata: lite's five, as Armata's machines (#668's mapping), air defence
 * (the answer to helicopters and aircraft), supply (a truck that repairs, replaces soldiers and resupplies the
 * units within 50 m of it once it's set up) and aircraft (a multirole jet: it arrives ~10 s after it's bought, circles
 * where it's sent with 180 s of fuel, then withdraws to its side's edge and leaves; nothing is refunded). One network per kind (every unit of a kind plays it), then the
 * commander's. Any other unit (East's built-in AI buys from its whole catalogue) counts as the kind nearest to it,
 * and as a threat of its class (`threatOf`: aircraft apart from helicopters), for what the networks see of the enemy.
 */

export const ARMATA_KINDS = [...KINDS, "airDefense", "supply", "aircraft"] as const;
/** the kinds that fly: they take no zone, take no cover */
export const AIRBORNE: ReadonlySet<string> = new Set(["helicopter", "aircraft"]);
export type ArmataKind = (typeof ARMATA_KINDS)[number];

export const VARIANTS: Record<string, Record<ArmataKind, string>> = {
  us: {
    infantry: "rifle_squad",
    tank: "us_m1_abrams_sep_v3_trophy",
    helicopter: "ah_64e_guardian",
    transport: "us_m2_bradley_ifv_m2a4",
    artillery: "us_m109_paladin_m109a7",
    airDefense: "us_stryker_m_shorad_gun_and_missile_air_defense_vehicle",
    supply: "us_m977_hemtt_general_resupply",
    // air-to-air missiles against helicopters and jets, air-to-ground missiles (penetration 300) against armour
    aircraft: "f_16c_block_50",
  },
  // #967: armata.game's East since its api 3 build (2026-12-20): Eastern became Russia (its units renamed russia_…) and
  // China (a roster of its own; its squads are Russia's rifle squads). Eastern's own keys stay: saves made before.
  russia: {
    infantry: "russia_rifle_squad",
    tank: "russia_t_90_t_90m_proryv",
    helicopter: "russia_ka_52_alligator_ka_52m",
    transport: "russia_bmp_ifv_family_bmp_3",
    artillery: "russia_2s19_msta_s_2s19m2",
    airDefense: "russia_pantsir_pantsir_sm",
    supply: "russia_ural_4320_general_resupply",
    aircraft: "russia_mig_29_fulcrum_mig_29smt",
  },
  china: {
    infantry: "russia_rifle_squad",
    tank: "china_type_99_ztz_99a",
    helicopter: "china_z_10_attack_helicopter",
    transport: "china_zbl_08_wheeled_ifv",
    artillery: "china_plz_05_chinese_tracked_155_mm_howitzer",
    airDefense: "china_fk2000_wheeled_air_defense",
    supply: "china_sx2190_general_resupply",
    aircraft: "china_j_10_vigorous_dragon_j_10c",
  },
  eastern: {
    infantry: "eastern_rifle_squad",
    tank: "eastern_t_90_t_90m_proryv",
    helicopter: "eastern_ka_52_alligator_ka_52m",
    transport: "eastern_bmp_ifv_family_bmp_3",
    artillery: "eastern_2s19_msta_s_2s19m2",
    airDefense: "eastern_pantsir_pantsir_sm",
    supply: "eastern_ural_4320_general_resupply",
    aircraft: "eastern_mig_29_fulcrum_mig_29smt",
  },
  europe: {
    infantry: "rifle_squad",
    tank: "europe_leopard_2_2a7v",
    helicopter: "europe_ec665_tiger_had",
    transport: "europe_cv90_cv9040c",
    artillery: "europe_pzh_2000_tracked_155_mm_howitzer",
    airDefense: "europe_boxer_skyranger_30_gun_and_missile_air_defense",
    supply: "europe_man_hx_general_resupply",
    aircraft: "f_16c_block_50",
  },
};

/**
 * #967, an army as the networks know it and as Armata's engine does. The networks' army input (and a save's armies,
 * the maps' `?army=`) still say "eastern" for East's T-90 / BMP-3 roster, which the engine since its api 3 build calls
 * Russia (it refuses "eastern" as a faction). China is an army no network has met.
 */
export const networkArmy = (faction: string | null): string | null => (faction === "russia" ? "eastern" : faction);
export const engineFaction = (army: string): string => (army === "eastern" ? "russia" : army);

/** The faction's machine of each kind (an unknown faction: West's). */
export const variantsOf = (faction: string | null): Record<ArmataKind, string> => VARIANTS[faction ?? "us"] ?? VARIANTS.us!;

/**
 * The carrier a faction's squad is bought in: Armata's skirmish sells squads only aboard a carrier (a squad on foot is
 * refused as "not_offered", #733), so "infantry" is a squad in the faction's IFV, lite's pairing.
 */
export const SQUAD_CARRIERS: Record<string, string> = {
  us: "us_m2_bradley_ifv_m2a4",
  russia: "russia_bmp_ifv_family_bmp_3",
  china: "china_zbl_08_wheeled_ifv",
  eastern: "eastern_bmp_ifv_family_bmp_3",
  europe: "europe_cv90_cv9040c",
};

export const squadCarrierOf = (faction: string | null): string => SQUAD_CARRIERS[faction ?? "us"] ?? SQUAD_CARRIERS.us!;

/** The kind a unit of Armata's counts as: its category and roles, as near as the eight come. */
export function kindOfInfo(info: Pick<UnitInfo, "category" | "roles" | "seats"> | undefined): ArmataKind {
  if (!info) return "infantry";
  const roles = info.roles;
  if (roles.includes("air_defense")) return "airDefense";
  if (roles.includes("logistics")) return "supply";
  switch (info.category) {
    case "inf":
      return "infantry";
    case "hel":
      return "helicopter";
    case "air":
      return "aircraft";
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
export function kindOfKey(units: Record<string, UnitInfo>, key: string): ArmataKind {
  for (const variant of Object.values(VARIANTS)) {
    const kind = ARMATA_KINDS.find((each) => variant[each] === key);
    if (kind) return kind;
  }
  return kindOfInfo(units[key]);
}

/**
 * The enemy as the commander weighs it (#733): its units by class, aircraft apart from helicopters (only air defence
 * answers either), and the answer to each (`COUNTERS`): what the commander buys when it counters.
 */
export const THREATS = ["infantry", "tank", "transport", "helicopter", "aircraft", "artillery", "airDefense"] as const;
export type Threat = (typeof THREATS)[number];

export function threatOf(units: Record<string, UnitInfo>, key: string): Threat {
  const info = units[key];
  if (info?.category === "air") return "aircraft";
  const kind = kindOfKey(units, key);
  // a supply truck: a soft vehicle, as an IFV is
  return kind === "supply" ? "transport" : kind;
}

/** What answers each threat: air defence against anything that flies, tanks against armour, IFVs against infantry, helicopters against guns. */
export const COUNTERS: Record<Threat, ArmataKind> = {
  infantry: "transport",
  tank: "tank",
  transport: "tank",
  helicopter: "airDefense",
  aircraft: "airDefense",
  artillery: "helicopter",
  airDefense: "tank",
};
