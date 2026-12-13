import { beforeEach, describe, expect, it, vi } from "vitest";
import { $networksTransfer, initialNetworksTransferState } from "@/store/subjects";
import { importNetworksFile } from "@/store/actions/networks-transfer";
import { adminNetworksApiClient } from "@/services/client/admin-networks-api-client";
import { ApiError } from "@/services/client/base-api-client";

const file = {
  format: "armata-tnn-networks",
  formatVersion: 1,
  exportedAt: "2026-12-07T17:00:00.000Z",
  networks: [
    {
      ownerEmail: "ana@example.com",
      name: "R5.1",
      hidden: 6,
      inputVersion: 5,
      weights: [1, 2],
      generation: null,
      exam: null,
      exposedAt: null,
      createdAt: "2026-12-06T09:00:00.000Z",
    },
  ],
};

describe("networks transfer actions (#441)", () => {
  beforeEach(() => {
    $networksTransfer.next(initialNetworksTransferState());
    vi.restoreAllMocks();
  });

  it("imports an export file and shows what it did", async () => {
    const post = vi.spyOn(adminNetworksApiClient as unknown as { post: () => Promise<unknown> }, "post").mockResolvedValue({ imported: 1, skipped: 0, toImporter: 0, full: 0 });
    await importNetworksFile(JSON.stringify(file));
    expect(post).toHaveBeenCalledWith("", expect.anything(), file);
    expect($networksTransfer.getValue()).toEqual({ importing: false, result: { imported: 1, skipped: 0, toImporter: 0, full: 0 }, error: null });
  });

  it("says when the file isn't an export, before sending it", async () => {
    const post = vi.spyOn(adminNetworksApiClient as unknown as { post: () => Promise<unknown> }, "post");
    await importNetworksFile("not json");
    expect($networksTransfer.getValue().error).toMatch(/isn't an export/);
    await importNetworksFile(JSON.stringify({ format: "armata-tnn-network" }));
    expect($networksTransfer.getValue().error).toMatch(/isn't an export/);
    expect(post).not.toHaveBeenCalled();
  });

  it("keeps the server's refusal", async () => {
    vi.spyOn(adminNetworksApiClient, "import").mockRejectedValue(new ApiError("Moving networks between servers is for super admins", 403, "forbidden"));
    await importNetworksFile(JSON.stringify(file));
    expect($networksTransfer.getValue()).toMatchObject({ importing: false, error: "Moving networks between servers is for super admins" });
  });
});
