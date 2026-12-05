#!/usr/bin/env node
// The lab's bridge (#415), the agent's side: claim the code a person's /lab tab shows, then work in that tab
// (their computer plays the trainings and tests). knowledge/tnn.md, "The bridge".
//
//   npm run bridge -- claim K7QF-2M9X [--name "Claude"]
//   npm run bridge -- status | state | trainings | networks | training <id>
//   npm run bridge -- train '{"name":"Wide","config":{"hidden":8,"generations":20,"difficulty":"medium"}}'
//   npm run bridge -- stop <id> | resume <id> [generations] | keep <id> <name>
//   npm run bridge -- exam <networkId> 101,102,103 [--difficulty hard] [--maxS 1860] [--decideEveryS 20]
//   npm run bridge -- cores <n> | leave | say "text for the person"
//   npm run bridge -- events [--wait 25] [--follow] [--after N]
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
const command = async (body) => print((await call("POST", "/command", body)).data);
const needToken = () => {
  if (!saved()?.token) {
    console.error(`Not paired with ${BASE}: claim a code first (npm run bridge -- claim <code>)`);
    process.exit(1);
  }
};

const [verb, ...args] = process.argv.slice(2);
const { rest, options } = flags(args);
const number = (value) => (value === undefined ? undefined : Number(value));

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
      after = Math.max(after, last);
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
  case "exam":
    needToken();
    await command({
      type: "exam",
      networkId: rest[0],
      maps: String(rest[1] ?? "").split(",").filter(Boolean),
      difficulty: options.difficulty,
      maxS: number(options.maxS),
      decideEveryS: number(options.decideEveryS),
    });
    break;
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
