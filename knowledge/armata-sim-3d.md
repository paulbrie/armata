# How Armata's simulation drives its 3D view (#417)

Question: to change the game, both what the battle does and what it looks like, for training the tiny nets,
how do the simulation and the 3D view connect? Answer, from the site's own files (2026-12-06, read statically;
nothing was run on edited data yet):

**They are two separate Rust/WebAssembly modules, joined by one thing: the per-tick *publication*, the same
words the AI API streams and our decoder reads. The simulation knows nothing of the 3D view. The 3D view never
calls the simulation; it only replays what the simulation published. And the simulation's rules, unit
catalog and map are not compiled into the engine: they travel as JSON inside each battle's scenario.**

```
scenario JSON ─────────────┬──────────────────────────────────────────────┐
 { map, rules{…, catalog}, │                                              │ world (map) + fielded kinds
   skirmish, players, … }  ▼                                              ▼
                 ┌──────────────────────────┐   publication    ┌─────────────────────────────────┐
                 │ game_wasm_bg  (13 MB)    │  (u32 words per  │ renderer_browser_bg  (10.4 MB)  │
                 │ Battle: step, orders,    │──── side, each ─►│ Presentation: push_publication, │
                 │ built-in AI, publish()   │     tick)        │ clock/interpolation, effects,   │
                 │ in a Web Worker          │                  │ fog → Renderer (WebGPU) → canvas│
                 └──────────────────────────┘                  └─────────────────────────────────┘
                   live game: the same, run by Armata's battle server; the page gets the publications
                   over the battle stream instead of from a local worker
```

## The two modules

| | simulation | 3D view |
| --- | --- | --- |
| file | `assets/game_wasm_bg-<hash>.wasm`, glue `module-<hash>.js` | `assets/renderer_browser_bg-<hash>.wasm`, glue in `presentationSettings-<hash>.js` |
| exports | 132: `Battle`, `PreparedWorld`, `WorldView` (terrain/buildings/forests queries), `resolve_rules`, `resolve_catalog`, scenario-bundle authoring/checks | 217: `Presentation` (60), `Renderer` (48), `SoundFrame`, `Fielding`, `Film`, `Journal`, … |
| imports | almost none (pure compute: no DOM, clock or randomness) | 371: WebGPU (`requestDevice`, `createTexture`, `getCurrentTexture`, …), canvas |
| runs in | a Web Worker (`worker-<hash>.js`), or Armata's battle server for live games | the page's main thread |

The renderer is **WebGPU** (wgpu-style bindings), not three.js or WebGL.

## The join, step by step

1. **Simulation worker loop** (`worker-<hash>.js`, also inlined in `useBattleSession-<hash>.js`; a live game's
   `onlineBattle-<hash>.js` posts the same `publication` messages from the stream):
   `battle.step()` (or `step_alone()` when the page hosts the AI seats itself), then for each side
   `battle.publish(side)` and `new Float32Array(memory, battle.publication_ptr(side), length)`, then
   `postMessage({ type: "publication", side, tick, digest, buffer, stepMs }, [buffer])`.
   The built-in AI's seats read the same words (`seats.read(side, words)`).
2. **Page → presentation** (`presentation-<hash>.js`, a JS class around the Rust `Presentation`):
   `decode(words, stepMs)` calls `rust.push_publication(Uint32Array, stepMs / 1000)` and reads
   `observation_header()`. It works the same whether the words came from the local worker or from the live
   battle stream (whose records carry tick, digest, stepMs and the words: knowledge/armata.md, "Streams").
