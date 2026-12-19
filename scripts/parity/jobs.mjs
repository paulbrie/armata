import { fork } from "node:child_process";
import { isDeepStrictEqual } from "node:util";

export function runBattle(data, fixture, diagnose = false, timeout = 1800000) {
  return new Promise((resolve, reject) => {
    const child = fork(new URL("./battle.mjs", import.meta.url), diagnose ? ["--diagnose"] : [], {
      execArgv: [],
      env: {},
      stdio: ["ignore", "ignore", diagnose ? "inherit" : "ignore", "ipc"],
    });
    let output,
      expired = false;
    const timer = setTimeout(() => {
      expired = true;
      child.kill("SIGKILL");
    }, timeout);
    child.on("message", (value) => {
      output = value;
    });
    child.once("error", () => {
      clearTimeout(timer);
      reject(new Error("simulation_failed"));
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      if (expired) reject(new Error("battle_timeout"));
      else if (code !== 0 || output?.decided !== true || output.id !== fixture.request.id)
        reject(new Error("simulation_failed"));
      else resolve(output);
    });
    child.send({ data, request: fixture.request, seed: fixture.seed });
  });
}

export function sameGame(actual, expected) {
  const stable = (row) =>
    Object.fromEntries(Object.entries(row).filter(([key]) => !["peakRssBytes", "wallMs"].includes(key)));
  return isDeepStrictEqual(stable(actual), stable(expected));
}
