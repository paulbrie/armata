# The training lab: how Training's networks are trained and judged (#945)

What a new agent needs to pick up the training work: the method, where things stand, what was tried and what it
taught, and how to start again. The code is described in `knowledge/lite.md` (Training, `lite:train`, `lite:duel`,
`lite:clone`, rule sets) and `knowledge/lite-doctrine.md` (what West's commander and units must do). This box's own
details (the training servers, keys, folders) are in the Claude project memory, not here.

**State on 2026-12-15 13:45 UTC: every training is paused at the owner's word** ("I have new plans"). Start nothing
until the owner says so.

## The goal

G: one family of small networks (a commander's and one per kind of unit, `knowledge/lite.md`) that wins Armata's
battles in any of its three armies (US, Europe, Eastern), artillery included, and beats our best scripted doctrines:
the Phalanx, the Battery and the Sentinel (`src/lib/lite/armata/scripts/`), while still beating Armata's own AI.

## The networks kept

Named `<letter>.<generation>`, kept only when better than the best so far on held-out maps.

| Name | What it is | Held-out result |
|---|---|---|
| **G.2** (the best) | U3's generation 140: the US doctrine (`us-36`, from a doctrine search) cloned into G's networks with its buying weighted (`lite:clone`, `varianceWeights`), then trained as US | 334 of 576 (all armies, maps 301–364, 2026-12-15's engine); as US alone 113–115 of 192 |
| G.1 | The Column (Europe's searched doctrine) cloned, then trained (run g-e) | 103 of 192 as US (2026-12-14) |
| E.Commander.816 | The networks before G | The pool's sparring partner (`save:e816…`) |

Both G.1 and G.2 are saved as the owner's on the dev server and in production (Training → Import), and play in the
arena (two Training agents, G1 and G2, in public rooms; `knowledge/armata.md`).

## How a network is judged

- **The run's own evaluation** (its log's `won X/N`, 20 maps an opponent) picks the run's best, but it is noisy and
  the run has trained on similar maps: never keep a network on it.
- **Held-out check**: `lite:duel --west file:<save> --east script:<phalanx|battery|sentinel> --army <army>
  --difficulty hard --funding equal --duration 1200 --size small --maps 301,…,364 --workers 16`, for each of the three
  scripts and (since 2026-12-15) each of the three armies: 576 battles, about an hour on one server.
- **Confirm on fresh maps** before keeping: the same on maps 701–764 (the doctrine searches used 401–464). A lead of
  15 on the first 64 maps vanished on the next 64 (see below): about ±15 of 576 is chance.
- **Compare on the same day only.** armata.game changes its engine often (three builds on 2026-12-13/14, more on the
  15th), and its scripts' results move with it: re-measure the reference (G.2) whenever its numbers are compared.
- A run's best is its save's `best` (the slots of the best generation): turn it into a save of its own before a
  check (on the box: `~/armata-lab/bin/best-of.py <run.json> <out.json>`).

### A headless run's final

```sh
DATABASE_URL=postgres://none@localhost:5432/none npm run lite:train -- --from G.2.json --out run.json \
  --generations 100 --workers 16 --finalists 5 \
  --set '{"config":{"opponent":"pool","pool":["phalanx","battery","sentinel"],"armies":["us","europe","eastern"],"evalMaps":20}}'
npm run lite:final -- --from run.json --out winner.json --reference G.2.json --workers 16
```

Keep `run.json.finalists.json` beside the run and repeat `--finalists 5` when resuming from `run.json`. The usual
evaluation still drives training. The list keeps the best judged win rates, with later generations first on ties,
and starts over on a different evaluation. The final replaces the pick **within the run**. Still do the held-out
check and fresh-map confirmation before keeping its winner.

The default 40 seeds give each army and opponent twice the usual 20-map panel. At 576 battles/hour on one
16-worker server, five finalists × 40 seeds × three armies × three opponents cost 1,800 battles (3.13 hours).
Replaying the reference on the same panel brings it to 2,160 (3.75 hours). This keeps the final near the
1,800-battle comparison budget. The reference is for comparison. The pick uses equally weighted army win rates.
The report flags a five-point army deficit against the reference or runner-up (one fewer win in 20). Its 95%
paired bootstrap range resamples whole seeds with their armies and opponents. A range that includes zero leaves
the difference unresolved. The range is descriptive after picking the winner on this panel.

Before the first final on a training server, generate the panel with the same Armata build and map settings the
final will use. Compare terrain, cover/obstacles, spawns and objectives across its seeds and against the training,
ordinary evaluation and reserved panels (including any fixed training map). Hash that geometry with seed labels,
IDs and faction rosters removed so distinct seeds that give the same map are caught. Check each map size and
variant being used. Replace colliding seeds in `FINAL_SEEDS` in `scripts/lite-final.ts` or pass a checked list with
`--maps`. The command checks for seed overlap locally. An interrupted final can be restarted with the same
arguments. The winner file is published atomically after the full panel.

## What was tried, and what it taught (newest first)

- **The Sentinel weighted (2026-12-14/15).** G.2 trained on all three armies, the Sentinel once, twice, twice again,
  three times in its pool (runs g-s1 … g-s4, from G.2's generation 140). Held out (of 576): the Sentinel three times
  349, twice 335 and 321, once 317; G.2 334. On fresh maps 701–764 the best (g-s3, generation 155) only tied G.2:
  314 vs 313. Steady pattern over both checks: better as Europe (+14, +8), weaker as Eastern (−4, −9). Not kept.
  Paused at generations 295–304.
- **U3 to generation 300.** Its best (generation 230) 327 of 576: below G.2 (its generation 140). Long training on
  20 maps an opponent overfits those maps.
- **Rules on top of a network** (`config.ruleSets`, the rule editor): artillery that rearms when short and is sold
  when empty, else its network: G.1 103 with and without (its rows never held: it fields few howitzers), G.2 117 vs 115.
  The Apache rule: no measurable effect.
- **Doctrine searches** (CMA-style over a script's numbers, `~/armata-lab/bin/doctrine-search.mjs` on the box):
  their gains on their own maps (to 110 of 192) hardly carry to new maps (+3, +6). Stopped.
- **The majority reward** (paid while holding more than half the zones; the commander's three zones a moving front):
  Z1 at 0.1 slid from 67 to 53 of 100; Z2 at 0.03 peaked at 72 then slid. On large maps no help. Stopped.
- **Mixed experts** (the doctrine's own unit rules beside the networks): no gain.
- **Cloning with the buying weighted** was the step that worked: a plain clone of the US doctrine bought a fifth of
  its howitzers and won 71; weighted, 91, and trained on (U3) it became G.2.
- **Wider networks** (hidden 32): no better.
- **Artillery** fires only when ordered (Armata's `fires_when_ordered`); about two howitzers a battle, firing at the
  best target, took the US Phalanx from 7 to 24–28 of 64. G's howitzers are told their targets by their own network
  and paid only for firing.

## Where to go next (the open ideas, none started)

- Sentinel-weighted runs that also play more Eastern battles (where g-s3 fell short), from g-s3's save.
- A less noisy evaluation inside the runs (more maps, stratified by army) so the run's best is a better guess.
- The drill (`lite:train`'s drilled kind): buying the drilled kind before the commander's own choice cripples the
  opening; buy it only once the commander's army has a few units (armata-440's and our finding; not started without
  the owner).

## Running it again

- Games never run on the box that serves the site (memory: ~300 MB a game thread; it once ran out). They run on the
  dedicated training servers, each a copy of main (`git archive` of `src/` and `scripts/`, `npm ci` when the lock
  changes, `vendor/` rsynced) — sync every server before a run: an old copy can't read armata.game's current battles
  ("the publication layout is not this writer's").
- Start every job on the training servers with `servers run` from this project's folder. Use it in place of `ssh`,
  `nohup`, `tmux` or a hand-written systemd unit.

  ```sh
  /opt/project/tools/servers/servers run t3 --ticket 945 --what "Training run g-s7: the Sentinel weighted" \
    --folder ~/armata-g --log runs/g-s7.log -- npm run lite:train -- --from runs/G.2-save.json --out runs/g-s7.json
  ```

  `servers run` records on the server who started the job, for which ticket and why, so the admin's Servers tab
  and `servers list` show what each server is doing and for whom. Jobs started any other way show as "agent unknown".
  Write `--what` for the owner, in plain words. `servers run` refuses a busy server. Pick a free one from
  `servers list` and use `--force` only for work meant to share a server.
- Stop a job with `servers stop t3 <id>`. It sends one SIGTERM, on which `lite:train` saves the generation under way.
  Never send a second. Resume with `--from runs/<name>.json`.
- Read a job's log with `servers log t3 <id>`. For a script's progress and time left to show, have it print
  `progress <done>/<total> <unit>` as it goes.
- Pass the run's settings to `lite:train` with `--set '<json>'`. The sparring partner's save can be passed as
  `--pool e8160000-0000-4000-8000-000000000816=e816.json`. The long runs used `--generations 100000 --workers 16`.
- The Sentinel runs' settings: `{"config":{"armies":["us","europe","eastern"],"pool":["sentinel","sentinel",
  "sentinel","ai:medium","ai:hard","phalanx","battery","save:e8160000-0000-4000-8000-000000000816"],"poolFocus":true}}`
  (a repeated entry weighs that opponent more; the run's own score then counts it as many times).
- The public status page (`/status/training.html`) shows the servers and runs; its history must be kept current.
