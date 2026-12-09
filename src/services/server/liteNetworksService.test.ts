import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/pglite";
import { ConflictError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { DEFAULT_CONFIG, DEFAULT_REWARDS } from "@/lib/lite/defaults";
import { LITE_SAVE_VERSION, TINY_SAVE_VERSION, type LiteSave } from "@/schemas/entities/lite";
import { SaveLiteNetworkRequestSchema } from "@/schemas/api/lite";

vi.mock("@/lib/db", async () => ({ db: await createTestDb() }));

const { db } = await import("@/lib/db");
const { users, liteNetworks } = await import("@/lib/db/schema");
const lite = await import("@/services/server/liteNetworksService");

const stats = (generation: number, wins: number) => ({
  generation,
  meanReward: 1,
  evalReward: 2,
  commanderReward: 3,
  scoreBlue: 100,
  scoreRed: 50,
  zonesBlue: 2,
  zonesRed: 1,
  aliveBlue: 6,
  aliveRed: 3,
  wins,
  maps: 3,
  slots: [{ kind: "tank" as const, reward: 4 }],
  ms: 500,
});

const save = (generation: number): LiteSave => ({
  version: LITE_SAVE_VERSION,
  config: { ...DEFAULT_CONFIG, hidden: 32 },
  rewards: DEFAULT_REWARDS,
  generation,
  slots: [{ kind: "tank", params: [0.5, -0.25, 1] }],
  history: [stats(generation - 1, 1), stats(generation, 2)],
});

describe("liteNetworksService (/lite's networks on the server)", () => {
  let ana: { sub: string };
  let bob: { sub: string };

  beforeAll(async () => {
    const rows = await db
      .insert(users)
      .values([{ email: "ana@example.com", status: "approved" }, { email: "bob@example.com", status: "approved" }])
      .returning({ id: users.id });
    ana = { sub: rows[0]!.id };
    bob = { sub: rows[1]!.id };
  });

  let id: string;

  it("saves a page's networks under a name, and lists them without the networks, newest first", async () => {
    const first = await lite.saveLiteNetwork(ana, { name: "Gen 200", save: save(200) });
    id = first.id;
    expect(first).toMatchObject({ name: "Gen 200", generation: 200, hidden: 32, units: Object.values(DEFAULT_CONFIG.blue).reduce((sum, n) => sum + n, 0), wins: 2, maps: 3 });
    const fresh = await lite.saveLiteNetwork(ana, { name: "Fresh", save: { ...save(0), history: [] } });
    expect(fresh).toMatchObject({ generation: 0, wins: null, maps: null });
    const listed = await lite.listLiteNetworks(ana);
    expect(listed.map((network) => network.name)).toEqual(["Fresh", "Gen 200"]);
    expect(listed[1]).not.toHaveProperty("save");
  });

  it("gives back the whole save, to its owner only", async () => {
    const { network, save: back } = await lite.getLiteNetwork(ana, id);
    expect(network.name).toBe("Gen 200");
    expect(back).toEqual(save(200));
    await expect(lite.getLiteNetwork(bob, id)).rejects.toBeInstanceOf(NotFoundError);
    expect(await lite.listLiteNetworks(bob)).toEqual([]);
  });

  it("loads a save kept under an older save version as Import would (its settings, no networks)", async () => {
    const [old] = await db
      .insert(liteNetworks)
      .values({ ownerId: ana.sub, name: "Before the armies", generation: 50, hidden: 16, save: { version: 1, config: { ...DEFAULT_CONFIG } } })
      .returning({ id: liteNetworks.id });
    const { save: back } = await lite.getLiteNetwork(ana, old!.id);
    expect(back).toMatchObject({ version: LITE_SAVE_VERSION, generation: 0, slots: [] });
    await lite.deleteLiteNetwork(ana, old!.id);
  });

  it("deletes it for its owner only", async () => {
    await expect(lite.deleteLiteNetwork(bob, id)).rejects.toBeInstanceOf(NotFoundError);
    await lite.deleteLiteNetwork(ana, id);
    await expect(lite.getLiteNetwork(ana, id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("keeps at most LITE_SAVES_MAX per person", async () => {
    const values = Array.from({ length: lite.LITE_SAVES_MAX }, (_, n) => ({ ownerId: bob.sub, name: `n${n}`, generation: 0, hidden: 16, save: save(1) }));
    await db.insert(liteNetworks).values(values);
    await expect(lite.saveLiteNetwork(bob, { name: "one more", save: save(1) })).rejects.toBeInstanceOf(ConflictError);
  });

  it("doesn't pass the limit with saves sent at once (#733: counted and kept in one transaction)", async () => {
    await db.delete(liteNetworks).where(eq(liteNetworks.ownerId, bob.sub));
    const values = Array.from({ length: lite.LITE_SAVES_MAX - 2 }, (_, n) => ({ ownerId: bob.sub, name: `n${n}`, generation: 0, hidden: 16, save: save(1) }));
    await db.insert(liteNetworks).values(values);
    const tries = await Promise.allSettled(Array.from({ length: 5 }, (_, n) => lite.saveLiteNetwork(bob, { name: `at once ${n}`, save: save(1) })));
    expect(tries.filter((each) => each.status === "fulfilled")).toHaveLength(2);
    expect(tries.filter((each) => each.status === "rejected" && each.reason instanceof ConflictError)).toHaveLength(3);
  });

  it("shows an admin's saves on the home page, several at once, to anyone, without their owner (#667, #669)", async () => {
    const admin = { ...ana, role: "admin" as const };
    expect(await lite.listHomeLiteNetworks()).toEqual([]);
    // #733: the home page's battle plays Armata's battles on Lite Sim: a save of lite's own simulator (version 3) isn't one it plays
    const [row] = await db.insert(liteNetworks).values({ ownerId: ana.sub, name: "Home one", generation: 300, hidden: 32, save: { ...save(300), version: TINY_SAVE_VERSION } }).returning({ id: liteNetworks.id });
    const first = (await lite.listLiteNetworks(ana)).find((network) => network.id === row!.id)!;
    const second = await lite.saveLiteNetwork(ana, { name: "Home two", save: save(400) });
    expect(first.home).toBe(false);

    await expect(lite.setHomeLiteNetwork({ ...ana, role: "user" }, first.id, true)).rejects.toBeInstanceOf(ForbiddenError);
    // an admin shows only their own
    await expect(lite.setHomeLiteNetwork({ ...bob, role: "admin" }, first.id, true)).rejects.toBeInstanceOf(NotFoundError);
    // one not shown isn't anyone's to read
    await expect(lite.getHomeLiteSave(first.id)).rejects.toBeInstanceOf(NotFoundError);

    expect((await lite.setHomeLiteNetwork(admin, first.id, true)).home).toBe(true);
    await lite.setHomeLiteNetwork(admin, second.id, true);
    const shown = await lite.listHomeLiteNetworks();
    // #733: only the save of Armata's battles is listed (the one of lite's own simulator can't be played now)
    expect(shown).toEqual([{ id: second.id, name: "Home two", generation: 400, hidden: second.hidden, wins: 2, maps: 3 }]);
    expect(shown[0]).not.toHaveProperty("ownerId");
    const one = await lite.getHomeLiteSave(second.id);
    expect(one.network.name).toBe("Home two");
    // its networks and settings, its history left out
    expect(one.save).toMatchObject({ version: LITE_SAVE_VERSION, generation: 400, slots: save(400).slots, history: [] });
    await expect(lite.getHomeLiteSave(first.id)).rejects.toBeInstanceOf(NotFoundError);
    const listed = await lite.listLiteNetworks(ana);
    expect(listed.filter((network) => network.home).map((network) => network.name)).toEqual(["Home two", "Home one"]);

    await lite.setHomeLiteNetwork(admin, second.id, false);
    expect(await lite.listHomeLiteNetworks()).toEqual([]);
    await expect(lite.getHomeLiteSave(second.id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("lets an agent play one of its owner's saves that plays Armata, and gives it whole to the worker (#767)", async () => {
    const agents = await import("@/services/server/agentsService");
    const credential = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    // (ana and bob have as many saves as they may keep by now)
    const [cy, dan] = await db
      .insert(users)
      .values([{ email: "cy@example.com", status: "approved" }, { email: "dan@example.com", status: "approved" }])
      .returning({ id: users.id });
    const viewer = { sub: cy!.id, role: "user" as const };
    const mine = await lite.saveLiteNetwork(viewer, { name: "T8.104", save: save(104) });
    const theirs = await lite.saveLiteNetwork({ sub: dan!.id }, { name: "Dan's", save: save(3) });
    const [old] = await db
      .insert(liteNetworks)
      .values({ ownerId: viewer.sub, name: "Tiny", generation: 1, hidden: 32, save: { ...save(1), version: TINY_SAVE_VERSION } })
      .returning({ id: liteNetworks.id });
    await expect(agents.createAgent(viewer, { name: "Net", credential, commander: "lite" })).rejects.toThrow(/Pick the network/);
    await expect(agents.createAgent(viewer, { name: "Net", credential, commander: "lite", liteNetworkId: theirs.id })).rejects.toThrow(/isn't yours/);
    await expect(agents.createAgent(viewer, { name: "Net", credential, commander: "lite", liteNetworkId: old!.id })).rejects.toThrow(/can't play Armata/);
    const agent = await agents.createAgent(viewer, { name: "Net", credential, commander: "lite", liteNetworkId: mine.id });
    expect(agent).toMatchObject({ commander: "lite", liteNetworkId: mine.id, networkId: null });

    const played = await lite.getLiteNetworkForAgent(mine.id);
    expect(played).toMatchObject({ name: "T8.104", save: { generation: 104, history: [] } });
    // the save deleted: the agent has none (it says so when it starts), and the worker finds none
    await lite.deleteLiteNetwork(viewer, mine.id);
    expect((await agents.getAgentRow(viewer, agent.id)).liteNetworkId).toBeNull();
    expect(await lite.getLiteNetworkForAgent(mine.id)).toBeNull();
  });

  it("takes a request's save as the page's Import does (a name trimmed, an old save's networks dropped)", () => {
    const parsed = SaveLiteNetworkRequestSchema.parse({ name: "  Kept  ", save: { version: 1, config: { ...DEFAULT_CONFIG } } });
    expect(parsed.name).toBe("Kept");
    expect(parsed.save.slots).toEqual([]);
    expect(SaveLiteNetworkRequestSchema.safeParse({ name: " ", save: save(1) }).success).toBe(false);
  });
});
