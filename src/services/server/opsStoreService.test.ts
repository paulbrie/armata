import { Pool } from "pg";
import { expect, it, vi } from "vitest";

vi.mock("pg", { spy: true });

it("lets short-lived commands exit with an idle diagnostics connection", async () => {
  await import("./opsStoreService");
  expect(Pool).toHaveBeenCalledWith(expect.objectContaining({ allowExitOnIdle: true }));
});
