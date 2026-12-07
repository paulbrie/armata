import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/pglite";
import { ConflictError, NotFoundError, UnauthorizedError } from "@/lib/errors";

vi.mock("@/lib/db", async () => ({ db: await createTestDb() }));

const { db } = await import("@/lib/db");
const { labBridges, users } = await import("@/lib/db/schema");
const bridges = await import("@/services/server/labBridgeService");
const { bridgeHub } = await import("@/lib/lab-bridge/hub");
const { MAX_BRIDGES } = await import("@/schemas/entities/lab-bridge");

describe("labBridgeService: a /lab tab paired with an agent", () => {
  let ana: { sub: string; role: "admin" };
  let bob: { sub: string; role: "user" };

  beforeAll(async () => {
    const rows = await db.insert(users).values([{ email: "ana@example.com", role: "admin", status: "approved" }, { email: "bob@example.com", status: "approved" }]).returning({ id: users.id });
    ana = { sub: rows[0]!.id, role: "admin" };
    bob = { sub: rows[1]!.id, role: "user" };
  });

  it("makes a code that works once, before it expires, and stores only hashes", async () => {
    const { bridge, code } = await bridges.createBridge(ana);
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    expect(bridge).toMatchObject({ agent: null, closed: false });
    expect(bridge.codeExpiresAt).not.toBeNull();

    await expect(bridges.claimBridge("AAAA-AAAA", "Claude")).rejects.toBeInstanceOf(UnauthorizedError);
    await expect(bridges.claimBridge("nonsense", "Claude")).rejects.toBeInstanceOf(UnauthorizedError);
    // typed loosely: lower case, no dash
    const claimed = await bridges.claimBridge(code.toLowerCase().replace("-", " "), " Claude <b>on the box</b> ");
    expect(claimed.bridge).toMatchObject({ id: bridge.id, agent: "Claude bon the box/b", codeExpiresAt: null });
    expect(claimed.agentToken).toMatch(/^alb_[A-Za-z0-9_-]{43}$/);
    await expect(bridges.claimBridge(code, "Another")).rejects.toBeInstanceOf(UnauthorizedError);
    expect(JSON.stringify(await db.select().from(labBridges))).not.toContain(claimed.agentToken);

    // the agent acts as a plain user, never as the admin who paired
    const agent = await bridges.requireBridgeAgent(claimed.agentToken);
    expect(agent.viewer).toEqual({ sub: ana.sub, role: "user" });

    const expired = await bridges.createBridge(ana);
    await db.update(labBridges).set({ codeExpiresAt: new Date(Date.now() - 1000) });
    await expect(bridges.claimBridge(expired.code, "Late")).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("is its person's alone, and a disconnect ends the agent's token at once", async () => {
    const { bridge, code } = await bridges.createBridge(bob);
    const { agentToken } = await bridges.claimBridge(code, "Claude");
    await expect(bridges.getBridge(ana, bridge.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(bridges.closeBridge(ana, bridge.id)).rejects.toBeInstanceOf(NotFoundError);
    expect(await bridges.getBridge(bob, bridge.id)).toMatchObject({ agent: "Claude" });

    await bridges.closeBridge(bob, bridge.id);
    await expect(bridges.requireBridgeAgent(agentToken)).rejects.toBeInstanceOf(UnauthorizedError);
    await expect(bridges.getBridge(bob, bridge.id)).rejects.toBeInstanceOf(NotFoundError);
    for (const token of [null, "", "Bearer x", `alb_${"a".repeat(43)}`]) await expect(bridges.requireBridgeAgent(token)).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it(`keeps ${MAX_BRIDGES} pairings open a person at most, closing the one used the longest ago`, async () => {
    const made = [];
    for (let i = 0; i <= MAX_BRIDGES; i++) made.push(await bridges.createBridge(bob));
    const open = (await db.select().from(labBridges)).filter((row) => row.userId === bob.sub && !row.closedAt);
    expect(open).toHaveLength(MAX_BRIDGES);
    await expect(bridges.getBridge(bob, made[0]!.bridge.id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("runs the server's commands as the person (the tab hears of them), and sends the tab's to it", async () => {
    const { code } = await bridges.createBridge(bob);
    const { agentToken } = await bridges.claimBridge(code, "Claude");
    const agent = await bridges.requireBridgeAgent(agentToken);
    // the tab's commands: refused while it isn't listening
    await expect(bridges.runBridgeCommand(agent, { type: "state" })).rejects.toBeInstanceOf(ConflictError);

    const queued = (await bridges.runBridgeCommand(agent, {
      type: "train",
      name: "Wide",
      config: { hidden: 8, generations: 5, difficulty: "medium" },
    })) as { training: { id: string; runner: string; status: string; generationsPlayed: number } };
    expect(queued.training).toMatchObject({ runner: "browser", status: "queued", generationsPlayed: 0 });
    const list = (await bridges.runBridgeCommand(agent, { type: "trainings" })) as { trainings: { id: string; history?: unknown }[] };
    expect(list.trainings.map((training) => training.id)).toEqual([queued.training.id]);
    expect(list.trainings[0]).not.toHaveProperty("history");
    await expect(bridges.runBridgeCommand(agent, { type: "keep", id: queued.training.id, name: "Too soon" })).rejects.toBeInstanceOf(ConflictError);
    expect(await bridges.runBridgeCommand(agent, { type: "stop", id: queued.training.id })).toMatchObject({ training: { status: "stopped" } });

    const notices = await bridgeHub.take(agent.bridge.id, 0);
    expect(notices.map((item) => item.notice)).toEqual([
      "Queued the training “Wide” for this browser (5 generations, 8 hidden, against medium)",
      "Looked at the trainings",
      "Stopped the training “Wide”",
    ]);

    // answered once it listens
    const look = bridgeHub.take(agent.bridge.id, 20_000);
    const asked = bridges.runBridgeCommand(agent, { type: "cores", count: 4 });
    const [delivered] = await look;
    bridgeHub.answer(agent.bridge.id, { id: delivered!.id, ok: true, data: { coresToUse: 4 } });
    await expect(asked).resolves.toEqual({ coresToUse: 4 });
  });
});
