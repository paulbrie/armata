import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const updateSimulation = vi.fn(async (_options: unknown) => ({ updated: false, md5: "a".repeat(32) }));
vi.mock("@/lib/armata/sim/updater", () => ({ updateSimulation: (options: unknown) => updateSimulation(options) }));

describe("the server's simulation kept as armata.game publishes it (#945)", () => {
  afterEach(() => {
    vi.useRealTimers();
    updateSimulation.mockClear();
  });

  it("asks armata.game at most every few minutes, one ask at a time, now when told; a pinned process stays", async () => {
    vi.useFakeTimers({ now: 1_000_000_000 });
    const { keepSimulationCurrent, pinSimulation, SIM_CHECK_MS } = await import("./labMapsService");
    await Promise.all([keepSimulationCurrent(), keepSimulationCurrent()]);
    expect(updateSimulation).toHaveBeenCalledTimes(1);
    await keepSimulationCurrent();
    expect(updateSimulation).toHaveBeenCalledTimes(1);
    vi.setSystemTime(1_000_000_000 + SIM_CHECK_MS + 1);
    await keepSimulationCurrent();
    expect(updateSimulation).toHaveBeenCalledTimes(2);
    await keepSimulationCurrent(true);
    expect(updateSimulation).toHaveBeenCalledTimes(3);
    await pinSimulation();
    vi.setSystemTime(1_000_000_000 + 3 * SIM_CHECK_MS);
    await keepSimulationCurrent();
    expect(updateSimulation).toHaveBeenCalledTimes(3);
  });
});
