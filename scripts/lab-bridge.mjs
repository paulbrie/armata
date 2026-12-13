#!/usr/bin/env node
// The lab's bridge (#415), the agent's side: claim the code a person's /lab tab shows, then work in that tab
// (their computer plays the trainings and tests). knowledge/tnn.md, "The bridge".
//
//   npm run bridge -- claim K7QF-2M9X [--name "Claude"]
//   npm run bridge -- status | state | trainings | networks | training <id>
//   npm run bridge -- train '{"name":"Wide","config":{"hidden":8,"generations":20,"difficulty":"medium"}}'
//   npm run bridge -- stop <id> | resume <id> [generations] | keep <id> <name>
//   npm run bridge -- derive <networkId> <new name> --tweak dear=2   (a copy with its outputs nudged, to train from)
//   npm run bridge -- exam <networkId> 101,102,103 [--difficulty hard] [--maxS 1860] [--decideEveryS 20] [--wait]
//   npm run bridge -- watch <networkId> 103 [--difficulty hard] [--maxS 1860] [--decideEveryS 20] [--wait]
//   (exam and watch) --tweak dear=2,group=1: the network's outputs' biases nudged, a quick what-if
//   (exam and watch) --hold ratio=1.5,lead=100: the whole army holds one objective of ours once the enemies seen are
//     1.5 times our units, or we lead by 100 points (either or both)
//   (exam and watch) --playbook '<json>' | @file.json: a hand-written strategy (lib/armata/playbook) plays instead
//   (exam) --rival <networkId> [--rival-playbook @plan.json] [--side red]: a duel (#416): that network (or a playbook
//     instead of it) plays the other side, not the built-in AI; the tested one plays blue (or --side red)
//   (exam and watch) --spread: each unit to a spot of its own at an objective, not all onto its centre
//   (exam and watch) --guard 1: at most 1 unit at an objective of ours with no enemy within 400 m; the rest go elsewhere
//   npm run bridge -- seed <name> --version 5 --hidden 6 --biases attack=1,spend=1 [--seed n]: a new network playing
//     its output biases (its other weights 0, the first layer's small and random), to train from
//   npm run bridge -- reload [--now] [--wait]   (the tab leaves its training once the generation is saved, then reloads)
//   npm run bridge -- cores <n> | leave | say "text for the person"
//   npm run bridge -- events [--wait 25] [--follow] [--after N]
//   --wait: until the result's event (an exam's, a watch's) or the reloaded page answers; --timeout <s> (default 3600)
//   npm run bridge -- lite state [--history 20] | train [generations] [--wait] | pause | reset   (#469: the tab's /training page)
//   npm run bridge -- lite best   (the best networks the tab kept, back in place of its networks)
//   npm run bridge -- lite set '{"config":{"population":32,"difficulty":"medium","maps":8},"rewards":{"kill":20},"cores":6,"runFor":50}'
//     (train --wait: until the run's end, a `lite` event; generations 0: until paused)
//   npm run bridge -- lite export save.json | import save.json   (#474: the page's Export / Import, over the bridge)
//   npm run bridge -- lite watch battle.json [--map 101] [--every 10] [--wait]   (#733: the battle on screen, to study)
//   npm run bridge -- lite saves | sides --west <save name|id|training> --east <save name|id|rules|mirror|training|script:sentinel|script:phalanx|script:battery>
//     (#733: who fights on each side of the battle on screen, as the battle card's "West plays" / "East plays")
//   npm run bridge -- cmd '{"type":"state"}' | forget
//
// ARMATA_URL: the app (default http://localhost:3022/projects/armata). The token is kept per app URL in
// ~/.armata-bridge.json, with the last event read (`events` shows only the new ones).
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const BASE = (process.env.ARMATA_URL ?? "http://localhost:3022/projects/armata").replace(/\/$/, "");
const FILE = join(homedir(), ".armata-bridge.json");

const readAll = () => {
  try {
    return JSON.parse(readFileSync(FILE, "utf8"));
  } catch {
    return {};
  }
};
const saved = () => readAll()[BASE] ?? null;
const save = (entry) => {
  const all = readAll();
  if (entry) all[BASE] = entry;
  else delete all[BASE];
  writeFileSync(FILE, JSON.stringify(all, null, 2), { mode: 0o600 });
};

