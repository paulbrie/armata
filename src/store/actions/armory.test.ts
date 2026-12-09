import { beforeEach, describe, expect, it, vi } from "vitest";
import { $armory, initialArmoryState } from "@/store/subjects";
import { loadArmory, setArmoryFilter, sortArmory, toggleArmoryUnit } from "@/store/actions/armory";
import { armoryApiClient } from "@/services/client/armory-api-client";
import { ApiError } from "@/services/client/base-api-client";
import type { ArmoryUnit } from "@/schemas/api/armory";

const unit = (patch: Partial<ArmoryUnit> = {}): ArmoryUnit => ({
  key: "vbl",
  name: "VBL",
  variant: null,
  description: null,
  factions: ["europe"],
  category: "rec",
  roles: ["recon"],
  cost: 90,
  hp: 45,
  soldiers: null,
  armour: null,
  weight: null,
  movement: "wheeled",
  speedKmh: 100,
  seats: 3,
  sightM: { ground: 650, lowAir: null, highAir: null },
  concealment: 1.8,
  weapons: [],
  ...patch,
});

describe("armory actions", () => {
  beforeEach(() => {
    $armory.next(initialArmoryState());
    vi.restoreAllMocks();
  });

  it("loads the catalogue once", async () => {
    const load = vi.spyOn(armoryApiClient, "load").mockResolvedValue({ units: [unit()] });
    await loadArmory();
    await loadArmory();
    expect(load).toHaveBeenCalledTimes(1);
    expect($armory.getValue()).toMatchObject({ status: "ready", units: [{ key: "vbl" }] });
  });

  it("keeps a failure's message and tries again next time", async () => {
    vi.spyOn(armoryApiClient, "load").mockRejectedValueOnce(new ApiError("The server could not make the map: boom", 503, "unavailable"));
    await loadArmory();
    expect($armory.getValue()).toMatchObject({ status: "error", error: "Something went wrong. Try again." });
    vi.spyOn(armoryApiClient, "load").mockResolvedValue({ units: [unit()] });
    await loadArmory();
    expect($armory.getValue().status).toBe("ready");
  });

  it("sorts a figure largest first, flips on the same column, names A to Z", () => {
    sortArmory("range");
    expect($armory.getValue().filter).toMatchObject({ sort: "range", descending: true });
    sortArmory("range");
    expect($armory.getValue().filter).toMatchObject({ sort: "range", descending: false });
    sortArmory("name");
    expect($armory.getValue().filter).toMatchObject({ sort: "name", descending: false });
  });

  it("filters and opens a unit", () => {
    setArmoryFilter({ faction: "us", query: "tank" });
    expect($armory.getValue().filter).toMatchObject({ faction: "us", category: "all", query: "tank" });
    toggleArmoryUnit("vbl");
    expect($armory.getValue().open).toBe("vbl");
    toggleArmoryUnit("vbl");
    expect($armory.getValue().open).toBeNull();
  });
});
