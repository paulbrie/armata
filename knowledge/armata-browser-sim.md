# Armata's simulation in the browser (exploration, #401)

Question: can the game's simulation be taken from the files the site downloads, and used to train tiny
networks in the browser? **Short answer: technically yes. The site ships the whole battle engine and the
built-in AI as one self-contained WebAssembly module. But it is an internal, undocumented interface, and the
documented route for training is the `armata` command line (#400).** Done by reading the files only. Running
the module was not allowed in this session (see "Not verified yet").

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

## The interface (from the glue)

`Battle`, the simulation:
- `new Battle(scenario, seed)`, `Battle.resume(scenario, replay, tick)`, `Battle.from_replay(scenario, replay)`.
- `step()` / `step_alone()` / `tick()` / `finished()` / `digest()`.
- `accept_order(side, player, orderJson, queued)` returns the ack JSON (`error`, `applied_tick`).
- `publish(side)` gives a length, and `publication_ptr(side)` the side's view words in the module's memory.
  This is the same publication the battle stream carries, so `frame_reader` (vendor/armata-client) decodes it
  and `observation.ts`'s `toPlain` reads it.
- `observation_layout()`, `referee_view()`, `replay_json()`.
- `seats_setup()`, `active_seats()`, `send_seat_turns(turns)`, `set_controllers`, `hand_over`, `reset_seat`.

`HostedSeats(setup, seed, layout)`, the built-in AI for the seats no one else plays:
- `read(side, words)` for every published frame.
- `turn(active, acks)` returns turns JSON, which goes back with `battle.send_seat_turns(turns)`.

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

## Not verified yet

Loading and stepping the module (in Node or a browser) was blocked in this session by the permission check
on running downloaded third-party code. Still unknown:
- whether `Battle.resume` accepts a state the CLI made;
- the milliseconds per tick;
- the memory per battle;
- `HostedSeats`'s exact inputs;
- how to make a scenario without the CLI.

The probe that answers them:
1. `initSync({ module })` with the `.wasm` bytes.
2. `Battle.resume(state.battle.scenario, state.replay, state.tick)` on a CLI state file; compare its `digest()`
   with the file's.
3. 600 × `step()`, timed.
4. `publish("blue")` decoded with frame_reader.
