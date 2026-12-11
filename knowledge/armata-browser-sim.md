# Armata's simulation in the browser (exploration, #401)

Question: can the game's simulation be taken from the files the site downloads, and used to train tiny
networks in the browser? **Yes, measured: the site ships the whole battle engine and the built-in AI as one
self-contained WebAssembly module. In headless Chrome it replays a battle made by the `armata` command line
(#400) to the identical digest, at about native speed, and steps a live battle with the built-in AI playing.
It is an internal, undocumented interface, though; the documented route is the command line.**

## What the site ships

`https://www.armata.game/` (Vite build, hashed names that change with every deploy):

| File | What it is |
| --- | --- |
| `assets/game_wasm_bg-<hash>.wasm` (12.3 MB) | the game: battle simulation, map generation, built-in AI, scenario tools (Rust, wasm-bindgen) |
| `assets/module-<hash>.js` | its wasm-bindgen glue (minified ESM); `initSync({ module })` takes the bytes |
| `assets/worker-<hash>.js` | the page's battle worker: runs a local battle and publishes each side's view |
| `assets/seats.worker-<hash>.js` | the built-in AI's worker (`HostedSeats`) |

- **Self-contained.** The module imports only `Error`, a throw and `report_panic` from its host. There is no
  DOM, no clock, no randomness and no threads (no SharedArrayBuffer, so no COOP/COEP headers are needed). It is
  pure deterministic compute, so it runs in a Web Worker, or in Node (the worker has a Node code path that reads
  `wasm/game_wasm_bg.wasm` from disk).
- **Open to other origins.** The page, the JS chunks and the `.wasm` answer `access-control-allow-origin: *`
  (immutable, one-year cache). A page on our origin can fetch `index.html`, find the current asset names, and
  load the module without us hosting a copy.

## Since armata.game's 2026-12-10 build: the battle behind a `Session`

The module no longer exports `Battle`: it exports a `Session` (and `BuiltinSeat`, `WorldView`, `Showground`…) whose
one method, `call(bytes)`, takes a request and answers bytes. The site's own worker (`assets/worker-*.js`) wraps it in a
`Proxy` that makes the `Battle` below again; `src/lib/armata/lab/session.ts` does the same (`sessionEngine`), and
`lab/engine.ts` loads either shape.
- **A request**: the object's handle (u32; 0: a static, `Battle.new`, `Battle.resume`, `Battle.from_replay`), the
  method's name (text), its arguments. **An answer**: a status byte (0 done, 1 refused, 2 failed: the reason as text)
  and its values. **Values**, tagged: 0 nothing, 1 a boolean (u8), 2 a number (f64), 3 a u64, 4 text (u32 length +
  UTF-8), 5 a typed array (u32 count + its bytes: words), 6 an object's handle (u32). Little-endian.
- **`tick(ticks, seats, sides, pending, everyTick)`** replaces `step()`, `tick()` and `finished()` (the fifth flag since
  armata.game's build of 2026-12-11: "`tick` takes a flag as argument 5"; its worker passes `false` to read the state,
  `true` to publish after every tick of a run): it plays `ticks` (0: none) and answers
  `[tick, finished, seated, digest?, …the publications of the sides listed]`. With `seats` false the built-in AI still
  plays inside it (checked on the M5, 2026-12-10: Armata's AI bought, moved and took zones).
- **`publish(side)`** answers the side's words themselves (tag 5), no pointer into the memory (`publication_ptr` is
  gone): `EngineBattle.words`.
- **`Battle.new(scenario, seed)`** takes the seed as a number (f64), not a u64 ("takes a number as argument 2").
- `accept_order`, `digest`, `observation_layout`, `free` as before; an order refused outright may come as status 1 (read
  as an ack with its reason).
- The briefing changed with it: a mount's `weapons` are `{ row, name? }` objects (the id is `row`), not ids
  (`WeaponRefSchema` reads both); with ids only, the server failed to make any new map ("Something went wrong").

## The interface (from the glue, until 2026-12-10)

`Battle`, the simulation:
- `new Battle(scenario, seed)`, `Battle.resume(scenario, replay, tick)`, `Battle.from_replay(scenario, replay)`.
- `step()` / `step_alone()` / `tick()` / `finished()` / `digest()`.
- `accept_order(side, player, orderJson, queued)` returns the ack JSON (`error`, `applied_tick`).
- `publish(side)` gives a length, and `publication_ptr(side)` the side's view words in the module's memory.
  This is the same publication the battle stream carries, so `frame_reader` (vendor/armata-client) decodes it
  and `observation.ts`'s `toPlain` reads it.
- `observation_layout()`, `referee_view()`, `replay_json()`.
- `seats_setup()`, `active_seats()`, `send_seat_turns(turns)`, `set_controllers`, `hand_over`, `reset_seat`.

`HostedSeats(setup, seed, layout)`, the built-in AI as the site's own worker hosts it:
- `read(side, words)` for every published frame.
- `turn(active, acks)` returns turns JSON, which goes back with `battle.send_seat_turns(turns)`.
- **Not needed to play against the AI**: `Battle.step()` already runs the built-in AI's seats (its digests
  match the command line's); `step_alone()` is the one without them. Feeding `HostedSeats` on top of `step()`
  makes the AI act twice (found in #402, 2026-12-04).

Also exported: `PreparedWorld` (`from_scenario`, `from_bundle`, `skirmish_scenario(…)`, `into_battle`,
`into_resumed`), `generate_map`, `battle_briefing`, `synthetic_skirmish_setup`, `skirmish_lanes`,
`resolve_rules`, `resolve_catalog`, `world_layout`, and a few lab/scenario tools.

**It maps onto the command line's battle file.** `armata new` writes `{ battle: { scenario, report }, replay,
tick, digest }`; the scenario is a ~3.5 MB JSON string. `Battle.resume(scenario, replay, tick)` takes exactly
those. So a battle can be made with the CLI (or, once its arguments are known, with
`PreparedWorld.skirmish_scenario`) and stepped in the browser.

## How a browser trainer would work

```
/lab page ── N Web Workers, each:
   load module (fetched from armata.game, CORS *) → Battle.resume(scenario, replay, 0)
   loop: battle.step() × k
         → publish("blue") → frame_reader → toPlain → buildSituation (src/lib/armata/situation.ts, already pure)
         → TNN forward (#400's network + features) → toWireOrders → accept_order
         + HostedSeats plays red (read / turn / send_seat_turns)
   → episode reward (score, kills, objectives) → main thread
main thread: evolution strategies (#400's trainer) over the workers' episodes → best weights → POST to our API
```

Our own code is mostly reusable as it is: `situation.ts`, `orders.ts`, and the decoder wrapper are pure
TypeScript. The network and the ES trainer (#400) would need a second `Sim` backend beside the CLI one.

**Why it could be much faster than the CLI.** The CLI replays the whole battle from its start on every `tick`
call (that's how it proves determinism from a file), so a call costs more the longer the battle runs. The
in-memory `Battle` keeps its state, so stepping is constant cost per tick. Each worker is one core; a browser
gives as many workers as the machine has cores, and the tiny nets need no GPU.

The extension (#399) also runs on armata.game itself, so it could load the module same-origin. That's a
possible home for training as well, but a page of our own is simpler.

## Risks

- **Undocumented.** The developer docs offer the decoder and the `armata` command line ("play thousands of
  battles to learn from") but not the site's game module. Its asset names change with every deploy, and its
  method signatures with any release, without notice. A loader would find the assets from `index.html` and
  check that the names it needs exist; the battle file's build check (another build refuses a state) applies
  here too.
- **Permission.** The docs give no license for either. Using the documented CLI for training is clearly
  intended. Running the site's own engine from our page is a grey area: ask the Armata developers before
  building on it.
- **Size.** 12.3 MB per worker load (cached after the first), and the scenario is ~3.5 MB of JSON per battle.

## Measured in headless Chrome (2026-12-03)

The module was loaded from www.armata.game in headless Chromium on this server (16 shared Xeon cores), on
battle files #400's `armata` command line made. The probe scripts were kept outside the repo.

| | browser (WebAssembly) | `armata` CLI (native, #400) |
| --- | --- | --- |
| fetch + compile + init the 12.3 MB module | 0.24 s + 0.02 s + 0.02 s (cached after) | — |
| resume a tick-0 battle (parse the 3.2 MB scenario) | 0.7 s, **same digest** (`b0eb60903bdc6a91`) | `new` 5.8 s (makes the map too) |
| replay a fought battle, 15,972 ticks | 36.5 s = **2.3 ms/tick**, **same final digest** (`fccd445147b4de8d`) | 33.2 s = 2.1 ms/tick |
| preparation, built-in AI seated (read + turn every tick) | 0.08 ms/tick | 0.3–0.6 ms/tick, + ~1 s per call |
| second minute, AI's 9 units on the move | 0.84 ms/tick | — |
| fighting (~25 units a side), stepping on | 2.3–3.5 ms/tick | ~2 ms/tick + the replay on every call |
| memory per battle | 54 MB at tick 0, 125–170 MB in play | 250–330 MB |

- **WebAssembly runs at ~1.1× native here**, not the 1.5–3× assumed before. The command line's cost is its
  replay-from-start on every call, which the in-memory `Battle` never pays.
- **A 300 s game (9,000 ticks)** costs ~7–25 s of one core on this server, depending on how much fighting
  there is (the command line: ~60–100 s). A recent Apple-silicon core is faster per core, so ~5–15 s.
- **On an M5 MacBook with 8 Workers**, a generation of 32 games (16 candidate networks × 2 starting positions)
  takes about 20–60 s, and memory stays ~1.5 GB.
- **The compute is the CPU's.** One battle runs on one core and the tiny networks cost microseconds per
  decision. A laptop's GPU or neural engine wouldn't speed this up; only more and faster cores do (one Worker
  per core). WebGPU pays off only with much bigger networks or batched decisions.

**How to drive it** (what worked):
- **Init:** `import("/assets/module-<hash>.js")`, then `await ns.default({ module_or_path: await
  WebAssembly.compile(bytes) })`. On a page's main thread Chrome refuses the synchronous `initSync` for a module
  over 8 MB; in a Worker it's allowed. Find the current names from `index.html` (modulepreload) and the glue
  (`game_wasm_bg-<hash>.wasm`).
- **A battle:** `Battle.resume(scenario, replay, tick)` from a CLI state (or `tick` 0 for a fresh episode).
  Resuming at or after the tick an ended battle finished throws ("the battle had ended by tick N").
  `Battle.from_replay(scenario, replay)` plays a recording back exactly.
- **The built-in AI:** nothing to do: `battle.step()` plays its seats (the CLI's digests, tick for tick).
  The `HostedSeats` loop (`read` each side's words, `send_seat_turns(seats.turn(…))`) is the site's own
  worker's way and doubles the AI on top of `step()`; the 0.84 ms/tick and fighting rows below were measured
  that way, so a real game costs somewhat less.
- **Our side:** `battle.publish("blue")` gives the same words for frame_reader / `toPlain`, then
  `buildSituation`. Orders go in with `battle.accept_order("blue", "blue-1", JSON.stringify(order), false)`.
- **A quick score:** `battle.referee_view()` (JSON) gives tick, scores, phase, result, and each seat's living
  units and credits.

## Built (#402, 2026-12-04)

The lab trains in the browser now: `knowledge/tnn.md`, "In the browser". A whole tiny-net game in headless
Chrome gives the command line's digests at every decision, ~7× faster than the CLI on this server.

## Direction (the user's, 2026-12-03)

Training should run on the user's own computer, in the browser: a lab page in our app runs one engine Worker
per core and the training loop, and the server only coordinates and stores runs and networks.
- #400 put the simulator behind `SimBackend` / `SimGame` (`src/lib/armata/sim/types.ts`), and its episode,
  networks and trainer are free of node: code. A `WasmBackend` (in a Worker) would implement `prepare` (resume a
  pooled scenario at tick 0), `open`, `step(orders, ticks)` and `look()` with the calls above.
- It also needs a loader that finds the current engine files and checks the functions it needs.
- Worth asking the Armata developers before relying on their internal module.
