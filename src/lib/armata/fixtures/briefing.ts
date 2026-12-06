import type { z } from "zod";
import type { BriefingSchema } from "@/schemas/armata/briefing";

/**
 * A briefing shaped like the developer docs' example, for the sample views in sample-views.json (Blue, `us`):
 * the same objectives, a shop of real catalog entries (names, costs, hull hp from the game's catalog).
 */
export const sampleBriefing: z.input<typeof BriefingSchema> = {
  api: 1,
  you: 0,
  players: [
    { id: "blue-1", side: "blue", faction: "us", controller: "human" },
    { id: "red-1", side: "red", faction: "eastern", controller: "active_ai" },
  ],
  map: { size: [2000, 1500] },
  rules: {
    tick_hz: 10,
    commands: { orders_per_s: 8, note_max_bytes: 280 },
    catalog: [
      {
        units: {
          rifle_squad: {
            name: "Rifle Squad",
            sensors: { ground_m: 600 },
            description: "Eight riflemen with a light machine gun and anti-tank rockets.",
            roles: ["infantry"],
            cost: 90,
            roster: { factions: ["us", "europe"], category: "inf", family_name: "Rifle Squad", variant: "Rifle Squad" },
            body: { squad: { slots: ["leader", "rifleman", "gunner", "at", "rifleman", "rifleman", "rifleman", "medic"] } },
          },
          us_army_scouts_light_patrol: {
            name: "Army Scouts",
            sensors: { ground_m: 750 },
            roles: ["recon"],
            cost: 80,
            roster: { factions: ["us"], category: "rec" },
            body: { squad: { slots: ["scout", "scout", "scout"] } },
          },
          us_m2_bradley_ifv_m2a4: {
            name: "M2A4 Bradley",
            roles: ["light_vehicle"],
            cost: 220,
            roster: { factions: ["us"], category: "veh" },
            body: { hull: { hp: 90 } },
            capabilities: { carriage: { seats: 8 }, smoke: {} },
          },
          us_m1_abrams_sep_v2: {
            name: "M1A2 SEP v2",
            sensors: { ground_m: 350 },
            roles: ["mbt"],
            cost: 320,
            roster: { factions: ["us"], category: "veh" },
            body: { hull: { hp: 160 } },
          },
          us_m977_hemtt_general_resupply: {
            name: "M977 HEMTT",
            roles: ["logistics"],
            cost: 150,
            roster: { factions: ["us"], category: "sup" },
            body: { hull: { hp: 60 } },
            capabilities: { deploy: {}, supply: {} },
          },
          us_m270_mlrs_m270a2: {
            name: "M270A2 MLRS",
            roles: ["artillery"],
            cost: 370,
            roster: { factions: ["us"], category: "sup" },
            body: { hull: { hp: 125 } },
          },
          us_ea_18g_growler_electronic_warfare_aircraft: {
            name: "EA-18G Growler",
            roles: ["recon"],
            cost: 380,
            roster: { factions: ["us"], category: "air" },
            body: { hull: { hp: 120 } },
          },
          us_force_recon_recon_patrol: {
            name: "Force Recon",
            roles: ["recon"],
            cost: 100,
            roster: { factions: ["us"], category: "rec" },
            body: { squad: { slots: ["scout", "scout", "scout"] } },
          },
          us_future_unit: { name: "Not yet", roles: [], cost: 50, planned: true, roster: { factions: ["us"], category: "veh" } },
          eastern_rifle_squad: {
            name: "Motor Rifle Squad",
            roles: ["infantry"],
            cost: 90,
            roster: { factions: ["eastern"], category: "inf" },
            body: { squad: { slots: ["leader", "rifleman", "rifleman", "gunner", "at", "rifleman", "rifleman", "rifleman"] } },
          },
          eastern_ural_4320_general_resupply: {
            name: "Ural-4320",
            roles: ["logistics"],
            cost: 140,
            roster: { factions: ["eastern"], category: "sup" },
            body: { hull: { hp: 55 } },
          },
        },
      },
    ],
  },
  match_rules: { credits_per_minute: 200, starting_minutes: 4, preparation_s: 3600, max_units: 30, capture_s: 30 },
  sites: {
    entries: [
      { side: "blue", center: [1000, 1490], yaw: -1.57 },
      { side: "red", center: [1000, 10], yaw: 1.57 },
    ],
    objectives: [
      { id: "crossroads", center: [887.75, 900], radius_m: 50, kind: "junction" },
      { id: "bridge", center: [794, 294], radius_m: 50, kind: "bridge" },
      { id: "hill", center: [160, 220], radius_m: 50, kind: "hill" },
    ],
  },
  lanes: [
    { side: "blue", lane: 1, holder: "blue-1" },
    { side: "red", lane: 1, holder: "red-1" },
  ],
};
