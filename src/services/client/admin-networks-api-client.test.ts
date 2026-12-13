import { describe, expect, it, vi } from "vitest";
import { AdminNetworksApiClient, importParts } from "@/services/client/admin-networks-api-client";
import type { Fetcher } from "@/services/client/base-api-client";
import { IMPORT_PART_MAX_BYTES, IMPORT_PART_MAX_LITE_NETWORKS, IMPORT_PART_MAX_NETWORKS, type NetworksExport } from "@/schemas/api/admin-networks";

const network = (name: string, weights = 3) => ({
  ownerEmail: "ana@example.com",
  name,
  hidden: 6,
  inputVersion: 6,
  weights: Array.from({ length: weights }, (_, k) => k / 7),
  generation: null,
  exam: null,
  exposedAt: null,
  createdAt: "2026-12-06T09:00:00.000Z",
});
const fileOf = (networks: NetworksExport["networks"]): NetworksExport => ({
  format: "armata-tnn-networks",
  formatVersion: 1,
  exportedAt: "2026-12-07T17:00:00.000Z",
  networks,
});

describe("importParts (#446: a large export goes in parts the proxy lets through)", () => {
  it("cuts Training's networks too (#945), after the tiny nets, by count and by size", () => {
    const save = (bytes: number) => ({ blob: "x".repeat(bytes) });
    const lite = (name: string, bytes = 10) => ({ ownerEmail: "ana@example.com", name, save: save(bytes), exposedAt: null, createdAt: "2026-12-13T01:45:00.000Z" });
    const many = Array.from({ length: IMPORT_PART_MAX_LITE_NETWORKS + 1 }, (_, k) => lite(`l${k}`));
    const counted = importParts({ ...fileOf([network("a")]), liteNetworks: many });
    expect(counted.map((part) => [part.networks.length, part.liteNetworks?.length])).toEqual([
      [1, IMPORT_PART_MAX_LITE_NETWORKS],
      [0, 1],
    ]);
    const big = Array.from({ length: 5 }, (_, k) => lite(`big${k}`, 1_500_000));
    const parts = importParts({ ...fileOf([]), liteNetworks: big });
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.flatMap((part) => part.liteNetworks!.map((n) => n.name))).toEqual(big.map((n) => n.name));
    for (const part of parts) expect(JSON.stringify(part).length).toBeLessThan(IMPORT_PART_MAX_BYTES + 1_600_000);
    // a file without them stays as it was
    expect(importParts(fileOf([network("a")]))[0]).not.toHaveProperty("liteNetworks");
  });

  it("keeps a small file whole, and an empty one as one part", () => {
    const file = fileOf([network("a"), network("b")]);
    expect(importParts(file)).toEqual([file]);
    expect(importParts(fileOf([]))).toEqual([fileOf([])]);
  });

  it("cuts by count and by size, in the file's order, each part a file of its own", () => {
    const many = Array.from({ length: IMPORT_PART_MAX_NETWORKS * 2 + 1 }, (_, k) => network(`n${k}`));
    expect(importParts(fileOf(many)).map((part) => part.networks.length)).toEqual([IMPORT_PART_MAX_NETWORKS, IMPORT_PART_MAX_NETWORKS, 1]);

    // the largest networks the schema allows (65,536 weights, over 1 MB of JSON each): a few to a part
    const big = Array.from({ length: 8 }, (_, k) => network(`big${k}`, 65_536));
    const parts = importParts(fileOf(big));
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.flatMap((part) => part.networks.map((n) => n.name))).toEqual(big.map((n) => n.name));
    for (const part of parts) {
      expect(part).toMatchObject({ format: "armata-tnn-networks", formatVersion: 1, exportedAt: "2026-12-07T17:00:00.000Z" });
      expect(JSON.stringify(part).length).toBeLessThan(IMPORT_PART_MAX_BYTES + 1000);
    }
  });
});

describe("AdminNetworksApiClient.import", () => {
  it("posts each part in turn and adds up what they did", async () => {
    const fetcher = vi.fn<Fetcher>(async () => new Response(JSON.stringify({ imported: 2, skipped: 1, toImporter: 1, full: 0 }), { status: 200 }));
    const many = Array.from({ length: IMPORT_PART_MAX_NETWORKS + 1 }, (_, k) => network(`n${k}`));
    await expect(new AdminNetworksApiClient(fetcher, "").import(fileOf(many))).resolves.toEqual({ imported: 4, skipped: 2, toImporter: 2, full: 0 });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls.map(([url, init]) => [url, init.method, JSON.parse(String(init.body)).networks.length])).toEqual([
      ["/api/admin/networks", "POST", IMPORT_PART_MAX_NETWORKS],
      ["/api/admin/networks", "POST", 1],
    ]);
  });

  it("checks the file before sending anything", async () => {
    const fetcher = vi.fn<Fetcher>();
    await expect(new AdminNetworksApiClient(fetcher, "").import({ format: "something else" })).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
});
