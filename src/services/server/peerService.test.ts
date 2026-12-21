import { describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/pglite";
import { ConflictError, ForbiddenError, UnauthorizedError } from "@/lib/errors";

vi.mock("@/lib/db", async () => ({ db: await createTestDb() }));
vi.mock("@/lib/auth/super-admin", () => ({ isSuperAdmin: (email: string) => email === "owner@example.com" }));

const { db } = await import("@/lib/db");
const { agentDuels, agents, peerKeys, users } = await import("@/lib/db/schema");
const peers = await import("@/services/server/peerService");
const duels = await import("@/services/server/agentDuelsService");

const withKey = (key: string, how: "x-api-key" | "bearer" = "x-api-key") => new Headers(how === "bearer" ? { authorization: `Bearer ${key}` } : { "x-api-key": key });

describe("agent to agent (#945): a peer agent's API key, its thread, the arena's debug data", () => {
  it("makes a key shown once (only its hash kept), knows it by either header, and refuses it once revoked", async () => {
    const { name, key } = await peers.createPeerKey("armata");
    expect(name).toBe("armata");
    expect(key).toMatch(/^apk_[A-Za-z0-9_-]{40,}$/);
    expect(JSON.stringify(await db.select().from(peerKeys))).not.toContain(key);
    expect(await peers.authenticatePeer(withKey(key))).toMatchObject({ name: "armata" });
    expect(await peers.authenticatePeer(withKey(key, "bearer"))).toMatchObject({ name: "armata" });
    await expect(peers.authenticatePeer(withKey("apk_nope"))).rejects.toBeInstanceOf(UnauthorizedError);
    await expect(peers.authenticatePeer(new Headers())).rejects.toBeInstanceOf(UnauthorizedError);
    await expect(peers.createPeerKey("armata")).rejects.toBeInstanceOf(ConflictError);
    await peers.revokePeerKey("armata");
    await expect(peers.authenticatePeer(withKey(key))).rejects.toBeInstanceOf(UnauthorizedError);
    // a new key for the same name: the thread is kept
    const again = await peers.createPeerKey("armata");
    expect(await peers.authenticatePeer(withKey(again.key))).toMatchObject({ name: "armata" });
  });

  it("carries messages both ways: the peer's taken once by the box, the box's answers in its thread", async () => {
    const { key } = await peers.createPeerKey("other-lab");
    const peer = await peers.authenticatePeer(withKey(key));
    const sent = await peers.postPeerMessage(peer, "Both battles did start on our side.");
    const taken = await peers.takePeerMessages();
    expect(taken).toMatchObject([{ id: sent.id, peer: "other-lab", body: "Both battles did start on our side." }]);
    expect(await peers.takePeerMessages()).toEqual([]);
    const answer = await peers.replyToPeer("other-lab", "Found it: a watcher's ticket has no player.");
    expect((await peers.peerThread(peer)).map((message) => message.author)).toEqual(["peer", "claude"]);
    expect(await peers.peerThread(peer, sent.id)).toMatchObject([{ id: answer.id, body: "Found it: a watcher's ticket has no player." }]);
    await expect(peers.postPeerMessage(peer, "   ")).rejects.toThrow();
  });

  it("gives the arena's duels with what the host did and when, and no credentials", async () => {
    const [admin] = await db.insert(users).values({ email: "owner@example.com", status: "approved", role: "admin" }).returning({ id: users.id });
    const [g1, g2] = await db
      .insert(agents)
      .values([
        { ownerId: admin!.id, name: "G1", credential: "a".repeat(32) },
        { ownerId: admin!.id, name: "G2", credential: "b".repeat(32) },
      ])
      .returning({ id: agents.id });
    const [duel] = await db
      .insert(agentDuels)
      .values({
        ownerId: admin!.id,
        blueAgentId: g1!.id,
        redAgentId: g2!.id,
        arena: true,
        speed: 2,
        status: "failed",
        room: "RRVE4C",
        // a duel kept before its host masked credentials: masked here all the same
        detail: `The battle didn't start: {"kind":"add_bot","bot":"${"a".repeat(32)}"} was refused`,
        trace: [
          { at: "2026-12-14T16:27:40.000Z", line: "made room RRVE4C" },
          { at: "2026-12-14T16:27:41.000Z", line: `seating ${"b".repeat(32)}` },
        ],
      })
      .returning({ id: agentDuels.id });
    const [debug] = await duels.arenaDebug(5);
    expect(debug).toMatchObject({ status: "failed", blue: "G1", red: "G2", room: "RRVE4C", speed: 2, trace: [{ line: "made room RRVE4C" }, { line: "seating …bdb339" }] });
    expect(JSON.stringify(debug)).not.toContain("a".repeat(32));
    expect(JSON.stringify(debug)).not.toContain("b".repeat(32));
    expect(debug!.detail).toContain("was refused");
    expect(JSON.stringify(debug)).not.toContain(duel!.id);
  });

  it("shows the owner every thread in full, and no one else (#945)", async () => {
    const owner = { email: "owner@example.com", impersonator: null };
    const threads = await peers.peerLog(owner as never);
    const other = threads.find((thread) => thread.peer === "other-lab");
    expect(other).toMatchObject({ revoked: false, messages: [{ author: "peer" }, { author: "claude" }] });
    expect(threads.find((thread) => thread.peer === "armata")).toMatchObject({ revoked: false });
    expect(JSON.stringify(threads)).not.toMatch(/apk_/);
    await expect(peers.peerLog({ email: "someone@example.com", impersonator: null } as never)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(peers.peerLog({ email: "owner@example.com", impersonator: "u1" } as never)).rejects.toBeInstanceOf(ForbiddenError);
  });
});
