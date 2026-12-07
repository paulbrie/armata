import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/pglite";
import { ValidationError } from "@/lib/errors";

vi.mock("@/lib/db", async () => ({ db: await createTestDb() }));
vi.mock("@/lib/env", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/env")>();
  return { ...actual, env: actual.parseEnv({ ...process.env, SERVER_TRAINING: "off" }) };
});

const { db } = await import("@/lib/db");
const { tnnTrainings, users } = await import("@/lib/db/schema");
const { eq } = await import("drizzle-orm");
const tnn = await import("@/services/server/tnnService");

describe("tnnService where the server doesn't play trainings (production, #456)", () => {
  let ana: { sub: string; role: "user" };

  beforeAll(async () => {
    const [row] = await db.insert(users).values({ email: "ana@example.com", status: "approved" }).returning({ id: users.id });
    ana = { sub: row!.id, role: "user" };
  });

  it("says so, sends a training that doesn't say where to a browser, and refuses the server", async () => {
    expect(tnn.serverTraining()).toBe(false);
    const training = await tnn.createTraining(ana, { name: "Here", config: { generations: 2 } });
    expect(training.runner).toBe("browser");
    await expect(tnn.createTraining(ana, { name: "There", config: { generations: 2 }, runner: "server" })).rejects.toThrow(/played in your browser/);
    await expect(tnn.createTraining(ana, { name: "There", config: { generations: 2 }, runner: "server" })).rejects.toBeInstanceOf(ValidationError);
  });

  it("carries on a server training (from before) only in a browser", async () => {
    const training = await tnn.createTraining(ana, { name: "Old", config: { generations: 2 } });
    // one queued for the server before production stopped playing them
    await db.update(tnnTrainings).set({ runner: "server", status: "stopped" }).where(eq(tnnTrainings.id, training.id));
    await expect(tnn.trainingAction(ana, training.id, { action: "resume" })).rejects.toThrow(/carry it on in this browser/);
    await expect(tnn.trainingAction(ana, training.id, { action: "resume", runner: "server" })).rejects.toBeInstanceOf(ValidationError);
    const { training: resumed } = await tnn.trainingAction(ana, training.id, { action: "resume", runner: "browser" });
    expect(resumed).toMatchObject({ runner: "browser", status: "queued" });
  });
});
