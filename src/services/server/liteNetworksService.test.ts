import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/pglite";
import { ConflictError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { DEFAULT_CONFIG, DEFAULT_REWARDS } from "@/lib/lite/defaults";
import { LITE_SAVE_VERSION, TINY_SAVE_VERSION, type LiteSave } from "@/schemas/entities/lite";
import { SaveLiteNetworkRequestSchema } from "@/schemas/api/lite";

vi.mock("@/lib/db", async () => ({ db: await createTestDb() }));

const { db } = await import("@/lib/db");
const { users, liteNetworks, tnnNetworks } = await import("@/lib/db/schema");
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
    await expect(agents.createAgent(viewer, { name: "Net", credential, commander: "lite", liteNetworkId: theirs.id })).rejects.toThrow(/isn't yours nor shared/);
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

  it("shows its owner's saves on /networks to anyone, with their numbers, who trained them and as a file; anyone's agent plays them (#910)", async () => {
    const [eve, fay] = await db
      .insert(users)
      .values([{ email: "eve@example.com", name: "Eve Moreau", status: "approved" }, { email: "fay@example.com", status: "approved" }])
      .returning({ id: users.id });
    const owner = { sub: eve!.id };
    const judged = { ...stats(815, 36), maps: 40, judged: 815, against: { "ai:hard": { wins: 10, maps: 10 }, sentinel: { wins: 6, maps: 10 } } };
    const kept = await lite.saveLiteNetwork(owner, { name: "E.Commander.815", save: { ...save(817), slots: [{ kind: "reserve", params: [1, 2, 3] }, { kind: "commander", params: [4, 5] }], history: [judged] } });
    const [tiny] = await db
      .insert(liteNetworks)
      .values({ ownerId: owner.sub, name: "Tiny", generation: 1, hidden: 32, save: { ...save(1), version: TINY_SAVE_VERSION } })
      .returning({ id: liteNetworks.id });
    expect(kept.exposed).toBe(false);
    expect(await lite.listExposedLiteNetworks()).toEqual([]);
    await expect(lite.getExposedLiteSave(kept.id)).rejects.toBeInstanceOf(NotFoundError);

    // its owner only
    await expect(lite.setExposedLiteNetwork({ sub: fay!.id }, kept.id, true)).rejects.toBeInstanceOf(NotFoundError);
    expect(await lite.setExposedLiteNetwork(owner, kept.id, true)).toMatchObject({ exposed: true, named: true });
    await lite.setExposedLiteNetwork(owner, tiny!.id, true);
    const shown = await lite.listExposedLiteNetworks();
    // a save of lite's own simulator plays nowhere now: not listed
    expect(shown).toEqual([
      {
        id: kept.id,
        name: "E.Commander.815",
        generation: 817,
        hidden: 32,
        networks: 2,
        weights: 5,
        wins: 36,
        maps: 40,
        judged: 815,
        against: judged.against,
        exposedAt: expect.any(String),
        trainedBy: "Eve Moreau",
      },
    ]);
    expect(shown[0]).not.toHaveProperty("ownerId");
    expect(JSON.stringify(shown)).not.toContain("eve@example.com");
    // #910: another's agent may play it while it is shown (a save of lite's own simulator still can't)
    const agents = await import("@/services/server/agentsService");
    const borrower = { sub: fay!.id, role: "user" as const };
    const borrowed = await agents.createAgent(borrower, { name: "Borrowed", credential: "dddddddddddddddddddddddddddddddd", commander: "lite", liteNetworkId: kept.id });
    expect(borrowed).toMatchObject({ commander: "lite", liteNetworkId: kept.id });
    await expect(agents.updateAgent(borrower, borrowed.id, { liteNetworkId: tiny!.id })).rejects.toThrow(/can't play Armata/);
    // shown again: it keeps its place
    const since = shown[0]!.exposedAt;
    await lite.setExposedLiteNetwork(owner, kept.id, true);
    expect((await lite.listExposedLiteNetworks())[0]!.exposedAt).toBe(since);
    // #914: one shown before its owner was told their name goes with it (before #910) names no one, until they tick it
    // again (its place kept)
    await db.update(liteNetworks).set({ ownerNamed: false }).where(eq(liteNetworks.id, kept.id));
    expect((await lite.listExposedLiteNetworks())[0]!.trainedBy).toBeNull();
    expect((await lite.listLiteNetworks(owner)).find((item) => item.id === kept.id)).toMatchObject({ exposed: true, named: false });
    expect((await lite.setExposedLiteNetwork(owner, kept.id, true)).named).toBe(true);
    expect((await lite.listExposedLiteNetworks())[0]).toMatchObject({ exposedAt: since, trainedBy: "Eve Moreau" });
    // as a file: its networks and settings, its history left out
    expect(await lite.getExposedLiteSave(kept.id)).toMatchObject({ generation: 817, slots: [{ params: [1, 2, 3] }, { params: [4, 5] }], history: [] });
    await expect(lite.getExposedLiteSave(tiny!.id)).rejects.toBeInstanceOf(NotFoundError);

    expect(await lite.setExposedLiteNetwork(owner, kept.id, false)).toMatchObject({ exposed: false, named: false });
    expect(await lite.listExposedLiteNetworks()).toEqual([]);
    await expect(lite.getExposedLiteSave(kept.id)).rejects.toBeInstanceOf(NotFoundError);
    // taken off: the agent that picked it keeps it, no other picks it now
    expect((await agents.getAgentRow(borrower, borrowed.id)).liteNetworkId).toBe(kept.id);
    const credential = "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
    await expect(agents.createAgent(borrower, { name: "Late", credential, commander: "lite", liteNetworkId: kept.id })).rejects.toThrow(/isn't yours nor shared/);
    // #917: switched to another commander and back, the agent picks it again (it never left it)
    await agents.updateAgent(borrower, borrowed.id, { commander: "scripted" });
    expect(await agents.updateAgent(borrower, borrowed.id, { commander: "lite", liteNetworkId: kept.id })).toMatchObject({ commander: "lite", liteNetworkId: kept.id });
    // #928: nor is it slipped in under another commander, to be "the one it holds" once switched
    await expect(agents.createAgent(borrower, { name: "Sly", credential, commander: "claude", liteNetworkId: kept.id })).rejects.toThrow(/isn't yours nor shared/);
    const sly = await agents.createAgent(borrower, { name: "Sly", credential, commander: "claude" });
    await expect(agents.updateAgent(borrower, sly.id, { liteNetworkId: kept.id })).rejects.toThrow(/isn't yours nor shared/);
    await expect(agents.updateAgent(borrower, sly.id, { commander: "tnn", liteNetworkId: kept.id })).rejects.toThrow(/isn't yours nor shared/);
    await expect(agents.updateAgent(borrower, sly.id, { commander: "lite" })).rejects.toThrow(/Pick the network/);
  });

  it("lets an account an admin switched on play any player's network, shown or not (#925)", async () => {
    const agents = await import("@/services/server/agentsService");
    const usersService = await import("@/services/server/usersService");
    const [owner, david, other, boss] = await db
      .insert(users)
      .values([
        { email: "own925@example.com", status: "approved", name: "Owner Name" },
        { email: "david925@example.com", status: "approved" },
        { email: "other925@example.com", status: "approved" },
        { email: "boss925@example.com", status: "approved", role: "admin" },
      ])
      .returning({ id: users.id });
    const ownerSave = await lite.saveLiteNetwork({ sub: owner!.id }, { name: "Owner's", save: save(812) });
    const [oldSave] = await db
      .insert(liteNetworks)
      .values({ ownerId: owner!.id, name: "Old tiny", generation: 1, hidden: 32, save: { ...save(1), version: TINY_SAVE_VERSION } })
      .returning({ id: liteNetworks.id });
    const [net] = await db
      .insert(tnnNetworks)
      .values({ ownerId: owner!.id, name: "Owner's tiny net", hidden: 6, inputVersion: 1, weights: [0.1, 0.2] })
      .returning({ id: tnnNetworks.id });
    const viewer = { sub: david!.id, role: "user" as const };
    const credential = "92592592592592592592592592592592";

    // off: none listed, none accepted
    expect(await agents.listOtherNetworks(viewer)).toEqual({ tnn: [], lite: [] });
    await expect(agents.createAgent(viewer, { name: "D", credential, commander: "lite", liteNetworkId: ownerSave.id })).rejects.toThrow(/isn't yours nor shared/);

    // only an admin switches it
    await expect(usersService.setSeesAllNetworks({ sub: other!.id, role: "user" }, david!.id, true)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await usersService.setSeesAllNetworks({ sub: boss!.id, role: "admin" }, david!.id, true)).toMatchObject({ seesAllNetworks: true });

    const listed = await agents.listOtherNetworks(viewer);
    expect(listed.lite.find((network) => network.id === ownerSave.id)).toEqual({ id: ownerSave.id, name: "Owner's", hidden: 32, generation: 812, wins: 2, maps: 3 });
    // a save of lite's own simulator can't play Armata: not listed; and never who owns them
    expect(listed.lite.some((network) => network.id === oldSave!.id)).toBe(false);
    expect(listed.tnn.find((network) => network.id === net!.id)).toMatchObject({ name: "Owner's tiny net" });
    expect(JSON.stringify(listed)).not.toContain("Owner Name");
    // the owner's own aren't "other players'" to them
    expect((await agents.listOtherNetworks({ sub: owner!.id, role: "user" })).lite).toEqual([]);

    const agent = await agents.createAgent(viewer, { name: "D", credential, commander: "lite", liteNetworkId: ownerSave.id });
    expect(agent).toMatchObject({ liteNetworkId: ownerSave.id });
    expect(await agents.updateAgent(viewer, agent.id, { commander: "tnn", networkId: net!.id })).toMatchObject({ networkId: net!.id });

    // off again: what it holds stays, nothing new is picked
    await usersService.setSeesAllNetworks({ sub: boss!.id, role: "admin" }, david!.id, false);
    expect(await agents.listOtherNetworks(viewer)).toEqual({ tnn: [], lite: [] });
    expect(await agents.updateAgent(viewer, agent.id, { commander: "tnn", networkId: net!.id })).toMatchObject({ networkId: net!.id });
    await expect(agents.updateAgent(viewer, agent.id, { commander: "lite", liteNetworkId: ownerSave.id })).resolves.toMatchObject({ liteNetworkId: ownerSave.id });
    const second = await lite.saveLiteNetwork({ sub: owner!.id }, { name: "Owner's second", save: save(900) });
    await expect(agents.updateAgent(viewer, agent.id, { commander: "lite", liteNetworkId: second.id })).rejects.toThrow(/isn't yours nor shared/);
  });

  it("takes a request's save as the page's Import does (a name trimmed, an old save's networks dropped)", () => {
    const parsed = SaveLiteNetworkRequestSchema.parse({ name: "  Kept  ", save: { version: 1, config: { ...DEFAULT_CONFIG } } });
    expect(parsed.name).toBe("Kept");
    expect(parsed.save.slots).toEqual([]);
    expect(SaveLiteNetworkRequestSchema.safeParse({ name: " ", save: save(1) }).success).toBe(false);
  });
});
