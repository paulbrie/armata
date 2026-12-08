# Lite: a toy battle trained in the browser (#469)

`/lite` (signed-in users) is a small simulator for trying ideas in seconds, without Armata's engine. Everything
runs in the page: the simulation, the training (its battles shared between Web Workers, one per core), the 3D view
(three.js). Nothing goes to the server (but the bridge's commands and events). The networks stay in the browser's storage (`armata_lite`, every 10 generations and on pause) and in a
file (Export / Import, `LiteSaveSchema`).

## The battle (`src/lib/lite/`, pure: no DOM, no Node)

- `map.ts`: a 200 m field, made from a seed. It has 10 buildings (6 m streets between them, none on a zone) and
  3 zones (12 m, one per third of the width, in the middle band). Blue starts in the south, red in the north.
- `units.ts`: five kinds, a row of numbers each (`STATS`):
  - **Infantry**: slow (1.6 m/s). Its rifles do a third against armour. It has cover next to a building.
  - **Tank**: armoured, 50 m.
  - **Helicopter**: 14 m/s and flies, so buildings neither stop nor hide it. Only infantry and transports hit it.
    It can't take a zone.
  - **Transport**: 10 m/s, 4 seats. Infantry within 9.5 m (`BOARD_REACH`) that says "ride" boards it. Losing the transport hurts
    the passengers by half.
  - **Artillery**: 160 m (25 m minimum), over buildings, 9 m blast that hurts friends too; shells fall 1.5 m off
    at point blank, 6 m at full range. It fires only when its own move this step was ≤ 0.2 m (`moved`; being
    pushed by another unit doesn't count). It fires only
    standing still.
- `sim.ts`: fixed steps of 0.25 s. Each step: move (sliding along walls), board or leave, fire at the nearest
  enemy in range and sight, turn the zones, then add the rewards.
- Orders (`world.orders`, by side, by kind): each side's commander tells every kind of unit a zone and a stance
  (−1 survival … +1 attack). Before its first word: the middle zone, stance 0 (`DEFAULT_ORDER`).
- `nav.ts`: the way there. Units no longer steer themselves; the simulator finds the way to the point an order
  gives (`wayFor`):
  - The field is cut in 4 m squares. Squares a tank's body doesn't fit in are blocked (buildings grown by 2.4 m).
  - Each goal gets a flow field: every square's walking distance to it (Dijkstra, 8 neighbours, no corner cutting).
  - A unit on a square heads straight at the goal when nothing stands between. Otherwise it heads for the farthest
    of the next 4 squares downhill that it sees straight. That aim is worked out once per square and field, the
    first time a unit stands there.
  - A map's fields are shared by every battle on it (`navFor`, by seed, 48 maps kept).
  - Each unit's last way is cached (`world.ways`): it's asked for several times a step.
  - Helicopters fly straight. `pathTo` gives the squares, for the view.
  - A zone turns after 8 s with only one side's capturing units in it.
  - Score is the seconds each side held zones.
  - It's deterministic: same seeds, same battle.
- Rewards (`RewardWeights`, editable on the page). Killing first; zones are only the commander's, and only a
  little. There is no reward for distance to a zone any more.
  - Each unit's own:
    - damage done, per 100 hp (minus friendly fire)
    - a kill, shared by those who hit it that step, by what each did
    - dying
    - following orders: per metre closer, along its way, to where its order sends it (a passenger counts too)
    - seeing exactly one enemy itself (+1 a second), and each enemy beyond the first (−1 a second each): find one,
      don't walk into many
    - artillery: standing still with a target its side sees in range (+2 a second, "steady"): stop and fire
  - The stance weighs them. Damage and kill pay ×(1 + stance/2): ×1.5 on attack, ×0.5 on survival. Death costs
    ×(1 − stance/2), the other way round.
  - The commander's (`world.commanderReward`): each enemy unit destroyed (`teamKill`), each of its own lost
    (`teamLoss`), per second for each zone its side holds (`teamZone`).
- No two units in one spot (`separate`, once a step): two of the same layer (ground, or air) closer than their
  `spacing`s (infantry 2 m, tank 5, helicopter 4.5, transport 5.5, artillery 4: about their size as drawn) are
  pushed apart, half each, never into a building.
- Fog of war (`config.fog`, on by default; `updateSight`, `world.seen`): a side sees an enemy on the field when one
  of its units is within its sight and no building stands between them, unless one of them flies:
  - sight: infantry 45 m, tanks 50, transports 40, artillery 35, helicopters 80
  - infantry next to a building is seen only within 20 m
  Units fire only at what their side sees, so artillery needs a spotter. The networks' enemy inputs and red's rules
  know only what their side sees. Saves from before fog get it on.
- `scripted.ts`: red's rules. Head for the nearest zone not held and stop in it; infantry rides the transport and
  gets off at the zone; the helicopter hunts; artillery stops once it has a target. It walks the simulator's way
  (`nav.ts`), as blue does.

## The networks (`brain.ts`, `trainer.ts`)

- One network per blue unit (`slot`: its index in the roster, `rosterKinds` order), then the commander's (the last
  slot, `slotKinds`; its own size, `shapeOf`).
- A unit's inputs (`FEATURES`), from its own point, in metres / 100. Nothing of zones: its order is a point.
  - its hp, whether it's aboard, the time, how far it is from reloaded
  - its order: the way's direction and distance (`wayFor`), and the stance
  - the nearest enemy its side sees, and how many are within 60 m
  - how many friends are within 15 m (one shell gets both)
  - the nearest free transport
  - how many enemies it sees itself (`world.sight`, / 5)
  - whether its side sees an enemy it could hit from where it stands ("target in range", `pickTarget`)
- One tanh hidden layer (8/16/32). A unit's outputs (`actionOf`):
  - go: along its way, > 0 on, < 0 back
  - engage: towards the nearest enemy its side sees, < 0 away
  - ride
  - hold: > 0 it stands still this step, to fire (artillery fires only standing still)

  The move is go · way + engage · towards the enemy. Fresh networks lean "go" on (a bias of 0.55), so units start
  out going where they're sent.
- The commander (`commander.ts`): one network for the side, deciding every 5 s (`COMMAND_EVERY_S`).
  - Inputs (`COMMANDER_FEATURES`, as its side sees the battle under fog):
    - the time
    - for each zone, west to east: owner, progress, our capturers in it, enemies seen near it, its distance from
      our units' centre
    - the share of each kind still alive
    - enemies seen, by kind and in all
    - the share of the enemy destroyed
    - our hp
  - Outputs (`COMMANDER_OUTPUT_NAMES`): for each kind, a score per zone (the highest is its order) and a stance.
- Networks are added to at the end only (`upgradeParams` pads new inputs and outputs with 0). Saves of version 1
  (before the commander) keep their settings and weights but not their networks.
- Evolution strategies per unit:
  - `population` battles in antithetic pairs, each pair on one map.
  - Each unit's network moves along its own noise, weighted by the centred ranks of its own rewards (Adam); the
    commander's the same, by its reward.
  - Then the evaluation: the networks as they are, on maps 101–103 (or the training map). A map is won when blue
    destroyed more than it lost (even: held zones longer, `won`).
- A new roster keeps the n-th network of each kind; a new hidden size starts afresh.
- In Node: about 20 ms per 120 s battle with 9 against 9, so a generation of 24 battles plus the evaluation
  takes about 0.55 s on one core (as before the commander and the ways).
- A generation is a plan, then an update (`planGeneration` → the battles → `applyGeneration` → `evaluationJobs` →
  `summarizeEvaluation`; `runGeneration` does all of it in one go, for Node and the tests). The battles in between
  play anywhere: each one is deterministic, so one core or eight learn exactly the same.

## The page

- The layout (large screens): each card (`LitePanel`, `components/lite/lite-panel.tsx`) is docked in 6 columns from
  lg, or floats: a window over the page, dragged by its title bar, resized by its corner, the one touched last on top
  (`store/actions/lite-layout.ts`; this browser's, `armata_lite_layout`; "Dock all"). Below lg every card is docked.
- `src/store/actions/lite.ts` holds the worker, the latest networks (not in `$lite`: thousands of numbers) and
  the watched battle.
- The battle is stepped each frame by `advanceLiteWatch`, with the networks as they were when it began. It
  shows the end for 3 s, then the next map.
- `src/components/lite/battlefield.tsx` draws `liteWatchWorld()`, positions interpolated between steps.
  - Shapes: one per kind. Colours: blue / red, hurt units greying.
  - Shots: lines that fade. Shells: rings their blast's size.
- Nothing of the training runs on the page's thread (it froze the page with several cores, #469):
  - the lead worker (`lead.worker.ts` → `lead.ts`, pure, tested in-process) holds the networks, plans each
    generation, updates the networks, and hands out the battles one at a time to whichever battle worker is free;
  - the battle workers (`battle.worker.ts`, one per core: the Cores field, all but one by default, kept in
    `armata_lite_cores`) get their battles from the lead straight, over a MessageChannel the page sets up, and are
    dropped when training is idle. A worker replaced mid-generation hands its battle back to the others.
  - The page hears each generation's numbers, put into $lite at most every 250 ms (one redraw for several), and the
    networks every 2 s while running, at a pause, and when Export asks. Every start (`init`) has an `epoch`; news of
    an earlier one is dropped.
  The workers are `new Worker(new URL("../../lib/lite/….worker.ts", import.meta.url))`, bundled by Turbopack under
  `/_next/` (outside the proxy).
- "Train" / "Go on" plays `runFor` generations (100 by default; 0 runs until Pause), then pauses by itself.
- The run, the workers, the networks and the watched battle live on the window (`globalThis.__armataLiteTab`), not
  in module variables. The dev server's hot reload re-runs `actions/lite.ts` in an open tab. With a module variable, the old
  copy's worker kept training while the new copy's Pause had no worker to tell.
- "The network" (`network-card.tsx`) draws one blue unit's network, or the commander's (with its orders), as it plays
  the battle on screen, 5 times a second (`liteNetwork(slot)`):
  - links by weight: blue positive, red negative, thicker the larger
  - nodes by what they carry now: its inputs, hidden layer and outputs
  The unit is picked from a list, or by clicking it in 3D. An amber ring marks it on the field, and an amber line
  shows its way to its zone.

## The bridge

The lab's bridge (knowledge/tnn.md, "The bridge") drives /lite too: one pairing, made on the Lab or on /lite (the
same Bridge card), and the tab answers the `lite` command while it shows /lite (`liteCommand`; anywhere else it says
so).
- `{type: "lite", do: "state", history?}`: the training, its settings, cores, the last `history` generations.
- `do: "train", generations?` (0: until paused), `do: "pause"`, `do: "reset"`.
- `do: "set"`, with `config` (any of the page's settings, `blue` by kind), `rewards`, `cores`, `runFor`. Settings it
  refuses come back as the command's error.
- A run that ends (its generations played, or a failure) posts a `lite` event with the last generation's numbers.
- On the box: `npm run bridge -- lite state | train 50 --wait | pause | reset | set '<json>'`.