3. **The world, once per battle:** `loadWorld(worldJson, …)` and `stageBattle({ world, fielded })`
   (`rust.load_world`, `rust.stage_battle`) give the presentation the map (terrain, surfaces, forests,
   buildings, props, roads: the scenario's `map`) and the unit kinds in play. Buildings are added as
   templates (`add_buildings`).
4. **Each animation frame:** `renderer.render_presentation(presentation)` draws on the canvas;
   `Presentation.step` / `clock` interpolate between the 2 Hz ticks (`rules.tick_hz` = 2), so motion is smooth
   though the battle only advances twice a second.
5. **What a unit looks like:** each catalog unit names an `appearance` (e.g. `"ah_64e_guardian"`). The renderer
   loads models as content-addressed binary *bundles* (`codec-<hash>.js`: 16-byte header + JSON
   `{ content, views }` + buffers; kinds `static`, `articulated`, `skinned`, `clips`, made from `.glb` in
   Armata's pipeline) through `load_bundle`, `declare_appearance` and `commit_appearances`. Muzzle and pivot
   points come from the catalog's `mounts` (`muzzle_m`, `pivot_m`), so the sim and the view agree on where a
   gun is.
6. **Sound** follows the same path: `SoundFrame` hears the presentation (`soundframe_hear`).

**What this means:** the 3D view shows only what a side's publication carries, which is a fogged view of the
battle and not the true state. A visual change can never alter a battle's outcome, and a sim change reaches
the screen only through what gets published.

## What is editable, and where

**Simulation: data, not code.** A battle file from the `armata` CLI (`.tnn/maps/…json`: `{ battle: { scenario,
report }, replay, tick, digest }`) holds the scenario as JSON. Measured on `seed-29008-small-mixed-hard`
(2.1 MB):

| scenario key | size | holds |
| --- | --- | --- |
| `rules` | 335 KB | `tick_hz`, `commands`, `movement`, `navigation`, `formation`, `infantry_movement`, `physics`, `sensors`, `targeting`, `suppression`, `cover`, `ricochet`, `guided`, `air`, `garrison`, `bail_out`, … |
| `rules.catalog[0]` | 266 KB | `units` (156: `cost`, `body.hull.armor` front/side/rear/roof, `hp`, `mobility` speeds, `mounts` → weapons, `concealment`), `soldiers` (53), `roles` (10), `props` (68), `parts` |
| `rules.weapons` | 62 KB | 62 weapons: `range_m`, `damage`, `penetration`, `reload_s`, `aim_s`, `ammo`, `speed_mps`, `blast_radius_m`, `suppression_radius_m`, … |
| `skirmish.rules` | 1 KB | economy and victory: `credits_per_minute`, `starting_minutes`, `preparation_s`, `max_units`, `capture_s`, `victory_score`, `ai_income_bonus_percent`, … |
| `map` | 1.8 MB | terrain relief, surfaces, forests, props, buildings, roads, bridges |

Armata's own developers edit exactly these through the site's **Mechanics editor** (`/mechanics`), whose
explanations read "Reload the game page to use these rules". It reads and saves through `/__mechanics`, a
*local* API, meaning their development server. On www.armata.game it says "The local mechanics API is
unavailable", so it isn't a route for us.

**Not yet verified:** that the engine *plays* an edited scenario. The replay header pins `engine_build` and
`scenario_digest`, so `Battle.resume(scenario, replay, 0)` may refuse an edited scenario. `new Battle(scenario,
seed)` and `PreparedWorld.from_scenario(…).into_battle()` build from a scenario alone and may not. That
experiment (baseline vs. ×10 credits vs. slower red units, compared on `referee_view()`) is waiting for the
user's go-ahead: it runs Armata's engine on modified data and steps around its check.

**3D view:** model bundles and the renderer are Armata's art and code. Our own visuals belong in our app, as
`/lab/watch` already does (#411, a top-down view from the publications), rather than in a patched copy of
their renderer.

## Limits

- **Live games can't be changed by any of this.** Multiplayer battles run on Armata's battle server with its
  rules; an edited copy only changes our own offline battles (the Lab). That is the useful place for it:
  training nets under different rules. Every result still has to be checked on the real rules.
- **A net trained on edited rules learns those rules.** Edits are for experiments (e.g. a more aggressive AI
  economy to harden the nets, longer battles), not for a net meant to play the real game.
- **Undocumented and unlicensed:** the same caveat as knowledge/armata-browser-sim.md. Neither module's
  interface is documented, the hashed names change with each deploy, and the docs grant no license. Ask the
  Armata developers before building on edited rules; they may offer a supported way (their mechanics tooling).
- Read from the 2026-12-06 deploy (`module-DrocoGr4.js`, `game_wasm_bg-BnFyPG_R.wasm`,
  `renderer_browser_bg-DP1-HKvJ.wasm`, `presentation-BL_KQjDD.js`, `worker-C5Tr4e40.js`); names move.
