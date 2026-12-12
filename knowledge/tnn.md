# Tiny nets (#400)

Small neural networks that command an Armata side, trained by evolution on **Armata's own simulation**
(`armata`, the command line from https://www.armata.game/developer/docs/simulation) against the game's built-in
AI. The method is carsim's (its car and arm labs): a tiny MLP, an evolution strategy, an exam after each
generation, and the best network kept.

```
/lab (browser) ── POST /api/trainings ──► tnn_trainings (queued)
   ▲ polls 3 s                                   │ claimed by
   └── GET /api/trainings ◄── history, progress ─┤
                                                 ▼
npm run trainer ── per generation: pop variations × maps games + the exam, `parallel` at a time   (runner "server")
   └ each game: CliBackend (copy the map's tick-0 state) → playEpisode (TnnCommander every decideEveryS) → fitness
/lab "Train in this browser" ── the same loop on the person's computer, games in Web Workers   (runner "browser")
   └ each game: WasmBackend (Armata's engine from www.armata.game, map from GET /api/lab/maps/:seed) → playEpisode
keep → tnn_networks ── /agents: commander "tnn" + network ── npm run agent (TnnCommander online)
```

## The simulation

- `npm run armata:fetch -- --sim` downloads `armata-<os>-<arch>` into `vendor/armata-sim/armata` (gitignored,
  ~100 MB). It is built with the site: a state made by another build is refused, so fetch it again when the game
  updates (the trainer's error says so).
- `armata new [--settings] [--human <side>]` makes a battle (~6 s: it generates the map); the other side is the
  built-in AI. `armata tick <state> [--orders -] [--ticks n] [--observe side]` admits orders, runs n ticks, writes
  the state back, prints acks and the side's view (the decoder's plain view, so `buildSituation` reads it as is).
- **Each `tick` replays the battle from its start.** Measured (16 cores, 2026-12-03): ~1 s per call, plus
  ~2 ms per tick played so far once both armies are out (a call at 8 min of battle: ~30 s). A game's cost grows
  with the square of its decisions: decide rarely (`decideEveryS`, default 20) and cut games short (`maxS`; the
  Lab's form uses 300 s, preparation included, for the server). A 300 s game ≈ 1–2.5 min of wall clock; ~1.2 cores
  and ~300 MB each. A whole battle (~31 min) would be over an hour: play those in the browser.
- **How long a battle lasts.** Its rules (`battle.scenario.skirmish.rules`): `preparation_s` 60, `victory_score`
  1000, `majority_s` 1800. A side that does nothing loses at 296 s (seed 1, measured 2026-12-04); two sides that
  fight go on much longer, up to ~31 min. `maxS` defaults to a whole battle (`WHOLE_GAME_S` = 1860, at most 3600):
  a game decided sooner ends sooner, and a cut game scores its lead, not a win or a loss.
- **Winning at once** (#413): the skirmish rules' `all_objectives_victory` (absent = on, and a room can't change it:
  its `rules` are only presets, skirmish or frontline) ends the battle when one side holds every objective and no
  enemy stands in any. A network that rushes all three before red arrives wins in ~3 minutes: a real win online too.
- **Red's level** (`config.difficulty`, #413): a room's settings patch takes `difficulty` easy / medium / hard. A
  battle made without one (every map before #413) is **easy**: `ai_tuning` holds its fire 20 s, no smoke, no
  dodging, no falling back, no shoot-and-scoot, and no `ai_income_bonus_percent`; medium (the game's default,
  quick matches) plays the playbook as authored at +30% income, hard at +60%. New rooms start easy. It is made into
  the battle, so it is part of the map's cache key (`seed-7-small-mixed-medium`; easy keeps the old names) and of
  `GET /api/lab/maps/:seed?difficulty=`. Trainings without one (before #413) parse as easy and stay so; the Lab's
  form offers medium.
- Maps are made once per seed and cached in `TNN_DIR/maps/build-…` (default `.tnn/`, gitignored), one folder per
  simulation build (`mapsDirFor`: the binary's size and time), so a simulation fetched again starts a fresh cache
  by itself; every game copies the tick-0 file into the training's folder (one file per parallel slot).

## The network

`src/lib/armata/tnn/`, pure (no `node:`, no DB):

| | |
|---|---|
| `net.ts` | the MLP: inputs → `hidden` tanh units → outputs (linear); carsim's flat weight order; seeded dice |
| `features.ts` | `INPUTS` (25): phase, time, credits, units, purchases on the way, health, score lead, enemies, contacts, bias; for the 3 objectives nearest our entry: holder, capture, distance, ours near, theirs near |
| `policy.ts` | `OUTPUTS` (14): each objective's share of the army (softmax), attack-move or move, spend or save, how dear, a wish per shop category (version 2: the army mix kept), then (version 3) `focus` (the shares sharpened, `e^focus`) and `group` (units bought gather at home and go to an objective we don't hold only 2–5 together); `act()` turns them into orders (largest-remainder split, units kept where they were sent, nearest free units fill gaps; purchases sent to the most wanted objective) |
| `commander.ts` | `TnnCommander` (a `Commander`, like Claude's): its rationale lists the outputs, so the feed shows the net at work |
| `es.ts` | one generation: pop/2 antithetic Gaussian nudges, rank-shaped fitness, Adam; the exam; back to the best after `back` generations without progress |
| `evaluate.ts` | the games: `fitnessOf` (lead/100 ± 3 for a win or loss + ½ per objective held more), `inParallel` |
| `trainer.ts` | a training's loop over an injected store and evaluator: start state, generations, stop / interrupt / fail |

Weights are stored in the order of `INPUTS`/`OUTPUTS`, with `INPUT_VERSION`: change either list and bump it.
Version 3 (#416) added two outputs at the end: a version 1 or 2 network plays in its own shape (`shapeOf(hidden,
version)`), and a training from one starts from it widened with zeros (`widenWeights`, `widenState` for a training
saved before: the trainer does it), so it plays as before until the training moves the new outputs. Why: watched
games (the bridge's `watch`) showed D.8 holding 2 of 3 objectives for 20 minutes and still losing, its units sent
one by one into red's bigger army (41 of 43 lost) until red took all three.
Version 4 (#416) reads `dear` differently, with the same outputs: it names a price in the category's whole list,
and until that unit is affordable the credits wait for it (version 3 chose among what was affordable now). Why: H.16,
8/8 on 101–108, won 12 of 21 maps it had never seen; on the lost ones it bought 13–15 M1151 HMMWVs (the income
trickles in, so the cheapest vehicle was all it could afford at each decision) and lost nearly all of them to an army
of 35. A version 3 network trains into version 4 as it is (same shape).

## Data

- `tnn_trainings`: `config` (TrainingConfig: hidden, pop, sigma, lr, maps, generations, decideEveryS, maxS,
  parallel, mapPool, examMaps, seed), `state` (the whole ES state, so a restart carries on), `history` (one line
  per generation: exam, mean, top, seconds), `progress` (the generation under way), `status` (queued → running →
  finished | stopping → stopped | failed).
- `tnn_networks`: name, hidden, inputVersion, weights, the training and generation it came from, its exam.
- `agents.network_id`: the network a `tnn` agent plays (set null when the network is deleted: the worker then
  reports the agent in error).

## In the browser (#402)

A training's `runner` says who plays its games: `server` (`npm run trainer`) or `browser` (a /lab tab, on the
person's own computer: the user's direction, so a laptop's cores do the work). Where `SERVER_TRAINING` is off
(production, #456: `tnnService.serverTraining()`) only `browser` is allowed, and `GET /api/trainings` says so
(`serverTraining`) for the Lab's form. Same evolution, same episodes,
same networks; only the `SimBackend` differs.

- **The engine**: Armata's game module, the WebAssembly the site ships (`knowledge/armata-browser-sim.md`),
  loaded at run time from www.armata.game (CORS `*`; `lib/armata/lab/engine.ts` finds the hashed files in the
  site's index and checks the methods it calls). `lib/armata/sim/wasm.ts` (`WasmBackend`, pure): resume the map's
  tick-0 state, `accept_order` our orders, `step()` (it runs the built-in AI's seats itself), `publish("blue")`
  → Armata's decoder → the plain view. **Same digests as the command line, decision for decision, over a whole
  game** (measured 2026-12-04: won at 148.8 s, 35–0, both ways; 6 s in headless Chrome vs 43 s for the CLI).
- **The worker**: `lib/armata/lab/sim-worker.ts`, bundled by `npm run lab:build` (esbuild) into
  `public/lab/sim-worker.js` with Armata's decoder from vendor/ (`armata-vendor` alias; `frame_reader_bg.wasm`
  copied beside it). Without `npm run armata:fetch` the bundle is a stub that says so (CI still builds). A
  worker plays one game at a time; `lib/armata/lab/pool.ts` gives each parallel lane its own worker, sends each
  map once per worker, and cuts a game by terminating its worker. While a game plays, its worker posts `progress`
  (battle clock and score, every 5 s of battle, at most every 400 ms); the pool's `onLane` turns that into each
  lane's status (`run.lanes`), which the run panel shows a core a line (`components/lab/core-list.tsx`).
- **The maps** are still made by the documented command line, on the server (`labMapsService`, the trainer's
  `TNN_DIR/maps` cache): `GET /api/lab/maps/:seed` answers the scenario, the replay and the briefing (~7 MB).
  The engine refuses a map another build made: when the site updates, fetch the CLI again
  (`npm run armata:fetch -- --sim`); the maps are then remade for the new build (a folder per build). The
  response is `no-cache`, so a reloaded tab gets the new map, not the browser's copy.
- **The lease**: `POST /api/trainings/:id/claim` (queued, or running with no tab holding it) gives the tab a
  `lease_id`; every report (`POST /api/trainings/:id/run`: status every 2 s, start, generation, progress at most
  every 3 s, end, release) renews `lease_until` (+2 min). A closed tab lets it lapse: the training shows
  "Waiting for a browser" and any tab of its owner carries it on from its last whole generation. Stop works as
  for the server (the tab hears "stopping"); a training no tab plays stops at once. `npm run trainer` only
  claims (and recovers) `runner = 'server'` rows; resume can move a training either way.
- **The page**: `store/actions/lab-run.ts` (`trainHere`, `leaveTraining`): module state, so the training goes on
  while the person moves between the app's pages; a `beforeunload` prompt guards the tab. Workers (#412): the
  "Cores to use" the person picks on /lab (1 … all the cores, 16 at most; half of them until picked), kept in
  `localStorage` (`armata_lab_cores`) for every training this browser plays; the training's `parallel` is the
  server trainer's only. Changing it mid-training resizes the pool at once (`LabPool.resize`; the evaluator's
  `inLanes` follows `pool.size`): more lanes start games straight away, fewer let the games under way finish
  and then close their workers. A worker's game is a tight loop on its own thread, so the page stays
  responsive as long as some cores are left free.

## Watching a game (#411)

The Lab's "Watch a game" card: a kept network plays one game against the built-in AI in a lab worker, exactly as
its training played them (its training's `decideEveryS` and `maxS`, its first exam map by default), and the page
draws both sides from above while it plays (`components/lab/battle-replay.tsx`).

- **Frames**: `playEpisode({ frameEveryS, onFrame })` steps the ticks between two decisions in runs of
  `frameEveryS` (1 s) and calls `onFrame` after each; orders still go in at the decisions only, so the game is the
  same. The worker's `watch` message (`lab/protocol.ts`) answers `scene`, then `frames` in batches (every 0.5 s of
  wall clock), then `result`.
- **Both sides**: each side's own units come from that side's view. `WasmGame.view(side)` publishes and decodes
  another side's view with its own decoder (a side's publications must be decoded in order). The engine's
  `referee_view()` has only counts and credits, no positions. `sim/frames.ts` (pure): `sceneOf` takes the map
  from the scenario (road centre lines, forests thinned to 12 m, building centres, objectives, entries), and
  `frameOf` takes every unit (position, health as the situation reckons it), objective holders and scores.
- **Its own page** (#416): `/lab/watch` (`components/lab/watch-view.tsx`), linked from /lab's header, so the replay
  growing doesn't move the lab's page about. Each unit's type is written beside its symbol (a "Names" switch).
- **Who destroyed whom** (#416): the decoder's `skirmish.report.events` (spawns, refunds, kills with the unit
  credited, `killer`) is in each side's view *during* the match, not only at its end (map 103 at hard: 59 kills,
  all sent with the frames). Our `PlainViewSchema` drops it, so `killsOf` reads the raw view; the worker sends
  each kill once (`killKey`) with the frame that first lists it (`frame.kills`), and a last `kills` message for
  any the final report adds. `$watch.kills` gathers them; the replay lists them up to the playhead, newest first.
- **View range, life, kills on the left** (#418): each unit has a dashed circle at its kind's ground sight (the
  catalog's `sensors.ground_m`, briefing → `UnitInfo.sightM` → `scene.kinds[kind].sightM`; none for aircraft,
  which see the ground at 1 m) behind a "View range" switch, and a life bar above its symbol (green, amber below
  60 %, red below 30 %). The kills list sits left of the map on wide screens, under it on phones.
- **Ammunition, who is seen** (#425): each own unit's `mounts[].ammo` in the raw view (rounds left per
  ammunition kind, null for unlimited; our schema drops it, so `roundsOf` reads the raw view) is summed per unit;
  `frame.units[].ammo` is that as a percent of the most rounds the unit has carried yet (the worker keeps the most,
  so a resupply reads full again). A unit whose weapons never run out (a HMMWV, a Little Bird) has none. The
  watch draws it as a grey bar under the life bar. `frame.units[].seen`: the other side's view identifies it now.
  `identified` ids are that side's own handles, not the unit's id (an Abrams #3 is red's #1), so each one is
  matched to the unit of the same kind where it stands (within 5 m; at the same tick it is 0 m). The watch rings it
  in the colour of the side that sees it (a "Seen" switch). The bridge's watch summary counts both per side, each
  minute: `timeline[].seen` (that side's units the other sees), `lowAmmo` (at 25 % or less) and `aiming` (units
  aiming at an enemy unit).
- **Who aims at whom, step by step** (#425): each mount's `target` in the raw view (`identified` or `contact` with
  that side's handle, or a ground point) becomes `frame.units[].targets`: the enemy unit (through the same handle
  match as `seen`), a contact's centre, or the point. The watch draws an arrow from the unit to each (dashed for a
  contact or the ground; a "Targets" switch), names them in the tooltip, and lists them beside the kills ("Targeting
  now", the frame shown). The ‹ › buttons, or ← → anywhere but a field, step one frame and pause.
- **Cost**: a 240 s game recorded at 1 Hz takes ~8 s in headless Chrome, and a game the built-in AI won at 451 s
  took 13 s. A whole battle is up to ~1,900 frames, held in `$watch`, a plain `Subject` (not proxied).
- **When armata.game deploys** (22:57 UTC on 2026-12-04; 15:04 UTC on 2026-12-05), the site's engine refuses every
  cached map ("replay was recorded by a different simulation build", or a new field it can't find, e.g. "missing
  field `biome`"), and that breaks browser training and watching alike; the lab's error says so. Fix:
  `npm run armata:fetch -- --sim` (the maps follow the new build by themselves), `npm run lab:build`, restart
  `npm run trainer` and `npm run agent`, and reload the lab's tab. Check the site's build:
  `curl -sI https://www.armata.game/developer/docs/files/armata-linux-x64` (last-modified).

## The bridge (#415)

An agent (Claude on the box) works in a person's /lab tab, so *their* computer (an M5...) plays the trainings and
tests it asks for: modelled on carsim's agent bridge, cut to the lab.

- **Pairing**: the Bridge card's Connect (`POST /api/lab/bridges`) makes a `lab_bridges` row and shows a code
  (`K7QF-2M9X`: 8 of 32 characters, 40 bits; one use, 10 minutes; any case, dash optional). The agent claims it
  (`POST /api/lab/agent/claim {code, agent}`, 10 tries per 10 min per address) and gets a token (`alb_…`, shown once).
  Code and token are stored as SHA-256 hashes. A person has 4 pairings open at most (one more closes the one used the
  longest ago). The tab keeps its pairing in `sessionStorage` (`armata_lab_bridge`): a reload carries it on (the code,
  shown once, is gone: "New code"), another tab doesn't share it. Disconnect (`DELETE /api/lab/bridges/:id`) ends the
  token at once; so does signing out of the tab's loop (401).
- **The agent acts as the person, as a plain user** (`requireBridgeAgent`: `role: "user"` even when an admin paired),
  and only on the lab: no route of the app's takes its token but `/api/lab/agent/*` (public + csrfExempt rows,
  checked in the handler).
- **Commands** (`POST /api/lab/agent/command {type, ...}`, `BridgeCommandSchema`): the server's own
  (`trainings`, `training {id}`, `networks`, `train {name, config, fromNetworkId?}` (a *browser* training), `stop`,
  `resume {id, generations?}` (in the browser), `keep {id, name}`; no delete) run in `labBridgeService` and reach the
  tab as a line for its log (`notice`); the tab's (`state`, `cores {count}`, `exam {networkId, maps, difficulty?,
  decideEveryS?, maxS?}`, `leave`, `say {text}`, `reload {now?}`, `watch {networkId, map, difficulty?, decideEveryS?,
  maxS?}`) go to it through `lib/lab-bridge/hub.ts` and wait 30 s for its answer (409: the tab isn't listening; 504:
  no answer). An `exam` or a `watch` answers at once; its result comes as an event.
- **Reload** (#416): the tab starts nothing new, leaves its training once the generation under way is saved
  (`leaveTraining({ afterGeneration })`: nothing played is lost; `now`: at once, that generation's games lost), cuts
  a test, posts a `page` event, then `location.reload()`. Leaving first also drops the training's "leave this page?"
  prompt, which would otherwise hold the reload until someone answers it. After the reload the pairing carries on
  from sessionStorage and autoplay takes the training again (its lease was given back). `state.loadedAt` (when the
  page was loaded) tells the agent it happened. Use it after a client-code change, or after armata.game updates.
- **Watch** (#416): one game of a kept network on a map, played by `watchGame` beside whatever the tab does (one
  more worker; the person sees it on /lab/watch too); a `watch` event carries `summarizeBattle`'s numbers
  (`lib/armata/sim/summary.ts`): what each side fielded (by unit and category), lost, and to what, and points,
  objectives and units every 60 s: why a network loses a map, without the frames.
- **What-ifs** (#416): `exam` and `watch` take `tweak {output: delta}` (CLI `--tweak dear=2,group=1`): the
  network's outputs' biases nudged (`tweakWeights`, commander.ts), named so ("G.16 (dear+2)"). One that tests well
  becomes a network to train from with the server command `derive {networkId, name, tweak}` (exam null, the
  source's training and generation). Found this way: G.16 with `dear` +2 buys real units instead of HMMWVs and
  wins 101 and 102 outright. Judge with `--maxS` past 1860 too: a game cut at 1860 s scores neither win nor
  loss, and on 103 red took the last objective at 1910 s.
- **A training's version** (#416): `config.version` (3 or 4: a version with the current outputs; absent: the current
  one) is how its networks read their outputs, in its games (server and tab) and on the network it keeps. A training
  from an older network keeps that network's reading so: H.16 with `buy.veh` +1 won 17/21 at hard on 109–130 as a
  version 3 network, and version 4 reads `dear` otherwise (L, from H.16 as version 4, stayed at 11–14/30).
- **Hold rule** (#416, `tnn/hold.ts`): `exam` and `watch` take `hold {ratio?, lead?}` (CLI `--hold ratio=1.5,lead=100`):
  once the enemies seen are `ratio` times our units, or we lead by `lead` points, and we hold an objective, the
  network's moves give way and the whole army goes to one held objective (kept while ours), purchases arriving there.
  Why: at hard, H.16's losses while far ahead (121: 209–36, 111: 200–93) were red taking all three objectives at once
  from 3–7 units spread over two, against 12–23. A fixed rule in the game worker, named so ("H.16 (hold ×1.5)");
  trainings never have one. If it pays, a network output can learn it.
  Result (2026-12-06, M1, H.16 at hard on 109–130 without 125, 21 maps): none 12 won; ×1.5 11; ×2 12 (124 won,
  130 lost); +100 11 (121 won on points at 2391 s; 112 and 119 lost); ×1.5/+150 9. Still lost while ahead with
  the whole army on one objective (+100: 111 254–140, 118 224–96, 124 400–154): red takes that one too. Being
  outnumbered 3:1 is the problem, not where the army stands: buying and trading come first.
- **Placing what-ifs** (#416, `tnn/policy.ts` `PlayOptions`): `exam` and `watch` take `play {spread?, guard?}` (CLI
  `--spread`, `--guard 1`; put them after the maps). `spread`: each unit goes to a spot of its own inside the
  objective (`spotOf`, fixed by its id, 25–80% of the radius) rather than onto its centre, so a Grad salvo or a
  bomb (blast radii up to 30–80 m) doesn't hit a pile. `guard n`: at an objective of ours that is quiet (nobody
  taking it, no enemy or contact within 400 m), at most n units; the rest of its share goes to the objectives that
  aren't quiet, by their shares (all quiet: nothing moves). Why: the person saw units pile up on a captured objective
  with no enemy about. The network already sees each objective's holder, ours near and theirs near; its outputs
  (a share per objective) can't say "leave a guard". Not a fitness penalty: the exam's wins say whether it pays.
  Trainings and agents never have them; if one pays, it can become how every network plays.
  Result (2026-12-06, M1, H.16+veh1 at hard on 101–130 without 104 and 125, 28 maps): none 23 won; spread 14;
  guard 1 20; guard 2 21; spread + guard 1 19. Spread loses because the army is small: on 121 (none: won 71–0 at
  209 s) blue was down to 2 units by 120 s against 13, red took an objective at 140 s that it never took before,
  and blue lost 107–62. Three to six units standing together fire together; spread, they're picked off one by one.
  Guard moves wins and losses between maps (106, 120, 122 and 129 lost; 130 won) for no gain. Neither is kept.
- **The playbook** (#416, `lib/armata/playbook/playbook.ts`, bridge `exam`/`watch --playbook '<json>'|@file`): a
  hand-written strategy played instead of a network, its settings sent with the test (no build): an opening and an
  army mix by role/name/filters, the army on one objective or spread (one unit for each objective we don't hold, the
  rest where the enemies are), artillery standing back, set up and firing, supply beside it. A watch's event carries
  a decision log (`data.log`: each decision's rationale and the orders the game refused). Found by playing at hard
  (2026-12-06, M1; 28 = 101–130 without 104/125, 30 = 131–160):
  - **rush-am** (two M1E3 Abrams first, then Abrams : HMMWV : M-SHORAD 3 : 3 : 1, at most 2 AA, spread, attack-move):
    26/28 and 20/30, against H.16+veh1's 23/28 and 14/30. Holding every objective wins outright, so speed and
    coverage win: a unit on each objective nobody holds, and the best tank (Trophy) where the enemies are.
  - Worse: everything on one objective with artillery 7/28; plain move 23; Stryker ICV runners 23; HIMARS added 22;
    attacking red's objectives only in groups of 3 or 5: 18, 14 (waiting lets red grow); 1 or 2 kept on each held
    objective 25, 24 (20/30); M1A2 SEP v2 instead of the M1E3 16.
  - Artillery fires (set up, `attack` on what's seen) but rarely kills; red's air contacts are refused (`air_contact`).
- **Patterns from ~330 games** (2026-12-06, M1, hard; test games carry their match report, `sim/frames.ts reportOf`:
  what each side fielded, lost, and who killed whom; `/tmp/armata-396-pb/analyze.py` reads them):
  - Wins are fast (about 200 s: every objective held); losses are long, and mostly while ahead on points: red ends
    them by taking all three at once. The side far behind gets up to +50% income (`catch_up`), so red outgrows us.
  - Ours: HMMWVs are runners (197 fielded, 136 lost, 8 kills in 40 games); the M1E3 kills about one unit each
    (mostly ZTQ-15s); the M-SHORAD 0.6–1.1 (Su-30s, Su-34s, Mi-8s); the **AH-64E Apache 1.6–2.2, T-14s too** (the
    only thing that does), though red answers air with Pantsir, FN-6 and MiG-31s. HIMARS: 7 bought in 40 games
    (games end before there's money), 0 kills; Stryker RV spotters 0 kills (they aren't meant to).
  - Theirs: the T-14 Armata kills 2.5–3.7 each and is almost never lost; Tigr-M and BTR-82A (250 fielded per 40
    games) are hardly ever lost: red's runners, which take our empty objectives.
  - Totals on 98 maps (28 + 131–160 + 161–200): rush-am 75, with up to 2 Apaches 77, plus `odds` 1 (attack an
    objective only with as many units as enemies seen there, else hold ours nearest it) 76: the same within noise.
    Spotters + HIMARS, or spotters + Apaches: 32/40 on 161–200 (rush-am 29). Maps 133/134, 158/159, 184/185, 191/192
    are the same games (duplicate maps).
- **Version 5** (#416, `tnn/policy5.ts`): the outputs are the playbook's knobs, read each decision (`planFromOutputs`):
  go1–3 (each objective's pull), attack, spend, take (objectives we don't hold), keep, opening (tanks first),
  weigh (the enemies' pull), and a wish for each of 7 kinds (tank, runner, air defence, artillery, attack helicopter,
  troop carrier, infantry; faction-free filters). Its own family: it trains only as 5, and from a version 5 network
  (`sameFamily`). The bridge's `seed <name> --version 5 --hidden 6 --biases …` makes a network of those biases (the
  hidden layer's input side small and random, its links to the outputs 0): with `SEED_V5` it plays rush-am exactly
  (R5.0: 26/28, the same games), and a training moves it from there.
- **Duels** (#416, bridge `exam <net> <maps> --rival <networkId> [--rival-playbook @plan.json] [--side red]`): the
  other side is a kept network (or a playbook), not the built-in AI. The map is a duel's (`GET /api/lab/maps/:seed?duel=1`,
  the command line's `new --human blue --human red`, cached as `seed-…-duel.json`, red's briefing beside blue's: the
  map's `rival` seat); the worker seats both (`playDuel` in sim/episode.ts: both decide at the same ticks, each side's
  orders admitted for its own player), and the result is the tested side's. Found (2026-12-07, M1, maps 101–150,
  each side once, against R5.1, the Apache plan as a network):
  - The mirror (R5.1's plan as a playbook) 46–54: blue is the weaker side (18–32 as blue, 28–22 as red).
  - **R5.1 has no air defence as red**: its pick wants a vehicle that needn't set up, and the Eastern faction has
    none (Pantsir, Buk, S-300/350 set up; Igla-S and FN-6 are infantry). Two Apaches first, then M1E3 : LAV-25A2 :
    M-SHORAD : Apache 3 : 2 : 1.5 : 2 (b7) won **48/50 as blue**; one Apache and one M1E3 first 44; two M1E3 first 20.
  - As red the same trick doesn't work (R5.1's blue buys M-SHORADs: Ka-52s first 20–25/50). Red's Pantsir-SM
    bought by the playbook made 0 kills: the playbook sets up only artillery.
- **Version 6** (#416, `tnn/policy5.ts` `OUTPUTS_V6`, features.ts `ARMY_INPUTS`): version 5's knobs plus
  `opening.heli` (attack helicopters bought before the opening's tanks, 0–2), and inputs that see the armies: our
  faction, what each army is made of (ours whole, theirs as seen: air defence, artillery, aircraft, tanks, light
  vehicles, infantry, a fifth each) and what each is worth. Its menu's air defence may be one that sets up: the
  playbook now sets such air defence up behind the front (role `shield`), so red gets the Pantsir (version 5 never
  bought red any). Its own family. Why: R5.1 is a network in name only (its links to the outputs are 0, so it plays
  its biases whatever it sees, the Apache plan exactly); `seed … --links 0.3` gives a version 6 seed small random
  links to the outputs, so its knobs move with what it sees from the start, and the discrete knobs (rounded, or by
  sign) sit near enough their thresholds for a training's nudges to change what it does (`opening.heli` 0.3).
- **The scripted agent** (#468, `commanders/tactician.ts`, what a "scripted" agent plays; in the lab
  `exam`/`watch --playbook '{"commander":"tactician",…}'`, each rule a setting of `TacticsSchema`): rules, no model.
  Coverage as rush-am (one unit for each objective we don't hold, the rest by the enemies about each), a mix bought
  against what was seen in the last 90 s (air defence against aircraft, tanks/Apaches/ATGM carriers against armour, no
  helicopters into their air defence); options: squads riding IFVs or flown in (the empty helicopter refunded), odds,
  salvage, anchors (anti-tank teams kept on an objective of ours), and three rules off by default because they lost
  games: `spread` (each unit on a spot of its own at its objective, a centre and two rings 24 m+ apart inside the 50 m
  circle, against artillery), `focus` (focus fire on the most dangerous enemy in reach, units at their objective only),
  `smoke` (when a vehicle is hit). Found at hard (2026-12-08, M1; 28 = 101–130 without 104/125, 30 = 131–160):
  - on the build of that morning: the three on, tank : runner : AA : Apache 3 : 1 : 1 : 1, two M1E3 first, at most 3
    runners, **27/28 and 20/30**, against rush-am (R5.0) re-run on the same build 23/28 and 17/30. Worse or no better:
    3 runners per share 26/28 (HMMWVs die without kills); Bradleys with squads aboard 24/28; odds 1 26/28; an Apache
    opening 24/28; ATGM carriers 19/30; salvage 25% 20/30; anchors 1 20/30, 2 17/30. On 131–160 each of the three
    rules alone off: focus 26/30, smoke 26/30, spread 24/30.
  - on the afternoon's build (armata.game updated again): the three on 25/28 and 24/30 (49/58); focus and smoke off
    24/28 and 26/30 (50/58); all three off, the defaults since, **25/28 and 27/30 (52/58)**, wins in 234 s on average
    on 101–130 against 358 s. Grouped on the centre, units take an objective sooner, and artillery costs less than that.
  Losses are red's numbers: +60% income and catch-up give it 15–25 units against our 1–5, and it takes all three at
  once while we lead.
- **A training's rival** (#416, `config.rival`: a kept network; browser trainings only): every map of the pool and
  the exam is three games, against the built-in AI and a duel against the rival on each side ("101", "101@blue",
  "101@red": `sim/maps.ts withDuels`, the lab's evaluator plays them), all in one fitness and one exam.
- **After armata.game updates** its engine, the maps the server made with the last build are refused ("a different
  simulation build"): `npm run armata:fetch -- --sim` (the maps' cache moves to the new build's folder by itself),
  `npm run lab:build` if the decoder changed too. A failed training, test or watch makes the tab forget its maps and
  its engine lookup (`forgetGameFiles`), so the next one fetches both anew; `reload` if it still refuses.
- **Live state in memory** (`bridgeHub`, on `globalThis`, one process): the tab long-polls
  `GET /api/lab/bridges/:id/next?wait=25` (listening = a look open or one in the last 35 s), answers on
  `/answers`, and posts events on `/events` (`exam`: the result and each game; `training`: started, ended with its
  message; `message`: what the person typed in the card). The agent long-polls `GET /api/lab/agent/events?after=&wait=`
  (the last 200 kept). A restart loses what was in flight (the pairing stays; the agent asks again).
- **The tab** (`store/actions/lab-bridge.ts`, `components/lab/bridge-card.tsx`): module state like lab-run, so it
  goes on across the app's pages (resumed from sessionStorage on /lab). While paired and idle it plays the browser
  trainings waiting for a browser (queued, or a lease run out), oldest first, one after another (`autoplay`); one that
  failed here waits 5 minutes before it is tried again. A test (`examHere` in lab-run.ts: a network once per map in a
  pool of the tab's "Cores to use", scored by `examine` as the trainer's exam) never runs beside a training: each
  refuses while the other runs.
- **/lite** (#469, knowledge/lite.md): the same pairing drives the toy simulator's training while the tab shows it
  (the `lite` command: `state`, `train`, `pause`, `reset`, `set`; a `lite` event when a run ends).
- **On the box**: `npm run bridge -- claim <code>`, then `status`, `state`, `trainings`, `train '<json>'`,
  `exam <networkId> 101,102 --difficulty hard [--wait]`, `watch <networkId> 103 --difficulty hard [--wait]`,
  `reload [--now] [--wait]`, `events --follow`... (`scripts/lab-bridge.mjs`; `ARMATA_URL`, default the dev server;
  the token in `~/.armata-bridge.json` per app URL, with the last event read). `--wait` follows the events until the
  result's own (by its `examId`/`watchId`), or until the reloaded page answers with a new `loadedAt`.
- Checked for real (2026-12-05, headless Chromium on the box against a standalone build): a training queued with
  `train` played in the tab (a generation in 12 s), `keep`, then `exam` on map 101 came back as an event.

## Sharing a network: the public /networks page (#416)

A kept network's owner (or an admin) ticks it on `/networks` to show it there; anyone can then see the list and
download it, for Armata's developer to seat it beside the built-in AI.
- `tnn_networks.exposed_at` (null: private). `PUT /api/networks/:id/exposed {exposed}` (tnnService
  `setNetworkExposed`; exposing again keeps its date).
- `GET /api/public/networks` lists the exposed ones, without weights. `GET /api/public/networks/:id` gives one as a
  file (`NetworkFileSchema`, `tnn/network-file.ts`): the weights, their layout, the inputs and outputs it has for
  its version, and how often it decides. Both are public and rate-limited; a private network is a 404 like an
  unknown one.
- `public/tnn/armata-tnn.mjs` (`npm run lab:build`, from `tnn/player.ts`) is one ES module with no dependencies:
  `createTnnPlayer({ network, briefing }).decide(view)` takes the side's `toPlain` view and returns Armata's wire
  orders for `Battle.accept_order`. It is the lab's commander, plus `ready` in preparation (`addReady`, shared
  with `sim/episode.ts`). Played through the bundled module on Armata's engine, H.16 gives the same games as the
  trainer (101, 103, 106: same results, scores and times).
- #932: the page shows the files it is built from ("Inside armata-tnn.mjs", `networks/module-explorer.tsx`): the build
  writes `public/tnn/armata-tnn.sources.json` beside the module from esbuild's metafile (our files whole, with what
  each imports; zod by name and size), so the list is exactly what that build bundled. Read in import order from
  `player.ts` (`tnn/module-sources.ts`), each with its header comment's first paragraph: a file bundled into the
  module keeps a header comment that says what it is for (one right above a declaration is that declaration's).
- #910: what is shown there is for anyone's agents too. `agentsService`'s check takes a network or a Training save of
  the agent's owner, or one shown on /networks (`exposed_at`; an admin's agent any); one taken off later stays with the
  agents that picked it (it could be downloaded meanwhile), deleted they have none. Both public lists carry `trainedBy`,
  the owner's name as Google gave it (`users.name`; null: "a player"), never their email or account; /networks shows it
  beside each name, and the Agents page's pickers list "Yours" then "Shared on /networks" with it (`$agents.shared`).
- Every card of the page pops out into a window of its own (#866, `components/layout/pop-out.tsx`, the bridge
  window's helpers): `<PopOut title>` around a card and `<PopOutButton />` in its `CardAction`. Chrome's Document
  Picture-in-Picture (on top) when it is free, one per tab, else a popup, so several can be out at once; the card is a
  portal there (same state and store), the page keeps a line with "Back in the page", closing the window brings it
  back. Inside, what needs the focused document (the clipboard) takes `usePopOutWindow()`'s window.

## Experiments by script (#416)

`scripts/tnn-node-sim.ts` plays tiny nets with Armata's engine (the WebAssembly a /lab tab loads) in Node worker
threads, on the trainer's cached maps: `npm run tnn:sim -- exam <networkIds> <seeds> [--difficulty hard]`. Its
`playOn` / `simPool` serve two experiments: `scripts/tnn-experiment-roles.ts` (fixed rules moving each unit by its
role around the net's goal) and `scripts/tnn-experiment-squads.ts` (a frozen "general" net plus one small net per role,
evolved). They play real games, ~300 MB per thread: run them on a person's own machine, never on the shared server.

## Next

- Supervised warm start from the `decisions` table (Claude's games: situation → orders).
