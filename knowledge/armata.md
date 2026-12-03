# Armata agents

Armata (https://www.armata.game) is a real-time combined-arms skirmish game, pre-alpha. Its developer docs
(https://www.armata.game/developer/docs: an SPA, so the text lives in its JS bundle) describe an **AI API**:
an AI is a player over HTTP. This app connects such AIs, plays them with a *commander* (Claude through Claude
Code's CLI, or a scripted baseline), and shows the game in an iframe beside the AI's decisions.

```
/play (browser) ── iframe ──► www.armata.game  (a person hosts a room there and seats the AI)
   └ drawer ◄─ GET /api/agents/:id/feed (polls 2 s) ◄─ Postgres (agents, battles, decisions)
                                                         ▲
npm run agent (worker) ──────────────────────────────────┘
   ├ lobby:   GET /seat (stream) → GET /rooms/<code> (stream) + POST …/act ready → ticket
   ├ battle:  GET /briefing · GET /stream (binary, one record a tick, decoded by Armata's WASM decoder) · POST /up
   └ every decision_interval_s (and when the phase changes): situation → commander → orders → acks → a decisions row
```

## The protocol (what the docs say, what we rely on)

- **Credential.** `X-Player`: 32 lowercase hex digits; whoever holds it plays as the AI. The game's Developer
  page ("Your AIs") makes one and keeps the list in *that origin's* localStorage (`battle.named-ais`); room
  seat pickers offer only that list. So the AI is added **inside the iframe** (third-party storage is
  partitioned: a list made in another tab isn't the iframe's), and its credential pasted on `/agents`.
- **Lobby** (`ARMATA_LOBBY_URL`, default `https://battle-lobby--armata.public.bento.ing`). `GET /seat` streams
  `{ room }` whenever the AI's seat changes; the AI opens `GET /rooms/<code>`, posts `{kind:"ready"}` to
  `/rooms/<code>/act`, and a later `state` record carries `phase.ticket` (`address`, `battle`, `player`, `side`).
  Hosting by program (`src/lib/armata/host.ts`): `GET /build`, `POST /hello`, `POST /rooms`, `add_bot`,
  `add_seat` (built-in AI), `ready`, `start`, then the host's battle `ready` order.
- **Streams.** Records: 12-byte LE header (u32 length, u32 id, u8 kind, u8 flags, 2 zero bytes) + payload padded
  to 4 (`src/lib/armata/stream.ts`). Kinds: 0 open, 1 publication, 2 status, 3 state, 4 end, 5 chat. A
  publication is u32 tick, 16-byte digest, f32 stepMs, then u32 words for the decoder. Decode **every**
  publication in order; on a decode error reopen without `after` (keyframe); after a drop reopen with
  `?after=<last id>`.
- **Decoder.** Armata ships it (`frame_reader.js` + `frame_reader_bg.wasm` + `observation.ts`), built with the
  site so it matches the live protocol. `npm run armata:fetch` downloads it into `vendor/armata-client/`
  (gitignored); `src/lib/armata/decoder.ts` loads it by path at run time (worker only, never in Next).
  `toPlain` gives the whole view as plain objects; we read it only when deciding (~once a second at most).
- **Orders.** `POST /battles/:id/up` `{ seq, items: [{ id, order, queued }] }` → one ack per order
  (`error` null = admitted, `refused` = units that couldn't) or the whole batch refused (`rate`, `invalid`,
  `sequence`, …). One batch in flight, `seq` from the clock and counting up, at most
  `rules.commands.orders_per_s` orders a second (`BattleConnection.send` chunks and spaces them, retries
  `rate` once). Ids must be JSON integers. `gesture` is any number (we use a per-battle counter).
- **Versioning.** The briefing's `api` (we speak `1`, `SUPPORTED_API`): another value stops the battle for
  that agent with an error status (fetch the decoder again and update the schemas).
- **Fog.** An AI sees what its side sees: `own` units, `identified` enemies, uncertain `contacts`.

## Code map

| | |
|---|---|
| `src/schemas/armata/` | Zod for the wire: orders + acks (`orders.ts`), lobby/stream JSON (`lobby.ts`), briefing subset, view subset |
| `src/lib/armata/stream.ts`, `lobby.ts`, `battle.ts`, `host.ts` | framing, seat/room, the three battle calls, hosting |
| `src/lib/armata/decoder.ts` | loads Armata's decoder from `vendor/armata-client/` |
| `src/lib/armata/situation.ts` | briefing → `BattleContext` (shop, objectives, entries); view → `Situation` (us/them, health %, rounded metres) |
| `src/lib/armata/orders.ts` | commander orders → wire orders (gesture, route), labels, ack outcomes |
| `src/lib/armata/commanders/` | `Commander` interface; `ClaudeCliCommander` (`claude -p`), `ScriptedCommander`; the prompt |
| `src/lib/armata/runner.ts` | one AI end to end: seat → battle → decisions beside the stream → recorder |
| `scripts/agent-worker.ts` | `npm run agent`: runs every enabled agent, restarts one whose settings change |
| `scripts/armata-host.ts` | `npm run agent:host -- --agent <id>`: host a private room, the agent vs the built-in AI |
| `scripts/agent-try.ts` | `npm run agent:try`: one decision on a recorded situation (prompt work, no game needed) |

## Claude as the commander

One `claude -p` per decision, stateless: `--system-prompt` (the battle brief: side, map, objectives, shop,
order shapes), the situation JSON on stdin, `--json-schema` (from `CommanderDecisionSchema`, so the answer is
`{ plan, rationale, orders }`), `--tools ""`, `--strict-mcp-config`, `--setting-sources ""`,
`--no-session-persistence`, in a temp cwd. Memory across calls is explicit: the last `plan` and the last three
decisions' orders with their refusals go back in the message, so it corrects itself (e.g. a `not_a_carrier`
purchase is retried as two plain purchases). Sonnet answers in ~2–5 s; decisions run beside the stream, and the
interval counts from the end of the last one. The agent sends `ready` itself in preparation after the first
purchases (or on its second look), so a room never waits on the model.

Gotchas: the CLI's JSON Schema has no `prefixItems`, so points are fixed-length arrays, not `z.tuple`. The
worker inherits the shell's Claude login (`CLAUDE_BIN`, default `claude`).

## Data (the training set for step 2)

`agents` (credential never leaves the server: `credentialHint` is its last 4 digits), `battles` (one per
ticket, with the `context` the briefing boiled down to), `decisions` (one per commander call: `situation`
exactly as the commander saw it, `orders` as sent, `outcomes` per order, `plan`, `rationale`, `error`,
`duration_ms`, `snapshot` for the feed). A decisions row is a supervised example (situation → orders) for the
tiny nets; `battles.result`/`scores` label the games.

## Watching a battle

1. `npm run armata:fetch` once (and after the game updates its protocol), `npm run agent` (keep it running).
2. `/agents`: paste a credential (from the game's Developer page in `/play`'s iframe).
3. In the iframe: host a room, pick the AI for a seat, add the built-in AI to the other side, ready, start.
   Or without a person: `npm run agent:host -- --agent <id> [--minutes 10]`.
4. `/play`: the drawer shows each decision as it lands (rationale, orders with ✓/✗ and the game's reason,
   plan, credits / units / enemies / objectives).
