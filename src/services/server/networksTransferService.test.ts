import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/pglite";

vi.mock("@/lib/db", async () => ({ db: await createTestDb() }));
vi.mock("@/lib/env", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/env")>();
  return { ...actual, env: actual.parseEnv({ ...process.env, SUPER_ADMIN_EMAILS: "root@example.com" }) };
});

const { db } = await import("@/lib/db");
const { tnnNetworks } = await import("@/lib/db/schema");
const { eq } = await import("drizzle-orm");
const { createUser } = await import("@/services/server/usersService");
const { exportNetworks, importNetworks } = await import("@/services/server/networksTransferService");

describe("networksTransferService: every network from one server to another (#441)", () => {
  let root: { sub: string; email: string };
  let ana: string;

  beforeAll(async () => {
    root = { sub: (await createUser({ email: "root@example.com", role: "admin" })).user.id, email: "root@example.com" };
    ana = (await createUser({ email: "ana@example.com" })).user.id;
  });

  it("is for super admins alone (not an admin, not one viewing as someone else)", async () => {
    await expect(exportNetworks({ sub: ana, email: "boss@example.com" })).rejects.toThrow(/super admins/);
    const file = { format: "armata-tnn-networks" as const, formatVersion: 1 as const, exportedAt: new Date().toISOString(), networks: [] };
    await expect(importNetworks({ sub: ana, email: "ana@example.com", impersonator: root }, file)).rejects.toThrow(/super admins/);
  });

  const network = (ownerEmail: string, name: string, createdAt: string) => ({
    ownerEmail,
    name,
    hidden: 6,
    inputVersion: 6,
    weights: [0.5, -1, 2],
    generation: 12,
    exam: { games: 8, wins: 5, losses: 3, lead: 0.2, fitness: 1.5 },
    exposedAt: name === "R5.1" ? "2026-12-06T10:00:00.000Z" : null,
    ownerNamed: name === "R5.1" || name === "T6.50",
    createdAt,
  });
  const fileWith = (networks: ReturnType<typeof network>[]) => ({
    format: "armata-tnn-networks" as const,
    formatVersion: 1 as const,
    exportedAt: new Date().toISOString(),
    networks,
  });

  it("imports a file: owners by email (else the importer), and skips what is already here", async () => {
    const file = {
      format: "armata-tnn-networks" as const,
      formatVersion: 1 as const,
      exportedAt: new Date().toISOString(),
      networks: [network("ana@example.com", "R5.1", "2026-12-06T09:00:00.000Z"), network("someone@elsewhere.com", "T6.50", "2026-12-07T09:00:00.000Z")],
    };
    expect(await importNetworks(root, file)).toEqual({ imported: 2, skipped: 0, toImporter: 1 });
    expect(await importNetworks(root, file)).toEqual({ imported: 0, skipped: 2, toImporter: 0 });

    const [r51] = await db.select().from(tnnNetworks).where(eq(tnnNetworks.name, "R5.1"));
    expect(r51).toMatchObject({ ownerId: ana, hidden: 6, inputVersion: 6, weights: [0.5, -1, 2], generation: 12, trainingId: null });
    expect(r51!.exposedAt?.toISOString()).toBe("2026-12-06T10:00:00.000Z");
    expect(r51!.ownerNamed).toBe(true);
    const [t650] = await db.select().from(tnnNetworks).where(eq(tnnNetworks.name, "T6.50"));
    expect(t650!.ownerId).toBe(root.sub);
    // #914: gone to the importer, its owner's consent would name the importer: no one
    expect(t650!.ownerNamed).toBe(false);

    // and back out as the same file, oldest first
    const out = await exportNetworks(root);
    expect(out.networks).toEqual([file.networks[0], { ...file.networks[1], ownerEmail: "root@example.com", ownerNamed: false }]);
  });

  it("skips what went to the importer once its owner has an account here (#445)", async () => {
    const file = fileWith([network("late@example.com", "L1.3", "2026-12-07T11:00:00.000Z")]);
    expect(await importNetworks(root, file)).toEqual({ imported: 1, skipped: 0, toImporter: 1 });
    await createUser({ email: "late@example.com" });
    expect(await importNetworks(root, file)).toEqual({ imported: 0, skipped: 1, toImporter: 0 });
    const copies = await db.select().from(tnnNetworks).where(eq(tnnNetworks.name, "L1.3"));
    expect(copies.map((row) => row.ownerId)).toEqual([root.sub]);
  });

  it("inserts more networks than one statement could bind (#446: 11 parameters a row, 65,535 at most)", async () => {
    const many = Array.from({ length: 7_000 }, (_, k) => ({ ...network("ana@example.com", `M${k}`, "2026-12-07T12:00:00.000Z"), weights: [k] }));
    expect(await importNetworks(root, fileWith(many))).toEqual({ imported: 7_000, skipped: 0, toImporter: 0 });
    expect(await importNetworks(root, fileWith(many.slice(0, 10)))).toEqual({ imported: 0, skipped: 10, toImporter: 0 });
    const [last] = await db.select().from(tnnNetworks).where(eq(tnnNetworks.name, "M6999"));
    expect(last).toMatchObject({ ownerId: ana, weights: [6999] });
  });
});