function flags(args) {
  const rest = [];
  const options = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith("--")) {
      const key = args[i].slice(2);
      const value = args[i + 1] && !args[i + 1].startsWith("--") ? args[++i] : true;
      options[key] = value;
    } else rest.push(args[i]);
  }
  return { rest, options };
}

/** As `call`, but a failure is returned (null), not the end of the command: a reloading tab answers nothing for a while. */
async function tryCall(method, path, body, token = saved()?.token) {
  try {
    const response = await fetch(`${BASE}/api/lab/agent${path}`, {
      method,
      headers: { ...(body ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

async function call(method, path, body, token = saved()?.token) {
  const response = await fetch(`${BASE}/api/lab/agent${path}`, {
    method,
    headers: { ...(body ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  if (!response.ok) {
    const message = json?.error?.message ?? text;
    console.error(`${response.status}: ${message}`);
    if (json?.error?.issues?.length) console.error(JSON.stringify(json.error.issues, null, 2));
    process.exit(1);
  }
  return json;
}

const print = (value) => console.log(JSON.stringify(value, null, 2));
const command = async (body) => {
  const { data } = await call("POST", "/command", body);
  print(data);
  return data;
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Follows the events until one matches (printed), or the timeout (exit 1). The events read are marked read. */
async function waitForEvent(match, timeoutS) {
  const until = Date.now() + timeoutS * 1000;
  let after = saved()?.after ?? 0;
  while (Date.now() < until) {
    const answer = await tryCall("GET", `/events?after=${after}&wait=25`);
    if (!answer) {
      await sleep(5000);
      continue;
    }
    // the server's events restart at 1 when it does (they're in memory): a cursor past its last one is from before
    if (answer.last < after) {
      after = 0;
      continue;
    }
    after = Math.max(after, answer.last);
    save({ ...saved(), after });
    const found = answer.events.find(match);
    if (found) return print(found);
  }
  console.error(`Nothing came in ${timeoutS} s`);
  process.exit(1);
}
const needToken = () => {
  if (!saved()?.token) {
    console.error(`Not paired with ${BASE}: claim a code first (npm run bridge -- claim <code>)`);
    process.exit(1);
  }
};

const [verb, ...args] = process.argv.slice(2);
const { rest, options } = flags(args);
const number = (value) => (value === undefined ? undefined : Number(value));
/** --tweak dear=2,group=1: nudges to the network's outputs' biases */
const tweak = (value) =>
  typeof value === "string" ? Object.fromEntries(value.split(",").filter(Boolean).map((pair) => [pair.split("=")[0], Number(pair.split("=")[1])])) : undefined;
/** --hold ratio=1.5,lead=100: the hold rule (same form) */
const hold = tweak;
/** --playbook '{"name":…}' or --playbook @plan.json: a hand-written strategy played instead of the network */
const playbook = (value) =>
  typeof value !== "string" ? undefined : JSON.parse(value.startsWith("@") ? readFileSync(value.slice(1), "utf8") : value);
/** --spread and --guard n: how the army is placed (absent both: as trained) */
const play = (options) => {
  const out = { ...(options.spread ? { spread: true } : {}), ...(options.guard !== undefined ? { guard: Number(options.guard) } : {}) };
  return Object.keys(out).length ? out : undefined;
};

switch (verb) {
  case "claim": {
    if (!rest[0]) throw new Error("claim <code>");
    const { agentToken, bridge } = await call("POST", "/claim", { code: rest[0], agent: options.name ?? "Claude" }, null);
    save({ token: agentToken, bridgeId: bridge.id, after: 0 });
    print({ paired: bridge });
    break;
  }
  case "status":
    needToken();
    print(await call("GET", "/status"));
    break;
  case "events": {
    needToken();
    const wait = number(options.wait) ?? (options.follow ? 25 : 0);
    let after = number(options.after) ?? saved()?.after ?? 0;
    do {
      const { events, last } = await call("GET", `/events?after=${after}&wait=${wait}`);
      for (const event of events) print(event);
      // the server restarted (its events are in memory, from 1 again): read on from its first
      after = last < after ? 0 : Math.max(after, last);
      save({ ...saved(), after });
    } while (options.follow);
    break;
  }
  case "state":
  case "trainings":
  case "networks":
  case "leave":
    needToken();
    await command({ type: verb });
    break;
  case "training":
  case "stop":
    needToken();
    await command({ type: verb, id: rest[0] });
    break;
  case "resume":
    needToken();
    await command({ type: "resume", id: rest[0], generations: number(rest[1]) });
    break;
  case "keep":
    needToken();
    await command({ type: "keep", id: rest[0], name: rest.slice(1).join(" ") });
    break;
  case "derive":
    needToken();
    await command({ type: "derive", networkId: rest[0], name: rest.slice(1).join(" "), tweak: tweak(options.tweak) ?? {} });
    break;
  case "seed":
    // seed <name> --version 5 --hidden 6 --biases attack=1,spend=1,… [--seed n] [--links 0.2]
    needToken();
    await command({
      type: "seed",
      name: rest.join(" "),
      version: number(options.version),
      hidden: number(options.hidden) ?? 6,
      biases: tweak(options.biases) ?? {},
      seed: number(options.seed),
      links: number(options.links),
    });
    break;
  case "train":
    needToken();
    await command({ type: "train", ...JSON.parse(rest[0] ?? "{}") });
    break;
  case "cores":
    needToken();
    await command({ type: "cores", count: number(rest[0]) });
    break;
  case "say":
    needToken();
    await command({ type: "say", text: rest.join(" ") });
    break;
  case "exam": {
    needToken();
    const { examId } = await command({
      type: "exam",
      networkId: rest[0],
      maps: String(rest[1] ?? "").split(",").filter(Boolean),
      tweak: tweak(options.tweak),
      hold: hold(options.hold),
      play: play(options),
      playbook: playbook(options.playbook),
      ...(options.rival ? { rival: { networkId: options.rival, playbook: playbook(options["rival-playbook"]) } } : {}),
      side: options.side,
      difficulty: options.difficulty,
      maxS: number(options.maxS),
      decideEveryS: number(options.decideEveryS),
    });
    if (options.wait) await waitForEvent((event) => event.kind === "exam" && event.data?.examId === examId, number(options.timeout) ?? 3600);
    break;
  }
  case "watch": {
    needToken();
    const { watchId } = await command({
      type: "watch",
      networkId: rest[0],
      map: rest[1],
      tweak: tweak(options.tweak),
      hold: hold(options.hold),
      play: play(options),
      playbook: playbook(options.playbook),
      difficulty: options.difficulty,
      maxS: number(options.maxS),
      decideEveryS: number(options.decideEveryS),
    });
    if (options.wait) await waitForEvent((event) => event.kind === "watch" && event.data?.watchId === watchId, number(options.timeout) ?? 3600);
    break;
  }
  case "reload": {
    needToken();
    const before = (await call("POST", "/command", { type: "state" })).data?.loadedAt;
    await command({ type: "reload", now: options.now === true ? true : undefined });
    if (!options.wait) break;
    // the page answers again, loaded anew (the tab carries the pairing on by itself)
    const until = Date.now() + (number(options.timeout) ?? 3600) * 1000;
    while (Date.now() < until) {
      await sleep(5000);
      const answer = await tryCall("POST", "/command", { type: "state" });
      if (answer?.data?.loadedAt && answer.data.loadedAt !== before) {
        print(answer.data);
        process.exit(0);
      }
    }
    console.error("The page didn't come back (reload it by hand?)");
    process.exit(1);
  }
  case "lite": {
    needToken();
    const [action, value] = rest;
    if (action === "state") await command({ type: "lite", do: "state", history: number(options.history) });
    else if (action === "train") {
      await command({ type: "lite", do: "train", generations: number(value) });
      if (options.wait) await waitForEvent((event) => event.kind === "lite", number(options.timeout) ?? 3600);
    } else if (action === "pause" || action === "reset" || action === "best") await command({ type: "lite", do: action });
    else if (action === "export" && value) {
      // #474: the networks, settings and chart, into a file (as the page's Export)
      const { data } = await call("POST", "/command", { type: "lite", do: "export" });
      writeFileSync(value, JSON.stringify(data));
      console.log(`generation ${data.generation} → ${value}`);
    } else if (action === "import" && value) await command({ type: "lite", do: "import", save: JSON.parse(readFileSync(value.replace(/^@/, ""), "utf8")) });
    else if (action === "set") await command({ type: "lite", do: "set", ...JSON.parse(value ?? "{}") });
    else if (action === "saves") await command({ type: "lite", do: "saves" });
    else if (action === "sides") {
      // #733: who fights on each side of the battle on screen. --west training | <a save's name or id>; --east training |
      // rules | mirror | <a save's name or id>
      // a side: a fixed word (West: training; East: training, rules, mirror; a save with such a name is given by its
      // id), "save:<id>", or a save's name or id (the saves are read only then)
      const FIXED = { west: ["training"], east: ["training", "rules", "mirror"] };
      for (const side of ["west", "east"]) {
        if (options[side] !== undefined && typeof options[side] !== "string") {
          console.error(`lite sides --${side} <save name|id|${FIXED[side].join("|")}>: a side needs a value`);
          process.exit(1);
        }
      }
      // (#931: East's "script:<name>", one of our scripts: script:sentinel, script:phalanx)
      const named = (side) => typeof options[side] === "string" && !options[side].startsWith("save:") && !(side === "east" && options[side].startsWith("script")) && !FIXED[side].includes(options[side]);
      const data = named("west") || named("east") ? (await call("POST", "/command", { type: "lite", do: "saves" })).data : { saves: [] };
      const choice = (side) => {
        const value = options[side];
        if (value === undefined || !named(side)) return value;
        const found = data.saves.filter((save) => save.id === value || save.name === value);
        if (found.length === 1) return `save:${found[0].id}`;
        console.error(`${found.length ? "Several" : "No"} saved networks named “${value}” (use its id): ${data.saves.map((save) => `${save.name} (${save.id})`).join(", ")}`);
        process.exit(1);
      };
      await command({ type: "lite", do: "sides", west: choice("west"), east: choice("east") });
    }
    else if (action === "watch") {
      // #733: the battle on screen (--map N: a new one on that map first, with the latest networks; --wait: until it's
      // played out), a line every --every seconds of it, into a file or printed
      // the battle asked for (its number): the page moves on to another map once a replay ends, so the one fetched must be it
      const started = options.map !== undefined ? (await call("POST", "/command", { type: "lite", do: "watch", map: number(options.map) })).data : null;
      const deadline = Date.now() + (number(options.timeout) ?? 900) * 1000;
      let data;
      for (;;) {
        ({ data } = await call("POST", "/command", { type: "lite", do: "watch", every: number(options.every) ?? 10 }));
        if (started && data?.battle !== started.battle) {
          console.error(`The page moved on to battle ${data?.battle} before battle ${started.battle} could be read: ask again`);
          process.exit(1);
        }
        if (!options.wait || data?.over || data?.problem || Date.now() > deadline) break;
        await new Promise((resolve) => setTimeout(resolve, 3000));
      }
      if (value) {
        writeFileSync(value, JSON.stringify(data));
        console.log(`battle ${data?.battle} on map ${data?.mapSeed} (${data?.west ? `West: the save “${data.west.name}”, generation ${data.west.generation}` : `generation ${data?.generation}'s networks`}): ${data?.frames} frames${data?.over ? ", over" : ", under way"} → ${value}`);
      } else print(data);
    } else {
      console.error("lite state | train [generations] [--wait] | pause | reset | best | set '<json>' | export <file> | import <file> | watch [file] [--map N] [--every 10] [--wait] | saves | sides [--west training|<save>] [--east training|rules|mirror|script:sentinel|script:phalanx|script:battery|script:column|<save>]");
      process.exit(1);
    }
    break;
  }
  case "cmd":
    needToken();
    await command(JSON.parse(rest[0]));
    break;
  case "forget":
    save(null);
    console.log(`Forgot the pairing with ${BASE}`);
    break;
  default:
    console.log(readFileSync(new URL(import.meta.url)).toString().split("\n").filter((line) => line.startsWith("//")).join("\n"));
    process.exit(verb ? 1 : 0);
}
