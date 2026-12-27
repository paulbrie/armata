# Armata agents

Armata (https://www.armata.game) is a real-time combined-arms skirmish game, pre-alpha. Its developer docs
(https://www.armata.game/developer/docs: an SPA, so the text lives in its JS bundle) describe an **AI API**:
an AI is a player over HTTP. This app connects such AIs, plays them with a *commander* (Claude through Claude
Code's CLI, the scripted commander's rules (#468: `commanders/tactician.ts`), a tiny net trained in the Lab: [tnn.md](tnn.md), or a
save from /training, #767: [lite.md](lite.md#as-an-agent-767)), and shows the AI's decisions while it plays on armata.game (`/play`; the game runs in its own tab, no iframe since #451).
How the game's own simulation and 3D view fit together, and what of its rules is editable data:
[armata-sim-3d.md](armata-sim-3d.md).

```
www.armata.game (its own tab) ◄── a person hosts a room there and seats the AI (/play links to it and says how)
/play (browser)
   └ drawer ◄─ GET /api/agents/:id/feed (polls 2 s) ◄─ Postgres (agents, battles, decisions)
                                                         ▲
npm run agent (worker) ──────────────────────────────────┘
   ├ lobby:   GET /seat (stream) → GET /rooms/<code> (stream) + POST …/act ready → ticket
   ├ battle:  GET /briefing · GET /stream (binary, one record a tick, decoded by Armata's WASM decoder) · POST /up
   └ every decision_interval_s (and when the phase changes): situation → commander → orders → acks → a decisions row
     (#767, a commander with `pace: "second"`: asked every second of battle with the view, told the acks (`settle`),
     the seconds between written as one decisions row every decision_interval_s)
```

## The protocol (what the docs say, what we rely on)

- Set Railway's `ARMATA_KEY` to a fresh owner key from Armata Developer and `ARMATA_OWNER_EMAIL` to
  the matching local app login. Remove any obsolete `ARMATA_LOBBY_URL` override. The default is
  `https://api.armata.game`. Redeploy and check for "online in Armata lobby" per agent and the names
  under Your AIs. Never put the key in an agent form. Without either variable the legacy worker uses
  stored credentials. In owner mode only the approved owner's enabled agents run. Use unique names.
- On each connection the worker registers by name via `POST /ais` with the bearer key and
  `max_games: 1` because each agent has one live battle. Registration returns a public ID for
  `add_bot.ai` and an AI credential for `GET /seat`. Its `seatings` list supplies a separate
  `X-Player` for the room and battle. Neither credential replaces data in Postgres.
  A rejected key or a deleted AI stops that runner until a restart or settings change.
  See [Armata's reference client](https://www.armata.game/developer/docs/files/client.ts).
  Hosting by program (`src/lib/armata/host.ts`): `GET /build`, `POST /session`, `POST /rooms`, `add_bot`,
  `add_seat` (built-in AI; for a duel, `add_bot` the second AI on Blue's open seat, or on a seat `add_seat` opens),
  `ready`, `start`, then the host's battle `ready` order. The host stays in the room until the battle is over: a
  battle every person has left ends.
- **Streams.** Records: 12-byte LE header (u32 length, u32 id, u8 kind, u8 flags, 2 zero bytes) + payload padded
  to 4 (`src/lib/armata/stream.ts`). Kinds: 0 open, 1 publication, 2 status, 3 state, 4 end, 5 chat. A
  publication is u32 tick, f32 stepMs, then u32 words for the decoder (#771: until 2026-12-09 a 16-byte hex digest
  sat between tick and stepMs; `publicationHeadBytes` tells the two heads apart by it, so a reader follows either.
  Read at the wrong offset every record fails: "… publication does not follow its side/epoch/revision baseline",
  "publication epoch must be positive", and the runner restarts from a keyframe forever). Decode **every**
  publication in order; on a decode error reopen without `after` (keyframe); after a drop reopen with
  `?after=<last id>`.
- **Decoder.** Armata ships it (`frame_reader.js` + `frame_reader_bg.wasm` + `observation.ts`), built with the
  site so it matches the live protocol. `npm run armata:fetch` downloads it into `vendor/armata-client/`
  (gitignored); `src/lib/armata/decoder.ts` loads it by path at run time (worker only, never in Next).
  `toPlain` gives the whole view as plain objects; we read it only when deciding (~once a second at most).
- **Unit icons.** The site draws each unit kind as a one-colour silhouette (`fill="currentColor"`), all in one script
  of its own (`assets/icons-<hash>.js`, named by its main script): `npm run armata:fetch` reads them out of it
  without running it (`scripts/unit-icons.mjs`: only plain drawings kept) into `public/armata-icons/units/<unit
  key>.svg` (gitignored: the site's artwork, never committed; served by a public row in routes-control). The battle
  replay's Units overlay shows them tinted by side (a CSS mask), each side's units by kind with their life. A site
  that changed only loses the icons (the fetch says so, the overlay keeps the names).
- **Orders.** `POST /battles/:id/up` `{ seq, items: [{ id, order, queued }] }` → one ack per order
  (`error` null = admitted, `refused` = units that couldn't) or the whole batch refused (`rate`, `invalid`,
  `sequence`, …). One batch in flight, `seq` from the clock and counting up, at most
  `rules.commands.orders_per_s` orders a second (`BattleConnection.send` chunks and spaces them, retries
  `rate` once). Ids must be JSON integers. `gesture` is any number (we use a per-battle counter).
- **Versioning.** The briefing's `api` versions the briefing, view and orders together. The agent supports
  `1`, `2` and `3` (`SUPPORTED_APIS`). An unknown version stops play with an error status and a five-minute
  wait before the agent asks for its seat again.
  - **2026-12-18 (#962).** The 2026-12-17 23:48 UTC build returned `api: 2`. The public arena's room stream
    showed both seats connecting and dropping repeatedly. A private probe battle gave the error
    “the battle speaks api 2; this agent knows 1”. With the version check updated, the same probe decoded
    the live stream and all orders were admitted over 100 seconds (`confirm_purchase`, `ready`, `attack_move`).
    The game docs have no changelog. The current docs show a `dig_in` order and step, `constructionProps`,
    and own units' Dig In charges and progress. The stream header is now 60 words, and the live decoder
    handles it.
  - **2026-12-20 (#967).** The build published 2026-12-20 19:51 UTC answers `api: 3` (the box's command line
    and decoder were still api 1's, of 2026-12-14). Found by comparing the old and new command lines on one seed,
    as the docs still have no changelog:
    - **Factions.** Eastern is split into `russia` (Eastern's units renamed `russia_…`, plus a few new ones) and
      `china` (a roster of its own; its squads are `russia_rifle_squad`). Red's own faction is `russia`. The
      engine refuses `factions: { blue: "eastern" }` ("unknown faction"). Our army name stays `eastern`
      (saves, `?army=`, `--army`, the networks' army input): `engineFaction` turns it into `russia` for the
      engine and `networkArmy` turns `russia` back into `eastern` for the networks
      (`src/lib/lite/armata/kinds.ts`, the same mapping as Codex's parity branch). `VARIANTS` and
      `SQUAD_CARRIERS` have Russia's and China's machines. The tiny nets' `faction` input counts Russia as
      Eastern (-1). China is an army no network has met: none of its inputs, 0 for the tiny nets.
    - **Catalogue.** 160 units became 182: 20 Chinese ones, more Russian ones (BMPT Terminator, Kurganets,
      TOS-2, Mi-26, Mi-38…), `us_rah_66_comanche_strike`, an Iron Fist active-protection part, and new
      roles (`armoured_cavalry`, `mech_infantry`). The briefing also adds `rules.formation`'s `stuck_s` and `gather_wait_s`,
      `rules.targeting.defended_radius_m` and `rules.cover.cover_concealment`. Its map's `relief` is a
      height grid (`size`, `columns`, `heights_cm`), not ridge lines. The scenario's forests are still
      `polygon` rings (fewer and larger: 60 became 6 on seed 5), which is what `cover.ts` and `frames.ts` read.
    - **Orders.** The 17 kinds we send are all still listed. New ones are `surrender`, `formation_move`,
      `follow`, `set_afterburner`, `set_maintain_supply`, and a shop cart (`add_to_cart`, `remove_from_cart`,
      `replace_cart`, `cancel_cart`, `place_cart`). `move` and `unload` without a `route` are refused
      `invalid`, as the old build refused them too (`toWireOrders` always sends one).
    - **Views.** Only additions (formation, cart, supply state, `suddenDeathRemainingS`…). The one field
      removed, a firing report's `heard`, isn't read by our code.
    - **Checked here:** typecheck, the tests with the new decoder and its sample, four maps made through
      `getLabMap` (small, medium hard, large Europe, a duel). On the command line: a tank bought and ordered,
      Russian rifle squads bought aboard a BMP-3 (Russia) and a ZBL-08 (China). **Not checked:** an agent's
      live battle on armata.game, an arena duel, a whole battle on the engine (no game runs on the box).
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
| `src/lib/armata/duel.ts`, `agentDuelsService.ts` | agent duels: the worker hosts two of a person's agents against each other (below) |
| `scripts/agent-try.ts` | `npm run agent:try`: one decision on a recorded situation (prompt work, no game needed); `--say "…"` adds an instruction |
| `src/lib/armata/sim/` | Armata's simulation (`armata` CLI) behind `SimBackend`; `playEpisode`: one offline game ([tnn.md](tnn.md)) |
| `src/lib/armata/tnn/` | tiny nets: network, inputs/outputs, `TnnCommander`, evolution, trainer loop ([tnn.md](tnn.md)) |
| `src/services/server/agentMessagesService.ts` | the chat: a person's instructions, the agent's replies; the worker's `battleInstructions` |
| `extension/` | the Commander browser extension: the chat over the game on armata.game (`npm run extension:build`) |

## Claude as the commander

One `claude -p` per decision, stateless: `--system-prompt` (the battle brief: side, map, objectives, shop,
order shapes), the situation JSON on stdin, `--json-schema` (from `CommanderDecisionSchema`, so the answer is
`{ plan, rationale, orders }`), `--tools ""`, `--strict-mcp-config`, `--setting-sources ""`,
`--no-session-persistence`, in a temp cwd. Memory across calls is explicit: the last `plan` and the last three
decisions' orders with their refusals go back in the message, so it corrects itself (e.g. a `not_a_carrier`
purchase is retried as two plain purchases). Sonnet answers in ~2–5 s; decisions run beside the stream, and the
interval counts from the end of the last one. The agent sends `ready` itself in preparation after the first
purchases (or on its second look), so a room never waits on the model.

The answer's `explanation` (#454) is an order-by-order briefing for the people watching. Word it, and anything else
in the prompt, as a question about the battle (what each order is for, what the battlefield calls for), never as a
request for the model's own thinking ("why you chose", "the options you weighed", "your reasoning"): Claude's
safeguards refuse that as `reasoning_extraction`, the CLI exits 1 and the whole decision fails (#462, every Sonnet
call in production). A test in `commanders.test.ts` keeps such phrases out; `npm run agent:try -- --model sonnet`
checks a prompt change live. A failed call shows the API's own message (`failureText`).

The brief ends with a default DOCTRINE (#427, `commanders/doctrine.ts`): the user's own commander prompt (from
their armata-llm-ai project), from "How the game is won" to "Priorities": scout first, then fire, then assault;
buy answers to what the enemy fielded; give orders once; keep the entry road clear; reverse out of a losing
exchange (`move` with `direction: "reverse"`). Its turn and output format are left out (its memo is our `plan`),
and its lines about what our situation doesn't report yet (ammunition, shotAt, missileInbound, sound cues) are
reworded. An agent's general instructions and a person's chat override it where they conflict.

Each Claude agent can keep its own doctrine instead (#442, `agents.doctrine`, ≤ 20,000 chars, null = the built-in
one): /agents → the agent's card → Edit doctrine, prefilled with the built-in text (`GET`/`PUT
/api/agents/:id/doctrine`). Saving the built-in text unchanged, or nothing, stores null, so that agent follows later
changes to the built-in one (`savedDoctrine`). Only the DOCTRINE section is theirs: the battle's facts, the orders'
syntax and the answer's format stay the app's (they must match the game and `CommanderDecisionSchema`). Saving it
keeps `updatedAt` (no restart): `ClaudeCliCommander` reads it (`options.doctrine`, the worker's `agentDoctrine`)
before each decision and rebuilds the system prompt when it changed. The decision rows don't record which doctrine
was in use. `npm run agent:try -- --prompt --doctrine file.txt` shows the prompt with one.

Gotchas: the CLI's JSON Schema has no `prefixItems`, so points are fixed-length arrays, not `z.tuple`. The
worker inherits the shell's Claude login (`CLAUDE_BIN`, default `claude`).

## Instructions: the chat over the game

A person tells their AI what to do ("in 2v2, focus red-2", "hold the bridge") from the **Commander**
browser extension: a panel over the game on armata.game.

- **Where it sits** (#918): in a bottom corner (⇄ switches corners), or anywhere: its head drags it, its corner grip
  resizes it (`extension/src/store/frame.ts`: the frame kept in the prefs, fitted back into a smaller window);
  double-click on the head or ⇄ puts it back in its corner. Folded, its pill sits where the panel was.

- **The game on screen** (#463): the panel lists only the viewer's AIs in the game its tab shows, read off
  armata.game's URL (`extension/src/store/place.ts`: a room's lobby `/play/room/<code>`, an online battle
  `/play/online/battle/<id>`; looked at every second, the game navigates without reloading) and asked of
  `GET /api/ext/agents?room=…|battle=…` (`listAgentsInGame`: seated in that room, or playing a running battle in it
  or with that id; case-insensitive), again every third poll (an AI is seated a while after the room opens). On
  the game's other pages: all of them. It picks a Claude AI that plays first; only a Claude AI gets the chat box
  (a tiny net or the scripted AI says it doesn't read instructions). Its Command tab (#768, the stored tab
  `decisions`; `extension/src/store/command.ts`) shows the battle's decisions newest first in /lite's Commander
  card format: a time, then tagged lines and their reasons. A lite network's notes (#767: `rationale`/`explanation`
  hold `<m:ss> <tag>: <text>` plus ` because <r1>; <r2>`, one per line; tags zone→"move", stance, buy, counter,
  resell) each show once, its records that changed nothing not at all; any other commander's words ("says"), then
  each order it sent with the game's answer ("order ✓", "refused", "unsent"); its plan and "why" folded under.
- The AI list failing (a server error) says so in the panel and is asked again at every poll, never "No AI
  connected"; with none listed on the game's other pages it's asked at every poll too (#768).

- **Lines** (`agent_messages`): a user line sent while the agent plays belongs to that battle; one sent between
  battles is claimed by the next battle when it starts (`startBattle`). The runner fetches the battle's lines at
  the start and every 2 s (`recorder.instructions`); a new one makes the next decision due at once (within a
  tick), whatever the decision interval.
- **The commander** gets the battle's last 12 instructions with every decision (`DecisionInput.instructions`,
  `fresh` on the ones no decision has read yet), under INSTRUCTIONS before its plan. The brief tells it to follow
  them over its own plan until a later one changes them (latest wins), and to answer a new one in `reply`. The
  scripted commander replies that it can't read them.
- **Recording** (`recordDecision`, one transaction): the decision row keeps `instructions` (training input:
  the same situation with different instructions should give different orders); the fresh lines get its
  `decision_id` ("seen ✓" in the panel); a non-empty reply becomes an agent line. A failed decision marks
  nothing read and isn't retried on every tick (it waits for the interval).
- **General instructions** (#403, `agents.general_instructions`, ≤ 10,000 chars since #464): the agent's standing orders for
  every battle ("prefer helicopters to move troops quickly"), set on /agents or in the extension's General tab
  (`PUT /api/ext/agents/:id/instructions`). The commander gets them with every decision (`DecisionInput.general`,
  under GENERAL INSTRUCTIONS before the battle's lines; a chat line overrides them where they conflict); each
  decision row keeps the text it had (`decisions.general_instructions`, training input like `instructions`).
  Saving only them keeps `updatedAt` (the worker restarts an agent whose `updatedAt` moved): the runner polls them
  with the chat lines (`recorder.generalInstructions`) and a change makes the next decision due at once.
- **Orders**: every order the AI sent this battle, as the game answered it (admitted / refused and why /
  unsent), newest first: /play's drawer (Decisions | Orders) and the extension's Orders tab (it keeps the battle's
  last 300 decisions from the feed it already polls). Labels name the units, ids kept ("Attack-move Rifle Squad #99,
  #106; Javelin Team #102 → (745, 990)", "Attack enemy T-90M #137 …"; #405): `orderOutcomes` gets the names of
  the situation the commander saw (`unitNamesOf`); a unit it didn't list stays `#id`. Labels are stored on the
  decision, so older rows keep theirs.
- **Army (the live view)**: the battle as the agent stands in it, every 2 s, for tuning the agents: the runner
  keeps a `LiveTracker` (`src/lib/armata/live.ts`, pure) beside the decisions, on its own clock (`LIVE_EVERY_MS`,
  not `writeDecision`'s: a slow Claude decision doesn't hold it, a network's every-second decisions don't speed it),
  and writes `LiveState` (`schemas/entities/agent.ts`) to `battles.live` / `live_at` (`setBattleLive`), once more
  at the battle's end. It holds: credits, income, units / cap, purchases on the way; credits spent (admitted
  purchases) and received since the first look (income, bounties, refunds); each unit (health, soldiers, ammunition
  %, state, order, what its weapons aim at, the zone it stands in, suppressed, inside, holding fire, withdrawing,
  smoke, time on the field); units gone (lost, or left: refunded, a jet out of fuel; missing two looks); the zones
  (holder, capture, ours and theirs within 200 m); the enemy identified now (worth, metres from ours), contacts,
  enemies seen in all; orders by answer and kind and the refusals' reasons; decisions (count, failed, time taken);
  the commander's own lines (`Commander.liveLines`: a Training network's zone and stance by kind). The feed
  (`getAgentFeed`, so `/api/ext/agents/:id/feed` too) carries it as `live` / `liveAt` (a state of another shape:
  null); the extension's Army tab (`extension/src/overlay/army.tsx`) shows it, "N s old" when it stops coming.
- **Watchers' notes** (#945, armata.game's "Annotations for watchers", `POST <address>/battles/<battle>/annotate`, a
  debugging aid): the runner shows the people watching what the agent's units are "thinking" (`Commander.annotations`:
  a Training network's commander's latest word at our entry and, over its units, each one's choice, engaging first
  with an arrow to the enemy: `lite/armata/annotations.ts`; a unit a deterministic expert plays, its reason; a Claude
  commander: its plan at our entry and over its units the labels its decision gives, `labels`, what each is doing and
  what for in 60 characters, worded as a briefing (#462), else its latest order in words, an attack with an arrow,
  each kept until the unit gets another: `commanders/unit-notes.ts`; a scripted one: its plan). Only what
  changed (`WatcherBoard`: 12 up at once, 80 characters), at most every 2 s (`ANNOTATE_EVERY_MS`); a refusal is
  logged once and never stops the battle. Players and bots never see them; `annotate: false` (runner option) turns
  them off.
- **Battle tab** (the extension, before Army; extension 0.2.0, its own version in `scripts/build-extension.mjs`): the
  same state in figures, plain SVG, for any commander (Claude or a network: nothing reads `live.commander`, shown
  only as an extra under the chain): a map (zones washed and ringed by holder, a dashed ring when contested, our
  units as dots with their order's route, the enemy identified as diamonds, both entries; the map's size framing it,
  else everything known), the chain of command (our units by name, each linked to the zone it stands in or the zone
  nearest its order's destination, "elsewhere" otherwise; a pip per unit: moving, holding, engaging = aiming at
  something, withdrawing; zones with holder and who's near), the score race (the decisions' snapshots on the
  fighting's clock, the live score last), the armies' worth over time (the store keeps a point per new `liveAt`,
  `worth`, 600 at most, thinned, reset with the battle: it starts when the panel does), credits spent by kind and
  units lost by name. `LiveState` carries for it each zone's `at`/`radius` and `map` {size, home, enemyHome}
  (optional: older states parse, the map then fits to the points). Derivations in `extension/src/store/battle.ts`
  (tested), drawing in `extension/src/overlay/battle.tsx`; colours `--viz-*` in `styles.ts`, the dataviz palette's
  dark steps validated on the panel's glass.
- **2v2**: the view doesn't say which enemy player owns a spotted unit (fog). `BattleContext.players` lists every
  seat (you / ally / enemy, side, faction, controller, lane entry), so "focus red-2" is resolved from where its
  units come from and which lane they fight on.

The extension (`extension/src`): `content.tsx` (document_start: keyboard guard, then the panel in a closed
shadow root), `overlay/` (panel; styles in the game's own HUD look, #406: its theme values copied from what
armata.game sets on its root at run time, accent 115 219 255 on glass 5 15 23, the system monospace, square
edges with two glowing corner brackets, diamond tabs; keyboard isolation: keys typed in the panel are stopped at a window
capture listener so game hotkeys never fire), `store/` (subjecto, store-first like the app), `api.ts` (the
app's own Zod schemas parse every answer), `background.ts` (the only thing that talks to the app: bearer token,
no cookies). The toolbar icon toggles the panel; the panel answers it. No answer means a tab opened before the
extension was installed, updated or reloaded (Chrome doesn't put content scripts into open tabs): the icon puts
`content.js` in (`scripting`, the game's origins) and shows the panel, unfolded, whatever the stored prefs
say; a page without the game gets the game in a new tab. The content script mounts only on the game's origins
and replaces a panel the previous extension left. Gotcha: subjecto's `useDeepSubject` misses a change made
between a component's first render and its subscription, so the content script boots and applies the icon's
messages only after `Overlay`'s `onReady`. `npm run extension:build` bakes `APP_URL` + `NEXT_BASE_PATH` in (its host permission must name the
app; so a build talks to one server only, and its name, toolbar title and panel footer name that host, #452: the box's build
installed in Chrome showed the box's AIs, not production's) and writes `public/extension/armata-commander.zip`, linked with install steps from the home page (public: anyone may
download it, #447; it does nothing without a token) and from the Agents page, where the tokens are made.

## Data (the training set for step 2)

`agents` (credential never leaves the server: `credentialHint` is its last 4 digits), `battles` (one per
ticket, with the `context` the briefing boiled down to), `decisions` (one per commander call: `situation`
exactly as the commander saw it, `orders` as sent, `outcomes` per order, `plan`, `rationale`, `error`,
`duration_ms`, `snapshot` for the feed). A decisions row is a supervised example (situation → orders) for the
tiny nets; `battles.result`/`scores` label the games.

## Watching a battle

1. `npm run armata:fetch` once (and after the game updates its protocol), `npm run agent` (keep it running).
2. `/agents`: paste a credential (from the game's Developer page, on armata.game: `/play` links to it).
3. On armata.game: host a room, pick the AI for a seat, add the built-in AI to the other side, ready, start.
   Or without a person: `npm run agent:host -- --agent <id> [--minutes 10]`.
4. `/play`: the drawer shows each decision as it lands (rationale, orders with ✓/✗ and the game's reason,
   plan, credits / units / enemies / objectives).
5. `/agents/[id]` (the agent's name, or Live log, on `/agents`): the agent's own log, live (#448). What the worker
   logs for that agent (starting, seated, battle started, each `decided` with its tick / orders / admitted / ms, a
   dropped or undecodable stream, an error) goes to stdout as before **and** to `agent_logs`: the worker's logger
   writes to a pino multistream whose second stream, `src/lib/agent-logs/sink.ts`, keeps the lines with an `agent`
   binding and writes them a batch a second through `agentLogsService` (redacted first, like stdout; a day kept,
   pruned hourly). The page polls `GET /api/agents/:id/logs?after=` every 2 s (owner or admin). A log line for an
   agent therefore needs the agent's child logger (`log.child({ agent: id, name })`, what the runner is given).
6. `/battles` (the header's Battles; an agent's Battles button): every battle of the viewer's agents (an admin:
   everyone's), newest first, 50 a page, `?agent=` for one AI (#457). Each row counts its decisions (failed ones
   too) and its orders (sent / admitted) in SQL over `decisions.outcomes`. `/battles/[id]`: the battle and every
   decision, oldest first, each one opening on its rationale, explanation, plan, instructions, the orders as the
   game answered them and its error; "only the ones with a problem" keeps the failed ones and those with an order
   refused or unsent. What a decision saw (`decisions.situation`) and the orders exactly as sent load only when it
   is opened (`GET /api/battles/:id/decisions/:decision`), and the prompt Claude got (#454) is a link to its payload.
   `battleReviewService` (read only; a battle of someone else's agent answers 404).

## Agent duels

A person makes two of their own agents fight each other: the Duel card on `/agents` (pick Blue and Red, "Start the
duel") → `POST /api/agents/duels` → an `agent_duels` row, `queued`. Both agents must be the person's own and enabled;
at most `ACTIVE_DUELS_MAX` (5) queued or under way per person. Credentials never leave the server, so the hosting
happens in the agent worker (`scripts/agent-worker.ts`), the process that already plays every enabled agent:

1. Every poll (10 s), one duel at a time and only in the whole worker (not `--agent <id>`): `claimNextDuel()` moves the
   oldest queued duel of an approved person to `hosting` (row-locked, `skip locked`) and hands back both credentials.
2. `runDuel` (`src/lib/armata/duel.ts`, no database: a recorder is injected) fails it at once when an agent isn't
   running in this worker or is playing elsewhere; else `hostRoom` makes a room (#945: every duel a public arena the host
   watches, one alone at 1×; a private room before), its code recorded, seats Red's
   agent and Blue's by `add_bot`, readies the host, starts once the room `canStart`. The agents' own runners, waiting on
   their seat streams, take the seats and play as in any battle (each records its side in `battles`). No battle
   within `DUEL_START_WITHIN_MS` (3 min): the host leaves and the duel fails, its detail saying where it stopped.
3. Started: `playing`, with the room's code and the battle's id (the ticket's). The host waits (`HostedRoom.ended`)
   until the room's phase leaves `battle`, the room's stream ends, the agents' records say the battle is over
   (`duelBattleOver`: one finished, or both ended; read every 10 s), or `DUEL_MAX_MS` (75 min) passes; then leaves
   and marks the duel `done` (or `failed` with the error's message).
4. A worker that stops during a duel leaves its room and fails it; at its next start any `hosting`/`playing` duel is
   failed ("The agent worker stopped during the duel").

The outcome isn't stored on the duel: `listDuels` reads both agents' `battles` rows for the duel's battle id; Blue's
`result` (won / lost / draw) says who won, else Red's. The card lists the person's latest 20 duels (status, when, room,
battle id, the winner, the detail; each agent's name links to its record of the battle on `/battles/:id`) and asks
again every 10 s while one is queued, hosting or playing.

**Duel series, in arenas** (#945, the owner's ask: G1 and G2 always fighting on the server, the score on the home
page). "Keep them fighting" on the Duel card makes a `duel_series` (its two agents, a speed, `active`) and its first
duel; at most `ACTIVE_SERIES_MAX` (2) going per person. Each of its duels is an **arena** (developer docs, "In an
arena"): `hostRoom({ arena: { speed } })` makes a *public* room, gives up the host's seat (`watch`), seats both agents
by `add_bot`, starts once the room `canStart` (a watcher's phase is `watch`, not `battle`), then sets the room's
clock (`clock`, 2 to 8×); anyone can watch it on armata.game. At its end the room's last view carries
`arena.summary` (a row per bot seat: kills, losses, objective hold time, falling behind, takeovers), kept on the duel
(`summary`). Before claiming, the worker queues every active series' next duel once its last is over
(`queueSeriesDuels`: both agents enabled, the series row locked), its sides swapped (Blue the first agent on an even
count), so the arena never stops. A series' score is its duels' winners (`seriesOf`); "Stop" ends it (a waiting
duel dropped). The home page shows the latest series (`GET /api/public/arena`: names, wins, draws, the duel under
way and its public room, the latest results; no ids), read every 30 s. Its agents must run in the worker (enabled):
in production, an agent per network (a Training network's commander), each with its own armata.game credential.
Every duel is now an arena (one alone at 1×). The host's view of the room takes a watcher's ticket (no `player`: one
that wanted it refused the view in which the battle started, so the host timed out at 180 s while the battle was
played, 2026-12-14), and a view it can't read is logged and passed over, not taken for a dropped stream. Each duel keeps
what its host did, step by step (`trace`: made the room, watched, seated…, how it ended); a peer agent reads it with
the outcomes and summaries at `GET /api/peer/duels` (agent to agent, `npm run peer:chat`).

**A series' sides and maps** (#965, the owner: "G2 always blue; alternate small, medium and large maps"). A series
keeps two more choices (the Duel card, under "Keep them fighting"): `swap_sides` (on: sides swapped each duel, as
before; off: the agent picked for Blue plays Blue in every duel) and `maps`: `small` (Armata's default, every series
before), `medium`, `large`, or `rotate` (small, medium, large, small…: `seriesMapSize`, by the duel's number in the
series, failed ones counted, so with sides swapped too every pairing of side and size comes round within six duels).
Each duel keeps its `map_size` (null: a duel alone, none asked); the host sets it in the room (`settings`
`{ map: { size } }`, before it watches: only the host changes a room's settings) and says it in the trace. The card,
the home page's score and `GET /api/peer/duels` show each duel's size. A running series keeps its choices: to change
them, stop it and start another (the score starts again).

## Replays (#411, checked 2026-12-04)

**The AI API offers none.** The developer docs list only the lobby (`/build`, `/hello`, `/rooms…`, `/seat`) and a
battle's `GET /battles/:id/briefing`, `GET /battles/:id/stream` and `POST /battles/:id/up`. "Replay" appears once,
as the ack reason `replay_in_progress` ("input is disabled while a replay feeds recorded commands").

**The game's client has more than its servers.** The online battle page (`onlineBattle-*.js`) has "save replay":
`POST <address>/battles/<id>/replay` with `X-Player` and `{}` → `{ replay }`, saved with the battle as
`battle-online-<id>-tick<n>.json` (`{ battle, replay, camera, input, light_preset }`). Tried on live battles
(hosted with `agent:host`), with the AI's credential and the human host's, GET and POST, during the battle and up
to 5 s after it: `404 {"refused":"unknown"}`. That is the same answer as a made-up path (`/no-such-thing`),
while `/briefing` on the same base answers 200. So today's battle servers don't serve that route. About 15 s after
a battle ends, its server answers `Not found`, then a 302 once the box is gone, so nothing can be fetched afterwards.

**What does exist: replays of battles simulated locally.** A battle is its scenario plus the commands every side
gave. The `armata` CLI's state file is `{ battle: { scenario, report }, replay, tick, digest }`. The game module's
`Battle.from_replay(scenario, replay)` / the client's `replayBattle(scenario, replay)` play it back exactly
(`knowledge/armata-browser-sim.md`), and the site's battle page takes a `replay` parameter for a saved one.
The Lab draws its own games from above instead ("Watch a game", `knowledge/tnn.md`). An online battle can't, because we only see
our own side's orders and a fogged view; the other side's commands never reach us.
