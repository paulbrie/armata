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
  - A zone turns after 8 s with only one side's capturing units in it.
  - Score is the seconds each side held zones.
  - It's deterministic: same seeds, same battle.
- Rewards (`RewardWeights`, editable on the page), each unit's own:
  - getting closer to the nearest zone its side doesn't hold
  - being in a zone
  - taking one
  - damage done (minus friendly fire)
  - dying
  - for a transport, its passengers' progress
  - seeing exactly one enemy itself (+1 a second), and each enemy beyond the first (−1 a second each): find one,
    don't walk into many
  - artillery: standing still with a target its side sees in range (+2 a second, "steady"): stop and fire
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
  gets off at the zone; the helicopter hunts; artillery stops once it has a target. Sidestep a wall.

## The networks (`brain.ts`, `trainer.ts`)

- One network per blue unit (`slot`: its index in the roster, `rosterKinds` order).
- Inputs (`FEATURES`), from the unit's own point, in metres / 100:
  - its hp, whether it's aboard, the time
  - the 3 zones, nearest first (offset, distance, owner, progress)
  - the nearest enemy, how many are within 60 m
  - the nearest friend, how many are within 15 m (one shell gets both)
  - the nearest free transport, the nearest building
  - its last move
  - how many enemies it sees itself (`world.sight`, / 5; the last input, added later: networks from before get a 0
    weight for it, `upgradeParams`, and play as they did)
  - whether its side sees an enemy it could hit from where it stands ("target in range", `pickTarget`; added after,
    the same way)
- One tanh hidden layer (8/16/32). Outputs: move x, z (the length is the throttle), ride, and hold (> 0: it stands
  still this step whatever the move says; added for artillery, which fires only standing still: a network rarely
  outputs a move small enough by itself, #469). Older networks get "hold" at 0 weight and bias (off).
- Evolution strategies per unit:
  - `population` battles in antithetic pairs, each pair on one map.
  - Each unit's network moves along its own noise, weighted by the centred ranks of its own rewards (Adam).
  - Then the evaluation: the networks as they are, on maps 101–103 (or the training map).
- A new roster keeps the n-th network of each kind; a new hidden size starts afresh.
- In Node: about 10 ms per 120 s battle with 9 against 9, so a generation of 24 battles plus the evaluation
  takes about 0.3 s on one core.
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
- "The network" (`network-card.tsx`) draws one blue unit's network as it plays the battle on screen, 5 times a
  second (`liteNetwork(slot)`):
  - links by weight: blue positive, red negative, thicker the larger
  - nodes by what they carry now: its inputs, hidden layer and outputs
  The unit is picked from a list, or by clicking it in 3D; an amber ring marks it on the field.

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
