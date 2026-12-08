import type { FromTrainer, ToTrainer } from "./protocol";
import { createPopulation, runGeneration, saveSlots, type Population } from "./trainer";

/**
 * #469, the /lite page's trainer, off the page's thread (so the 3D view stays smooth): one generation after
 * another while running, the networks sent back after each.
 */

const scope = self as unknown as { onmessage: ((event: MessageEvent<ToTrainer>) => void) | null; postMessage: (message: FromTrainer) => void };

let population: Population | null = null;
let running = false;
/** generations left to play (null: until paused) */
let remaining: number | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

function loop() {
  timer = null;
  if (!running || !population) return;
  try {
    const stats = runGeneration(population, () => performance.now());
    scope.postMessage({ type: "generation", stats, slots: saveSlots(population.slots) });
    if (remaining !== null) {
      remaining -= 1;
      if (remaining <= 0) {
        running = false;
        remaining = null;
        scope.postMessage({ type: "paused", finished: true });
        return;
      }
    }
  } catch (error) {
    running = false;
    scope.postMessage({ type: "error", message: error instanceof Error ? error.message : String(error) });
    return;
  }
  // a macrotask between generations: a pause or new settings get in
  timer = setTimeout(loop, 0);
}

scope.onmessage = (event) => {
  const message = event.data;
  switch (message.type) {
    case "init":
      population = createPopulation(message.config, message.rewards, { seed: message.seed, saved: message.slots ?? undefined, generation: message.generation });
      break;
    case "tune":
      if (population) {
        population.config = message.config;
        population.rewards = message.rewards;
      }
      break;
    case "run":
      running = true;
      remaining = message.generations;
      if (!timer) timer = setTimeout(loop, 0);
      break;
    case "pause":
      running = false;
      remaining = null;
      scope.postMessage({ type: "paused", finished: false });
      break;
  }
};
