# Lite: West's networks learn Armata's battles, in the browser (#469, #470, #733)

`/training` (signed-in users; `/lite` until #733 sends there) trains small networks to play Armata: on Armata's own
battles, played by its engine in the page's Web Workers on maps the server makes, East its built-in AI. (#945: Armata's
engine is the one simulator; Lite Sim, a distilled copy of it, is gone and `/training/lite` sends to `/training`.)
West's commander network buys the army
and sends each kind of unit to a zone, to attack or to survive; each kind's own network gives its units their orders.
Everything runs in the page: the battles (one per core), the training, the battle on screen. Nothing goes to the
server but the maps it's asked for, the bridge's commands and events, and the saves a person keeps there. The
networks stay in the browser's storage (`armata_lite`; Lite Sim's old `armata_lite_sim` is left unread; every 30 s
while training and on pause), in a file (Export /
Import, `LiteSaveSchema`), and on the server under a name when asked (#474, "Saved on the server").

Until #733, lite had a simulator of its own (a 2 km field with hills, its own sight, fire and economy, a GPU twin):
it's described below ("Lite's own simulator"); nothing plays it now.

## Lite Sim: gone (#945)

From #733 to #945 a distilled copy of Armata's battle, Lite Sim (`src/lib/lite/litesim/`, `/training/lite`), played a
battle in well under a second, to try a training before Armata; the home page's battle played on it too. Its East
scored too little once West held two zones (its AI didn't fight back as Armata's does), so its lessons needed Armata
anyway: the owner chose one simulator, Armata's engine. A save's `config.sim` is left out as it's read.

## On Armata's engine (#733, `src/lib/lite/armata/`, pure)

West's doctrine, the master list of what its commander and units must do and how training applies each rule: `knowledge/lite-doctrine.md`.

- **The engine** is the one the Lab trains on (knowledge/armata-browser-sim.md): Armata's WebAssembly, loaded live
  from www.armata.game, a battle resumed from a map's tick-0 state and stepped tick by tick, its built-in AI playing
  East inside `step()`. Each side's view comes out of Armata's decoder (bundled from vendor/). The maps are the
  Lab's (`GET /api/lab/maps/:seed?difficulty=` or `?duel=1`): made once per seed by the server's command line.
- **The workers**: `battle-worker.ts`, bundled by `npm run lab:build` into `public/lab/lite-worker.js` (beside the
  Lab's: it shares its decoder's wasm; a stub without the fetched decoder). The page starts one per core for the
  training (`init`, then a port to the lead) and one for the battle on screen (`watch` / `unwatch`). The lead
  (`lead.ts`) loads each map once (`lead.worker.ts` fetches it with the person's session) and sends it to a worker
  with the first battle it plays there; a worker keeps 12 (`MAPS_PER_WORKER`, `drop` past that).
- **The units**: eight kinds (`kinds.ts`, `ARMATA_KINDS`): lite's five as Armata's machines (#668's, by faction),
  rifle_squad (bought aboard an M2A4 Bradley: Armata sells no squad on foot), M1A2 SEP v3 Trophy, M2A4 Bradley,
  AH-64E, M109A7, air defence (M-SHORAD Stryker), supply (M977 HEMTT: set up, it repairs vehicles, replaces
  soldiers and gives first aid within 50 m) and aircraft (F-16C: ~10 s after it's bought, it circles where it's sent
  with 180 s of fuel, then withdraws and leaves; save version 6) for West; East's when a network plays East.
- **What's near each zone**: besides each zone's owner, capture, ours and East's near, the commander sees our fighting
  units near it (tanks, squads, IFVs) apart from our support (air defence, supply, artillery): the last six inputs,
  so a zone held by support alone shows, and networks kept from before read them as 0 (`upgradeParams`).
- **East's army as seen** (2026-12-10): the commander sees, by class (infantry, armour, IFVs, helicopters, jets,
  artillery, air defence), East's units identified in the last `SEEN_FORGET_S` (180 s) less ours of that class (/ 5;
  the last seven inputs). Only what our units saw (the fog's `situation.enemies`), remembered once out of sight, and
  forgotten after 180 s unseen, destroyed or not (through the fog the two look alike, and an agent's game has no
  East view). The commander's "theirs" inputs before were what's identified at that moment: against the Sentinel's 12
  tanks, met two or three at a time, it saw two or three. Remembered at each look in training (`observe`) and at each
  decision (`commanderFeatures`: an agent's game has no `observe`).
- **Where East's armour is** (2026-12-10): for each zone, East's tanks identified within `ARMOUR_NEAR_M` (500 m: tanks
  fight from 700 m) of its centre in the last `ARMOUR_SEEN_S` (60 s), at the place each was last seen (/ 5; the last
  three inputs). Against the Sentinel our tanks sat on a quiet zone of ours while its T-90s destroyed our Bradleys at
  the middle (map 101, generation 340: not one T-90 destroyed); the zone inputs before counted East near a zone
  whatever its class.
- **Counters, resupply, resale** (#733): the commander sees the enemy by threat (aircraft apart from helicopters)
  and its worth; its "counter" output buys the answer to the most valuable threat identified (`COUNTERS`: air
  defence against anything that flies, tanks against armour and air defence, Bradleys against infantry, helicopters
  against artillery), and a counter is paid more for hurting what it was bought against ("Counter"). A supply truck's
  "engage" drives it to the nearest friend that's hurt or short of ammunition, its "hold" sets it up, and it's paid for
  the strength and ammunition given back within its reach ("Resupply"); a hurt unit's "repair" output sends it to the
  nearest truck. The commander's "resell" output refunds (Armata's `refund`: it drives home for part of its price)
  its least useful unit, a loiterer in a quiet zone or air defence with nothing flying identified, at most one every
  30 s. The Orders card logs counters, purchases and resales. In
  Armata a side buys its whole army (1,000 credits, 200 a minute, 30 units at most, a minute of preparation), so
  every unit is a purchase and plays its kind's network. Any other unit of Armata's (East's AI buys from its whole
  catalogue) counts as the nearest kind (`kindOfInfo`: category and roles) for what the networks see.
- **A side's frame** (`frame.ts`): directions in km as the side faces the enemy (`ahead` from its entry towards
  the enemy's, `across` to its right), so a network plays either side alike. A unit's strength is its hull's hp of
  the catalogue's, a squad's soldiers together of a full squad's.
- **The seat** (`seat.ts`, `LiteSeat`): one side played by its networks. Every second of battle (`match.ts`) it
  looks at the battle (both sides' views: the other side's for what its fire did) and:
  - adds up each kind's rewards since the last look: damage (each enemy's loss of strength, shared by the units
    whose weapons aimed at it then or a second before; ×2 when that enemy's weapons aimed at one of ours), kills and
    deaths (the match report, which names the killer), metres nearer to its spot in its zone, a howitzer standing
    idle with an enemy identified in range; per second: cover (a house it occupies or a tree line, `cover.ts`, only
    with an enemy within 800 m or its reach), support (within 300 m of a friend in contact: an enemy identified within
    its reach), loitering (negative: a ground unit in a quiet zone of ours, no enemy or contact within 600 m, beyond
    its garrison of the two nearest its centre). The commander's: enemies destroyed, own lost, each zone taken and
    each lost, and seconds × zones held only while threatened (an enemy within 600 m, or being taken: a quiet zone is
    no merit). The stance weighs the units' as before (×(1 ± s/2)).
  - the commander decides every 5 s (`commander-net.ts`): it sees the time, credits, income, its army of the cap,
    the three zones (Armata's objectives nearest its entry, left to right: held, being taken, ours and enemies near,
    where), its units and the enemy's identified by kind, contacts, destroyed and lost, the score. It says each
    kind's zone and stance, a buying score per kind and "spend": above 0 it buys the kind it scores highest that it
    can afford (`confirm_purchase`, to that kind's zone), at most one a decision. "Ready" goes as online, after its
    first purchase.
  - each unit's network decides every look (`unit-net.ts`): it sees its strength, aboard, the time, its goal (its
    own spot in its kind's zone, `spotOf`), its stance, the nearest enemy its side has identified (where, flying),
    enemies and contacts near, friends close, the nearest carrier with room (a squad), a target in range, hit
    lately, suppressed, moving, carrying, smoke. The largest of go, engage, hold and back is what it does: go
    (`move`, or `attack_move` on a stance above 0.3), engage (`attack` the nearest identified enemy, else
    attack-move), hold (`stop`; a howitzer `set_deployment`), back (200 m towards its entry, a vehicle in reverse).
    Smoke above 0.5 pops smoke (every 15 s at most); ride above 0.5 boards a carrier near it, a carrier below −0.5
    lets its squad off. Its kind's stance below −0.3 holds its fire until fired on (`set_engagement`).
  - Only what changes is sent (the same order isn't sent again, unless the unit stands idle short of where it was
    sent, every 10 s), the most urgent first, within Armata's orders a second (`ordersPerS`); the rest waits.
- **Collapse guard** (#733): a fresh run against medium East learned to buy nothing (no units, no losses: a reward
  of 0 beat a lost battle; every battle then scored the same and training stopped moving). So credits of 600 or more
  are spent whatever "spend" says (`SPEND_ANYWAY`), and the commander is paid on Armata's score margin.
- **Helicopters** take no zone (Armata counts only ground units): a helicopter's spot is an overwatch point 400 m
  back from its kind's zone towards its side's entry; its "engage" takes it to the enemy.
- **Ledgers** (`ledger.ts`): each side's credits received (income, bounties, refunds), reimbursed, spent, and fills (a
  unit's health or ammunition starting to rise), from both sides' views; the battle shown lists them above its kills,
  at the frame shown. A refund pays when its unit leaves the field, and Armata's match report (which names refunds) comes
  only at the end (#769), so during the battle "reimbursed" is a look where a unit of the side that was leaving
  (`withdrawing` in its view, or resold by its seat) is gone: the credits' rise, less the
  interval's income, plus what it bought meanwhile, at most the price of what left. The report's amounts replace it.
- **East's income** (`config.funding`, `funding.ts`): Armata gives its built-in AI more income (`ai_income_bonus_percent`:
  medium +30 %, hard +60 %). "equal" takes the bonus out of the battle's rules in the worker (the rules travel in the
  scenario; this one changes nothing at tick 0, so the engine resumes it; checked with the command line: hard's East
  at 320 credits a minute, 200 with it out). East also earns a bounty for each West unit it destroys.
- **Winning**: a map is won as Armata judges it, its result when the match ended, else the higher score at the cut
  (`outcome`; lite's own simulator kept its rule).
- **The match** (`match.ts`): blue's seat against Armata's AI, or against red's seat (a duel's map: self-play, or
  networks chosen for East). Cut after the preparation and `duration` seconds of fighting (60–2700, `LITE_DURATION_MAX`:
  Armata's own battle has no clock, it ends when a side's score reaches 1000; holding a majority all along takes its
  `majority_s`, 1800 s, a lead that changes hands longer, ~40 min when even, so #770's 1800 still cut some; the networks read
  the time as `fightingS / duration`, so a new length rescales that input). Its result is lite's
  (`ArmataBattleResult`: score, zones held, units on the field and fielded, each slot's reward, what it bought,
  `decided`: Armata ended it, or false: cut). The battle on screen says when it was cut (`watch.cut`: the battle and
  Orders cards), so its orders stopping there doesn't read as a fault.
- **The networks** (`trainer.ts`' `ARMATA_LAYOUT`): one per kind, then the commander's. Fresh, a unit's "go" leans on
  (0.55) and the commander's "spend" a little (0.3). The evolution is lite's as it was: antithetic pairs, each
  network along its own noise by the ranks of its own rewards (Adam), a slot whose kind wasn't bought isn't moved.
  A pair plays one of maps 1 to `config.maps` (or the one map); the evaluation is on maps from 101 on against East as
  in training (Armata's AI at `config.difficulty`, the Sentinel, a pool's), whoever East plays on the battle card.
- **The Sentinel** (#772, `script.ts`): East (or West) played by fixed rules of ours, no networks, no dice: the same
  battle every time. It is a `SeatScript` (`SeatOptions.script`): from the inputs a network would see, the outputs it
  would say, so the seat turns them into orders, purchases and Commander notes (explained by occlusion as a
  network's: `DecisionInput.run`) as for any network. Its doctrine: armour first (tanks, then squads in their IFVs,
  IFVs; air defence or tanks to counter what flies or armour once identified), saving for what it wants next and
  never reselling; one spearhead (tanks, air defence, supply, artillery, helicopters) on the zone that needs it most
  (one of its own being taken, else the nearest not its own, kept until taken), the infantry and IFVs on the next;
  units engage what's in reach, else fight their way to their zone; hurt vehicles go to a supply truck, artillery
  sets up within 900 m of its zone, squads ride. It plays a duel's map (`BattleJob.rivalScript`): "East plays" →
  "The Sentinel" (the battle shown), or Opponent → "Sentinel" (training, evaluated against it).
  - On this machine: `npm run lite:duel -- --west save:<name|id> --east script [--maps 101,102,103] [--workers 3]`
    plays a save kept on the server (or `file:<export.json>`) against it, or either against Armata's AI (`--east ai
    --difficulty hard`), in Node worker threads on Armata's engine (as `tnn-node-sim.ts`; ~300–700 MB a thread: run it
    in a memory-capped scope, a few threads). It prints `progress <done>/<total> battles` to stderr as battles finish,
    from zero at the start to the full count at the end. The results go to stdout in map order.
- **Doctrines** (#931, `script.ts`): a script's rules are a `Doctrine`, numbers only: the army it buys towards (`mix`,
  buying scores), each kind's `stance`, the kinds with the `spearhead` (the others to the next zone) or all on one zone
  (`oneZone`), air defence (`early`, one per `perAir` of what flies identified, `max`), how near a tank or IFV engages
  (`engageKm`), when a hurt unit goes to a supply truck (`repairBelow`), where artillery and air defence stop. A way of
  fighting is a doctrine, not code; each is deterministic. `SCRIPTS` names them (`script-names.ts`: `LITE_SCRIPTS`, a
  pool's entries, a job's `rivalScript`, "East plays" → `script:<name>`, the bridge's `lite sides --east script:<name>`).
  - **The Sentinel** (#772): as above.
  - **The Phalanx** (#931): the Sentinel's rules, infantry first (`mix` infantry 1, tank 0.6: squads in their BMP-3s,
    tanks behind), the whole army on one zone at a time (`oneZone`), its tanks and IFVs engaging within a kilometre
    (`engageKm` 1). Made to beat E.Commander.816 (Training's latest, 2026-12-11, which beat the Sentinel on 12 of maps
    101–121 and 12 of 122–141): the Phalanx wins 17 of 20 on each. E spreads its army over the zones (split zones); one
    massed group takes them one by one and its squads hold them. It still loses when E's first Apaches catch its early
    BMP-3s and E takes the three zones first (map 120: holding all three ends Armata's battle). What was tried against
    E (maps 101–121, the scripted East's wins of 20): the Sentinel 8; air defence bought early 9; repairs at supply
    trucks 4; engaging further or every kind attacking 9; infantry first 12, with fewer tanks 14 (tanks 0.4: 13, 0.2:
    11); on one zone 16 whatever the tanks (0.4–0.8), and with it early air defence 14, squads attacking 16, engaging
    within 1 km 17 (1.2 km: 17). Tanks holding at their zone: 3 of 10.
  - **The Battery** (#945): the Phalanx with artillery (`mix` artillery 0.65: about two howitzers a battle), firing at
    what's on the ground in their reach, weighed by its `aim` (a doctrine's: near 0.2, group 1, soft 1, still 0.6, said
    as the howitzers' "aim" outputs, as a network says them: `artillery.ts`). On held-out maps 301–364 (64 each, against
    the Phalanx without artillery, which as US wins 7): as US it wins 22, and as East holds the US Phalanx to 10.
    Measured first with a hand-tuned rule on the four training servers (2026-12-12): as US, maps 201–264, 14 wins
    without artillery, 15 with ~0.4 howitzers a battle, 26 with ~1.3 (0.6), 29 with ~3 (0.8), 16 with ~3.6 (1.0: they
    take the squads' and tanks' place); held out: 24 (0.6), 28 (0.7), 15 (0.8). At the nearest enemy instead of the
    best target: 21 (0.6). Never fired (the seat before #945): no kill in 128 battles. Each howitzer kills ~2.3 units,
    nine in ten squads and IFVs, and is out of its 24 rounds about halfway through a 1200 s battle; sold back then to
    buy another: no better (25 against 29). E.Commander.816 given two howitzers bought first (#930's drill): 0 of 64
    against the Phalanx (6 without), its artillery network never saying "engage" and hiding them in tree lines.
  - **The Column** (#945): the Battery as a search over its numbers found it best (on the training servers: a
    (1+4) evolution strategy over 33 numbers, 64 battles a candidate: West in Europe on maps 401–432 against the Phalanx
    and the Battery, 45 of 64 where the Battery wins 31). Its tanks go with the infantry instead of leading, more of
    them (0.9) and a little more artillery (0.74), its tanks and IFVs engaging within half a kilometre (`engageKm`
    0.51), units repairing at two thirds of their strength (0.68). Held out (maps 301–364, 64 each, against the Phalanx
    and the Battery): as US 35 and 30, as Europe 51 and 43, as Eastern 59 and 53 (the Battery against the Phalanx: 22,
    31, 42; against itself as Europe: 16). The searched numbers win in all three armies, not only the one searched.
  - **Deterministic experts and mixed sides** (#945): a kind's units may play by a rule written by hand instead of their
    network (`armata/experts.ts`; a setting's `experts`, saved with the networks, honoured in training, evaluation and
    live play; `lite:duel --west-experts apache`). The Apache's: helicopters stay close to the front line (an enemy on
    the ground in reach: they hold and fire; within 2.5 km: they close; else their zone; never what flies) and pull
    back 20 s when an enemy missile that can hit them (`BattleContext.airMissiles`: the rounds that steer and reach low
    air) flies within 600 m, from Armata's view's projectiles (`SeatLook.raw`); below 35 % they go to be repaired.
    Mixed sides: a save's commander and some kinds by its networks, the other kinds by a doctrine's own unit rules
    (`SeatOptions.scriptedUnits`; `lite:duel --west-units script:<name> --west-units-kinds …`): a doctrine's unit rule
    reads only the unit's inputs, so it follows a network commander's zones and stances.
  - **Cloning, weighted** (#945): `lite:clone` fits the commander's buying scores by how little they vary
    (`varianceWeights`: G.1, fitted plainly, bought a fifth of the Column's howitzers) and prints how often each network
    picks what the script picked (`choiceAgreement`): the Column's commander 85.1 % → 92.6 %, the US doctrine's 92.6 % →
    96.6 %; the units' intents 96–99 % either way.
  - **Most zones, on every size** (#945, the owner's ask): the commander's three zones are a moving front on a map
    of more (`frontZones`: the three nearest its entry not ours; a zone of ours behind it keeps its garrison), a
    reward pays while it holds more than half (`majority`, Armata's way to win), and it sees the shares held (`zones
    ours`, `zones theirs`, its last inputs). Map size "mixed" plays each map at its own size (`sizeOf`, by a hash of
    the seed, apart from the army); `lite:duel --size small|medium|large|mixed`.
  - **Unit rules built by hand** (#945, the owner's ask): Training's settings card, "Unit rules: built by hand"
    (`components/lite/rules-editor.tsx`): rule sets saved with the networks (`config.ruleSets`, `armata/rules.ts`),
    each for some kinds, its rows read top to bottom (IF conditions on what a unit reads, in a person's units: life %,
    km, counts, yes/no, and "missile coming"; THEN go/engage/hold/fall back or send back & recycle, Armata's refund
    (`UnitExpert.recycle`: the seat refunds it as the commander's resell does), with smoke, cover, repair, ride; for N s; a
    label for the watchers), an "otherwise", and a tester (set what the unit sees, see which row plays). Presets:
    Blank, Apache (plays as `ApacheExpert`), Artillery: rearm or recycle. #945: "Otherwise: its network" puts rules on top of a
    trained network (no row holding, the unit's network plays it: `UnitExpert.decide` answers false). A `RuleExpert` plays a set wherever a save plays (training, evaluation,
    the home battle, live agents, `lite:duel`), before the named experts; another set is another evaluation.
  - **armata.game's decoder, live** (#945): it changed twice on 2026-12-13, and a decoder older than the engine refuses
    its battles ("the publication layout is not this writer's"). The Node runs fetch it beside the engine
    (`engineFiles().client`, vendor's copy when it can't be had), and the agent worker loads armata.game's at start and
    looks for a newer one every 10 minutes (`liveDecoder`), so a change of theirs needs no deploy.
    A battle whose stream refuses to open with the decoder (a build of theirs newer than the last look) looks again at
    once (at most every 30 s, waiting 20 s at most), and goes on with the newer one from the next keyframe (`runner.ts`, `refreshDecoder`: the arena's HNYMM4,
    2026-12-15, started 51 s after their deploy and stood 50 minutes with the previous one).
    The pages' battle workers too (the owner: production auto-updating): the server keeps armata.game's current decoder
    (`liveDecoderFilesService`: asked at most every 5 minutes by its ETags, its TypeScript views turned to JavaScript by
    Node's own type stripping, each version at `/api/public/decoder/<digest>/<file>`, the last 3 kept), and a worker loads
    it from there (`lab/decoder-loader.ts`: `GET /api/public/decoder`, then the files), the bundled one its fallback.
  - **armata.game's simulation, kept current** (#945): its engine (loaded live by the page and the Node runs) refuses
    a map made by another build's command line. Before making a map the server asks armata.game whether its build is
    still current, at most every 5 minutes (`keepSimulationCurrent`: a HEAD, the ETag is the file's MD5, the new build
    downloaded and renamed into place, `sim/updater.ts`); a tab loaded before the change reloads to take the new engine.
    `lite:train` takes the current build at its start and keeps it (`pinSimulation`: its engine is loaded once);
    `lite:duel` takes it at its start. The browser's decoder follows armata.game's too (below).
  - Measured with `lite:duel`: `--east script:<name>` (or `script`: the Sentinel), `--east-doctrine '<json>'` (a
    doctrine's numbers changed: `{"mix":{"infantry":1},"oneZone":true}`, `doctrineWith`), `--losses` (each side's units
    gone by kind, and the kind that last aimed at each: the frames, so a battle cut counts too) and `--trace [s]` (every
    s of fighting: the zones' holders, the score, each side's units by kind). Against a save as Training judged it:
    its settings' length is the duel's, and `--funding equal` as its `funding` says.
- **A pool of opponents** (Opponent → "Pool", `config.pool`): so the networks learn to answer more than one way of
  fighting, not the one opponent they train against (D.Commander, trained on Armata's AI, bought air defence first
  whoever it met, and lost to the Sentinel, which never flies). Its entries: `ai:easy|medium|hard` (Armata's AI at
  that level, on that level's map: `BattleJob.difficulty`), `sentinel`, `save:<id>` (networks kept on the server,
  frozen: the page loads them, `loadPool`, and hands them to the lead, `{ type: "pool" }`; one not loaded yet doesn't
  play), 16 at most. Each pair of a generation plays one, in turn (`planGeneration`: pair + generation, both its
  variations the same), and a variation's reward is ranked only among those against the same opponent
  (`opponentRanks`: a hard one would rank low whatever the networks did, and drown the others). The evaluation "as in
  training" plays the pool's fixed opponents (Armata's AI, the Sentinel; its saves only when it holds nothing else:
  `evaluationPool`, saves are beaten soon and stop measuring anything) on the evaluation maps, and keeps the wins
  against each (`GenerationStats.against`: the Training card shows them); the battle shown takes them in turn.
  **Focus** (`poolFocus`, "More battles against the opponents it loses to"): the pairs go by weight rather than in turn,
  each opponent's `poolWeight` = 0.05 + the share of its training battles lost lately (`Population.poolRecord`, each
  generation's added and the earlier ones decayed by `POOL_MEMORY` 0.95: ~20 generations; none yet: half), shared by
  stochastic universal sampling (`pairOpponents`: one draw, each opponent's pairs side by side, so its group ranks more
  than one pair). A save always beaten gets a pair now and then; the training battles against each show as
  `GenerationStats.trained`. Not kept in a save: a tab starts it over (a few generations).
- **Networks that learn** (2026-12-11, `config.train`, the settings' "Networks that learn": a kind's name, as
  `SlotLayout.slotNames` gives them, or `commander`; none: all): the networks not listed play as they are, unperturbed
  (`planGeneration`: zero noise for them, `GenerationPlan.learns`), and `applyGeneration` leaves them and their Adam
  moments alone, so the ones listed read the battles' results through their own nudges alone (with all nine nudged at
  once, each one's ranks carry the eight others' noise). Why: West's commander rarely buys helicopters and artillery,
  and never jets (6 battles of 2026-12-10: 2, 1 and 0 of 105 bought), so those networks barely learnt; and a kind
  trained alone in the real battles carries over, as a drill on a scenario of its own might not. A kind the commander
  doesn't buy still has nothing to learn from, listed or not.
- **The evaluation's cadence and the best networks** (Fable's review, 2026-12-10: one evaluation of 30 maps was ±2.4
  maps of noise, the whole gain over fresh networks ~3): "Judged every" (`evalEvery`) generations, a run's first and
  last too; the generations between carry the last one's numbers with `judged` (its generation). "Judged on"
  (`evalMaps`) the first n of `EVAL_SEEDS` (101 on, 104 left out: the same map as 103). The lead keeps the best
  evaluation so far with its networks and Adam moments (`judgeElite`, `GenerationStats.best`); one of another kind
  (maps, opponents, East's settings: `evaluationKey`) starts it over, as new networks or a new "against" do. With
  "Go back to the best networks on a drop" (`keepBest`), an evaluation `REVERT_DROP` (15 %) of its maps below the
  best goes back to them (`reverted`, the networks sent to the page at once). A best is a lucky evaluation as often as
  a good network: the margin keeps noise from reverting every time.
- **The best networks kept** (2026-12-11: the M5's 36 of 40 at generation 815 lived in the lead alone and went with
  a reload; the save kept generation 817's, two updates on, which won 29): the lead says each new best (`best`, its
  weights; `savedBestOf`) and the page keeps it in the save at once (`LiteSave.best`: this browser's copy, Export, the
  server's saves), with the evaluation's `key`. Picked up (reload, Import, Load), the lead starts with it
  (`eliteFromSaved`, fresh Adam moments): a later evaluation must beat it, and `keepBest` goes back to it. "Back to
  them" by "Best so far" (`backToLiteBest`, the bridge's `lite best`) puts its weights in place of the networks, the
  generations and chart going on. A reset or a new hidden size drops it; the page sends "against" before `init`, or
  the lead would start the best over.
- **Drill** (#930, `config.drill`, "Drill: West always fields at least"): the least of a kind West's commander keeps
  (on the field and on the way; those lost bought again), bought before its own choice and saved for while it can't
  pay (`SeatOptions.drill`, West's seat only: a pool's saves play as they are). It applies to the evaluation too (part
  of its key: a drill changed starts the best over), or a frozen commander's evaluation would never field the kind. Why:
  with the commander frozen, a kind it never buys has no battles to learn from (E.Commander.816 bought no artillery in
  46 battles, 2026-12-12); letting the commander learn so its noise buys some made it worse twice in 15 generations.
- **Armies** (#945, `config.armies`): the armies West plays (US, Europe, Eastern: its faction, each with a machine of
  every kind, `VARIANTS`), a map's by its seed (`armyOf`: training's and the evaluation's maps spread over them); East
  keeps its own (Eastern: Armata's AI, our scripts, a pool's saves). The map is made for it (`getLabMap`'s `army`, the
  maps route's `?army=`, the engine's `factions` setting; US, Armata's own, is left out of the map's key and query, so
  the caches' maps stay theirs). The networks are told which army they play: three inputs at the end of the commander's
  and each unit's (`army: us|europe|eastern`; kept networks read them as 0). A new army list is another evaluation.
  Measured (scripted, held-out maps 301–364, against the Phalanx as Eastern): the Phalanx won 7 of 64 as US and 12 as
  Europe; the Battery 22 as US and 31 as Europe. `lite:duel --army europe` plays West in that army.
- **Headless runs** (#930, `npm run lite:train`, `scripts/lite-train.ts`): the tab's lead as it is, with Armata's
  engine in Node worker threads in place of the page's battle workers, on the maps the server makes for the tab
  (`getLabMap`); a pool's saves from files (`--pool <uuid>=<save.json>`). The save goes to `--out` after every
  generation and at once on a new best, in the file Import reads. On the shared box: at most 3 threads in a capped
  scope (`systemd-run --user --scope -p MemoryMax=5G -p MemorySwapMax=0`), ~8–12 min a generation of 36 battles and 10
  evaluation ones. armata.game's live engine must match the box's simulation (`npm run armata:fetch -- --sim`).
- **Headless final**: `npm run lite:train -- --from start.json --out run.json --finalists 5` keeps up to five
  judged generations in `run.json.finalists.json`. Keep that file beside the run and repeat the flag on resume.
  `npm run lite:final -- --from run.json --out winner.json --reference G.2.json --workers 16` uses the duel
  runner for all three armies on every seed. The default opponents are the Phalanx, Battery and Sentinel
  (`--east` takes a comma-separated list of `lite:duel` sides). Omit `--reference` to compare with the runner-up.
  The winner is a regular save for Import, `lite:train --from` or `lite:duel --west file:winner.json`.
  See `knowledge/training-lab.md` for panel cost, map checks and the held-out check before keeping a winner.
- **Training battles counted** (2026-12-10, the home page's hero): each training tab adds its generations' battles
  (the population, plus the evaluation's maps when that generation was judged) and reports them every
  `REPORT_BATTLES_EVERY_MS` (a minute), when it pauses or closes, and as the page goes (`pagehide`: a closed or
  reloaded tab runs no cleanup; the request kept alive) (`POST /api/lite/battles`, at most
  `TRAINING_BATTLES_REPORT_MAX`, 100,000, at once: Lite Sim's battles take well under a second; a failed report kept
  for the next). The server keeps a row per person per day
  (`training_battles`); the count before it began is a row with no person, estimated once by the migration
  `0021_training_battles_seed.sql` from the charts kept in the saves (a line per generation, the same line in several
  saves of a training counted once). Anyone reads the total (`GET /api/public/training-battles`); the hero reads it
  again every minute.
- **Speed**: Armata's engine is CPU only. A 5-minute battle takes a core about 5–15 s, so a generation of 24 battles
  and 3 evaluation ones is ~15–20 s on 15 cores of an M5.
- **Saves**: version 4. A save of lite's own simulator (3) loads with its settings and rewards, its networks fresh.
- Tested without the engine (`fake-armata.test-helper.ts`: a few rules, the views' shapes the decoder gives).

## Lite's own simulator (the home page's battle, until it plays Armata)

### The battle (`src/lib/lite/`, pure: no DOM, no Node)
- **The hero's scoreboard** (#868, `components/home/scoreboard.tsx`, `GET /api/public/scoreboard`,
  `scoreboardService`): measured numbers only, small against large. The small side is the battlegroup shown on
  /networks with the best last evaluation against Armata's AI (`against["ai:<level>"]`: its highest level first, then
  the share won, a tie to fewer weights); its decision (one pass of each of its networks at its hidden size: a pass
  costs the same whatever the weights) is timed in the visitor's browser when the page is idle. Claude's side: its
  finished battles where every enemy seat is `active_ai` (the briefing's controller; the AI's level isn't recorded),
  decided by Claude alone, as totals; its decisions' median `duration_ms` (orders sent included, so the board sets no
  ratio between the two times). Claude's size: "not published".

- `map.ts`: a 2 km field, made from a seed (#470):
  - The ground is a height map: 25 m squares (81 × 81 points), bilinear between them. Rolling country (two octaves
    of value noise) and 6 to 9 hills between the start lines, 0 to about 100–140 m. `heightAt`, `slope`.
  - 10 village blocks, 40–120 m, 30 m streets between them, none on a zone, none in the start areas. Each stands on
    its lowest corner's ground (`base`) and rises 8–22 m over its highest.
  - 3 zones (60 m, one per third of the width, in the middle band). Blue starts in the south, red in the north.
  - `sightBlocked(x0, z0, y0, x1, z1, y1)` (heights above sea level): a line passes over a roof lower than it,
    not into a hillside (the ground sampled every 20 m).
- `units.ts`: two armies (`ARMY`), the same five kinds each (so the roster, the commander's orders and the
  networks keep their shape), each army its own machines. Each machine has a speed, hp, armour (front, side, rear,
  top, against a weapon's penetration, × `heat` against a shaped charge: 1, Armata has none), up to 3 weapons with
  their own reload and ammunition, a sight (against a tank-sized target; smaller ones, `signature`, nearer), its
  sights' and roof's heights, seats, and whether its gun is stabilised. Since #668 the figures are Armata's own
  (see "Sources"):

  | kind | West (blue) | East (red) |
  |---|---|---|
  | infantry squad (8 × 67 hp, 600 m sight) | US rifle squad: rifles (300 m), Javelin (900 m, top attack, 200 pen, 3), Stinger (800 m) | motor rifle squad: rifles, RPG-7 (350 m, 90 pen), Igla-S (800 m) |
  | tank (350 m sight) | M1A2 SEP v3 Trophy, 200 hp: 120 mm AP (750 m, 325 pen) and HE, HMG; front 400, side 100 | T-90M, 160 hp: 125 mm AP (700 m, 300 pen) and HE, HMG; front 350, side 115 |
  | IFV, 90 hp (carries a squad, 500 m sight) | M2A4 Bradley: autocannon (650 m), TOW 2A (900 m, 300 pen, 3) | BMP-3: 100 mm HE (650 m), Bastion (850 m, 320 pen, 3), autocannon |
  | attack helicopter, 150 hp (650 m sight) | AH-64E: air ATGM (650 m, 300 pen, 8), chin autocannon (400 m), rocket pod (450 m) | Ka-52M: air ATGM, chin autocannon |
  | howitzer, 150 hp (350 m sight) | M109A7: a round every 5 s, 150–1,300 m, 36 m blast, 12 pen | 2S19M2: the same (Armata's one howitzer) |

  Riders are what `rides` (infantry, as the armies come); any machine with `seats` carries them, and one that carries
  never rides. A unit keeps its machine (`unit.stats`, from `WorldOptions.army ?? ARMY`): nothing in the simulator or
  the networks reads `ARMY` directly.
- The person's machines (#473, the Units card): `config.units` keeps, per army and kind, only what differs from
  `ARMY` (`AbilityOverrides`: seats, rides, captures, air, speed, hp, sight, and which of its weapons it keeps;
  armour and each weapon's figures stay the machine's). `createMatch` fields `armyWith(config.units)`, so the
  training's battles and the battle watched play the same machines (and a GPU twin reading the world's army would
  too). A change keeps the networks (their shape doesn't move) and applies from the next generation; it is saved
  with the settings (saves from before: none).
- `sim.ts`: fixed steps of 0.5 s (battles of 5 min). Each step: move (sliding along walls, slower uphill: half
  speed up a 1-in-3), board or leave, see, land what was in the air, fire, turn the zones (20 s alone in one), then add
  the rewards.
- Fire (#470):
  - Each weapon that's ready fires at the target it would hurt most (`bestTarget`: chance to hit × what a hit does).
    Missiles are kept for vehicles and helicopters. A direct weapon needs its own line of sight; a howitzer fires
    at what its side sees, standing still.
  - A hit's chance: the weapon's accuracy, halved every `halfRange` (guided: barely falls off). It's less when the
    shooter moved (stabilised ×0.8, not ×0.3), the target moved (×0.8), only its turret shows (hull down ×0.5), the
    target is infantry (×0.7), in the air for a gun (×0.5), or a squad in cover (×0.5).
  - Penetration against the armour of the face struck: front, side or rear by the angle to the target's heading,
    the roof for a top attack or a shell. A HEAT warhead meets the armour × its `heat`. Through: all of the damage
    ±25 %; not through: a twentieth (tracks, optics), a bullet nothing.
  - Anything that takes longer than a step to get there flies (`world.flights`): a dart 600 m in 1.5 s, a Javelin
    800 m in 16 s (Armata's 400 and 50 m/s). A wire- or beam-guided missile (`saclos`) hits only if its shooter is alive and still sees the
    target when it arrives. Fire and forget: if the target is still there.
  - A howitzer's shell is aimed where the target is when it fires, scattered 10 m + 1.2 % of the range, and lands
    10 s + 1 s per 150 m later (`shellFlight`), on whoever is there then. Its blast hurts everyone on the ground
    within its radius (less the farther), friends too; armour by its roof (splinters go through a thin one).
  - A unit that fired is easy to make out for 10 s.
- Sight (`updateSight`, `world.view` by spotter and target):
  - A line of sight from the spotter's sights to the target's roof; if the ground hides the target's middle but
    not its roof, it's hull down (1), else seen whole (2). Helicopters fly 30 m over the ground, so hills hide them.
  - Under fog of war a unit sees an enemy within its sight × the target's signature (a squad 0.3, ×0.5 in cover;
    a helicopter 1.3); a turret alone (hull down) only within 60 % of that. Its side sees what any of its units
    sees. Without fog, any line of sight will do.
- Credits (#470, `economy.ts`, `config.economy`, on by default), as Armata's skirmishes have them. The numbers are
  read from a battle file's `skirmish.rules`:
  - Each side starts with 1,000 credits (5 minutes' worth) and earns 200 a minute.
  - Upkeep: income tapers as the army fielded grows, from all of it up to 2,500 credits' worth down to 30 % at 7,500.
  - Catch-up: a side whose army is worth under 67 % of the other's earns up to 50 % more (all of it at 25 %).
  - At most 30 units a side.
  - A kill pays the killer's side a quarter of the unit's price. This share is an assumption: Armata's rules don't
    give it, only that a supply vehicle pays twice (`supply_kill_factor`).
  - Prices are Armata's catalogue's (`KindStats.cost`): M1A2 SEP v3 Trophy 480, T-90M 350, Apache and Ka-52M 410,
    Bradley 220, BMP-3 200, Paladin 350, Msta 340; the squads lite's own, 150 (West, with Javelin) and 110.
  - Reinforcements are kept ready off the field (`unit.reserve`, up to 12 a side). One bought (`buy`) takes the
    field at its side's edge, on its kind's row.
  - Each side remembers the enemy units it has seen (`world.known`) until it learns they're destroyed.
  - Blue's commander buys. East buys an answer to the enemy it knows of that's worth the most
    (`scriptedPurchase`): tanks against armour, IFVs against infantry, squads with Igla against helicopters,
    helicopters against howitzers, tanks before it has seen anything.
  - Not here: Armata's 60 s of preparation, and its dispatch of one unit a second at the entry roads. A side buys
    at most one unit each time its commander decides (every 5 s).
- Orders (`world.orders`, by side, by kind): each side's commander tells every kind of unit a zone and a stance
  (−1 survival … +1 attack). Before its first word: the middle zone, stance 0 (`DEFAULT_ORDER`).
- `nav.ts`: the way there. Units no longer steer themselves; the simulator finds the way to the point an order
  gives (`wayFor`):
  - The field is cut in 20 m squares. Squares a tank's body doesn't fit in are blocked (buildings grown by 4 m).
  - Each goal gets a flow field: every square's walking cost to it (Dijkstra, 8 neighbours, no corner cutting).
    Uphill costs 1 + 3 × the grade, downhill 1 + 0.5 × it; steeper than 0.6 is a wall.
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
  `spacing`s (a squad 8 m, a tank or an IFV 10, a howitzer 15, a helicopter 30) are pushed apart, half each, never
  into a building.
- Fog of war (`config.fog`, on by default): see "Sight". The networks' enemy inputs and red's rules know only what
  their side sees.
- Self-play (#474, `config.opponent: "self"`): red plays a frozen copy of blue's networks (units, reinforcements,
  commander: blue's layout, the rosters being equal), taken afresh every `config.selfEvery` generations
  (`rivalsOf`, `Population.rivals`; jobs carry them as `BattleJob.rivals`). Red's commander orders and buys as blue's
  does. Red sees the field mirrored front to back (`brain.ts`: the way's, the nearest enemy's and the carrier's dz ×
  −1; outputs are directions-free), so a network trained as blue plays red as it would blue; the zones keep their
  order (x isn't mirrored). The evaluation stays against red's rules (`rivals: null`): a yardstick that doesn't move.
  The battle on screen plays the networks against themselves. On the GPU too (#470): red's copy is packed once
  per batch after blue's networks (`H.rivals`, −1: red's rules). Red's units take the network path with the dz
  inputs mirrored (`decide_net`). The commander is one function for either side (`command(side)`: its view, orders,
  purchases and networks).
  - Checked against the CPU with every weapon taken off, so no dice: red's purchases match exactly, and so do the
    units' paths until two units meet at exactly their spacing. There, f32 against f64 decides a push, and paths
    part slowly from then on; the same happens against red's rules.
  - Over 48 armed battles on each of two seeds, units fielded and left match within noise.
- `scripted.ts`: red's rules. Head for the nearest zone not held and stop in it; whatever rides boards what carries
  at the start (which waits 3 s for it) and gets off at the zone; the helicopter hovers to fire when it has a target, else closes in on what it sees within
  1.5 km; the howitzer stays 900 m from its zone and stops to fire. It walks the simulator's way
  (`nav.ts`), as blue does.

### The networks (`brain.ts`, `trainer.ts`)

- One network per blue unit (`slot`: its index in the roster, `rosterKinds` order), then the commander's (the last
  slot, `slotKinds`; its own size, `shapeOf`).
- A unit's inputs (`FEATURES`), from its own point, in km. Nothing of zones: its order is a point.
  - its hp, whether it's aboard, the time, how far its main weapon is from reloaded
  - its order: the way's direction and distance (`wayFor`), and the stance
  - the nearest enemy its side sees, and how many are within 600 m
  - how many friends are within 60 m (one shell gets both)
  - the nearest free seat
  - how many enemies it sees itself (`world.sight`, / 5)
  - whether its side sees an enemy it could hit from where it stands ("target in range", `pickTarget`)
  - #470: its height and the nearest enemy's above it (in 50 m), whether that enemy sees only its turret (hull
    down), whether one of its weapons goes through that enemy's front ("can hurt it"), its missiles left
- One tanh hidden layer (8/16/32). A unit's outputs (`actionOf`):
  - go: along its way, > 0 on, < 0 back
  - engage: towards the nearest enemy its side sees, < 0 away
  - ride
  - hold: > 0 it stands still this step, to fire (artillery fires only standing still)

  The move is go · way + engage · towards the enemy. Fresh networks lean "go" on (a bias of 0.55), so units start
  out going where they're sent.
- The commander (`commander.ts`): one network for the side, deciding every 5 s (`COMMAND_EVERY_S`).
  - #470, the economy: it also sees its credits, its income, its army's worth and its units against the cap, and
    the enemy units it knows of by kind and their worth. It also outputs a buying score per kind and "spend"
    (> 0: buy now). It buys the kind it scores highest among those it can buy (`purchaseOf`). These were added at
    the end, so older commanders keep their weights, with 0 for the new ones.
- Reinforcements' networks: one per kind (`reserve` slots, after the roster's, before the commander's). Every unit
  bought of a kind plays it, and their rewards add up in its slot. A slot that played nothing in a generation (a
  kind never bought) isn't updated.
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
  - Red in the evaluation is as in training (`sendAgainst`: the Sentinel under its training, a pool's opponents
    under a pool's, else East's rules), whoever East plays in the battle on screen (2026-12-10: the battle card's
    choice set the evaluation too, and a battle watched against one opponent judged the training on it, reset its
    best and moved its line). The battle card's "East plays" (`setLiteAgainst`, `$lite.against`; this tab's, not
    saved) is the battle shown's alone: East's rules, blue's networks as they are ("mirror"), the Sentinel, or a
    save kept on the server. The lead can still evaluate against a save or a mirror (`{ type: "against" }` passed to
    `evaluationJobs` as `BattleJob.rivals`), the page no longer asks it. A save's networks are fitted to the
    settings as a load fits them (`rivalsFrom`: the n-th of each kind, a fresh one where none fits; the notice says
    how many fit).
- A new roster keeps the n-th network of each kind; a new hidden size starts afresh.
- In Node: about 80 ms per 5 min battle with 10 against 10 (#470: lines of sight over the ground, every pair, every
  step), so a generation of 24 battles plus the evaluation takes about 2–2.5 s on one core, 0.3 s on eight.
- A generation is a plan, then an update (`planGeneration` → the battles → `applyGeneration` → `evaluationJobs` →
  `summarizeEvaluation`; `runGeneration` does all of it in one go, for Node and the tests). The battles in between
  play anywhere: each one is deterministic, so one core or eight learn exactly the same.

### The battles on the GPU (#470, gone with #733)

A WebGPU compute shader played lite's own simulator's battles, the twin of `sim.ts` (`src/lib/lite/gpu/`). Armata's
engine is CPU only: it went with #733 (git history has it).

## The page

- The layout: each card is a widget on a desk (`components/desk/desk.tsx`, `lib/desk/`; after the admin's home): moved
  by its header and resized by its corner on a grid, folded (the cards under it move up into its rows, and back down
  when it unfolds, #773: `foldWidget` / `unfoldWidget`), hidden and put back from "Add widget"; this browser keeps
  it (`armata_training_desk`; "Reset layout"). Narrow screens stack the widgets in one column.
- The page centred or the whole screen ("Centred" / "Full width", from xl; this browser's, `armata_training_width`). At
  full width the cards keep the centred page's size (`Desk`'s `columnsWithin`: 12 columns over the centred width, more
  columns of that width beyond): the room is for more cards side by side, not bigger ones.
- Rewards and Settings are knobs (`components/controls/knob.tsx`, its maths `lib/knob.ts`): dragged up or right
  (Shift: finely), arrows / Page Up/Down / Home/End, the wheel while focused, double-click for the default, the value
  clicked to type one (beyond the arc too: the schema checks it). A reward's knob spans ±4× its default around zero (a
  penalty in orange); σ and the learning rate turn on a log scale. The few-choice settings are segmented buttons.
- **Commander** widget (`components/lite/commander-card.tsx`): West's commander's decisions in words, up to the replay's
  frame (`$lite.watch.shown`, the replay's `onFrame`), newest first. `lib/lite/armata/explain.ts`, deterministic: what
  changed since its last word (a kind's zone, its stance's band, a purchase or counter, a resale; the fighting's first
  word: every kind it fields), why (each group of its inputs set to 0 in turn and its network run again: the groups
  whose absence weakens the decision's margin most, at least a fifth of it, two at most), how sure (a zone's lead over
  the next: narrowly below 0.15, clearly above 0.6). Only the battle shown writes them (`explain` on its seat; the
  frames carry `notes`); training doesn't.
- **The Training card's cores**: while a generation plays, its phase (training battles, then the evaluation) and battles
  done, and each core's battle (its map, how far into the fighting, battles played): the battle workers report to the
  lead (`progress`: every 0.5 s, or each minute of battle, at most every 50 ms), the lead to the page (`progress`,
  `GenerationProgress`, at most every 0.4 s), `$lite.progress` (null once paused).
- **Map size** (Settings, `config.mapSize`): Armata's small (1.8 km, 3 zones, its default and every map before), medium
  (2.4 km, 5) or large (3 km, 7), made by the server's command line (`?size=` on `/api/lab/maps/:seed`, its own cache
  key); the commander plays the three zones nearest its entry, and holding every zone still ends a match.
- **Zones per kind** (Settings, `config.zones`): "one" (each kind's units all to its highest-scored zone, as before) or
  "split": the commander's three zone scores per kind read as shares (a softmax, `ZONE_SHARPNESS` 3) and the kind's
  units split across the zones by them (`splitZones`: largest remainder; each unit keeps its zone while that zone still
  wants units; a unit new since the last word goes where its kind is short). The network's shape doesn't change: saves
  load either way. The Chain of command draws one link per zone a kind is split to; the commander's words tell the
  split ("Tanks split: middle 60 %, right 35 %").
- **Unit rewards** and **Commander rewards** are two widgets (the rewards' two sides). Unit rewards are every kind's
  alike, or a kind's own (`rewards.byKind`, `lib/lite/armata/kind-rewards.ts`: its overrides over the shared weights; the
  shared weight itself, or "the shared weights", removes them). The seat resolves each kind's weights once a battle.
  A kind's network learns from the ranks of its own rewards: scaling all of a kind's rewards alike changes nothing,
  only their balance does. Its switch shows only what can pay the kind (resupply: supply; steady and fire: artillery;
  exposed: artillery, air defence and supply; cover and taking: ground kinds). #930: a new training starts with
  artillery's and supply's own (`STANDOFF_BY_KIND`, `defaults.ts`: no taking, no support, artillery's loitering 0 and
  cover 0.1); a save keeps the rewards it was trained with, and one from before reads `exposed` and `fire` as 0
  (`lite-doctrine.md`, "Support stays out of the enemy's reach").
- **Chain of command** widget (`components/lite/chain-of-command.tsx`): at the replay's frame, West's commander → each
  kind (its units ×n, its order: zone and stance, a pip per unit for what its own network chose: going, holding,
  engaging, falling back; colour and shape) → the zones (who holds each, who's near). A link to a zone is as thick as the
  kind's units, coloured by its stance. When the commander speaks (a note within 4 s), its new orders travel down the
  links to the kinds they change, then on to their zones (a dot on the frame clock along each link's path, mounted with the word; not under reduced motion), a purchase shows "+1 ordered".
- **Shots** on the battle map (the replay's "Shots", on by default; `lib/armata/sim/projectiles.ts`, tested;
  `components/lab/shots-layer.tsx`): Armata's frames say who aims at whom each second, not each round, so the shots
  are drawn: each shooter–target pair fires on a rhythm of its own (offset by a hash of the pair), its look by the
  shooter's category and the target (a rifle's burst, a gun's tracer, artillery's arcing shell past 700 m, a missile at
  anything flying or from a jet, a helicopter's rockets), a flash where it lands. A pure function of the frame and the
  replay's clock: paused, the shots hang in the air; at a fast replay, a flight lasts 0.22 s of the wall clock at least.
- **Battle charts** widget: the end summary's charts as the replay plays (the frames up to the one shown).
- The battle's score is over the map's top; when a battle's replay ends, its summary shows over the map for 3 s (kept
  while hovered): who won, destroyed and lost, refunds, the points and each side's units by type over time
  (`components/lite/battle-summary.tsx`).
- `src/store/actions/lite.ts` holds the workers, the latest networks (not in `$lite`: thousands of numbers) and
  the battle on screen.
- The battle on screen (#733): a worker of its own plays it with the networks as they were when it began, as fast
  as it can, and sends its map once (`scene`) and its frames as they come (`frames`: `armata/watch.ts`' `WatchFrame`,
  Armata's frame of both sides' units plus, for each side the networks play, its orders, zones, credits, purchases,
  the commander's and each unit's last inputs, outputs and choice). They're kept out of `$lite`
  (`liteWatchScene()`, `liteWatchFrames()`); `$lite.watch` has the summary (score, zones, units, credits, the
  frames' count). "Again" plays the map again, "Next map" the next of the training's maps.
- It's drawn from above by the Lab's battle movie (`components/lab/battle-replay.tsx`: the map's ground, forests,
  roads, buildings and objectives, both sides' units, what they aim at, its own clock and speed), following the
  edge while the battle is played. (Lite's own 3D view drew lite's simulator: it's to come back for Armata's.)
- Nothing of the training runs on the page's thread (it froze the page with several cores, #469):
  - the lead worker (`lead.worker.ts` → `lead.ts`, pure, tested in-process) holds the networks, plans each
    generation, updates the networks, and hands out the battles one at a time to whichever battle worker is free;
  - the battle workers (one per core: the Cores field, all but one by default, kept in `armata_lite_cores`) get
    their battles from the lead straight, over a MessageChannel the page sets up, and are dropped when training is
    idle. A worker replaced mid-generation hands its battle back to the others.
  - The page hears each generation's numbers, put into $lite at most every 250 ms (one redraw for several), and the
    networks every 2 s while running, at a pause, and when Export asks. Every start (`init`) has an `epoch`; news of
    an earlier one is dropped.
  The lead is `new Worker(new URL("../../lib/lite/lead.worker.ts", import.meta.url))`, bundled by Turbopack under
  `/_next/` (outside the proxy); the battle workers are `public/lab/lite-worker.js` (esbuild: Armata's decoder).
- "Train" / "Go on" plays `runFor` generations (100 by default; 0 runs until Pause), then pauses by itself.
- The run, the workers, the networks and the watched battle live on the window (`globalThis.__armataLiteTab2`), not
  in module variables. The dev server's hot reload re-runs `actions/lite.ts` in an open tab. With a module variable, the old
  copy's worker kept training while the new copy's Pause had no worker to tell.
- "Orders" (`orders-card.tsx`): every order blue's commander gave in the battle on screen (`$lite.watch.orders`, read
  from the frames every 5 s: each kind's zone and stance, what it bought, its credits), newest first, what changed
  since the one before marked; a new battle starts a new log.
- "Saved on the server" (`saved-card.tsx`, #474): the save Export writes, kept under a name in `lite_networks`
  (`liteNetworksService`, `/api/lite/networks`: list without the networks, save, load whole, delete; its owner only,
  100 at most), so the networks follow their person to another computer. Load puts one in place as Import does
  (a running training paused first).
- **Battlegroups on /networks** (2026-12-11): a save of Armata's battles (a commander's network and one per kind,
  trained together: what the page calls a battlegroup) its owner ticks on /networks ("Your battlegroups") is shown to
  anyone: `lite_networks.exposed_at` (null: private; ticked again, it keeps its place), `PUT
  /api/lite/networks/:id/exposed {exposed}` (its owner only), `GET /api/public/lite/networks` (names and numbers:
  networks, weights, its last evaluation with the wins against each opponent; never its owner; the latest 50 shown),
  `GET /api/public/lite/networks/:id` (the save itself, its history left out: /training's Import reads the file as it
  is). A save of lite's own simulator (version 3 and before) is neither offered nor listed.
- "The network" (`network-card.tsx`) draws a kind's network (every unit of the kind plays it: the first on the field
  is shown) or the commander's, at its last decision in the battle on screen, 5 times a second (`liteNetwork(slot)`):
  - links by weight: blue positive, red negative, thicker the larger
  - nodes by what they carried then: its inputs, hidden layer and outputs
  - under it, the credits and purchases of the battle on screen (`LiteNetworkView.economy`): West's credits,
    income, units on the field of 30, what it bought by kind and the latest purchases (East's too when networks play
    it); on the commander's, what it would buy now (`purchaseOf` on its outputs) or that it saves.

## The bridge

The lab's bridge (knowledge/tnn.md, "The bridge") drives /lite too: one pairing, made on the Lab or on /lite (the
same Bridge card), and the tab answers the `lite` command while it shows /lite (`liteCommand`; anywhere else it says
so).
- `{type: "lite", do: "state", history?}`: the training, its settings, cores, the last `history` generations.
- `do: "train", generations?` (0: until paused), `do: "pause"`, `do: "reset"`.
- `do: "set"`, with `config` (any of the page's settings: `difficulty`, `maps`…), `rewards`, `cores`, `runFor`.
  Settings it refuses come back as the command's error.
- `do: "watch"` (#733): the battle on screen for the agent to study, a line every `every` seconds of it (each unit's
  side, kind, place, health, ammunition, what its network chose, what it aims at; each side's money and fills; West's
  orders by kind), the kills, purchases, orders log and refusals; with `map`, a new battle on that map first, with
  the latest networks. On the box: `npm run bridge -- lite watch battle.json --map 101 --wait`.
- `do: "export"`: the save the page's Export writes (networks, settings, chart); `do: "import", save`: one put back,
  as Import does (#474: keep a person's networks on the box before experiments overwrite them, and restore them).
- A run that ends (its generations played, or a failure) posts a `lite` event with the last generation's numbers.
- On the box: `npm run bridge -- lite state | train 50 --wait | pause | reset | set '<json>' | export save.json |
  import save.json`.

## Sources (#668: Armata's own figures)

The numbers in `units.ts` are Armata's (armata.game), read from its catalog as a battle's briefing gives it:
`npm run armata:fetch -- --sim`, then `vendor/armata-sim/armata new --out battle.json` and
`armata briefing battle.json blue-1` (no tick played). `rules.weapons.<id>` has each weapon, `rules.catalog[0].units`
each machine (`body.hull`: hp and armour; `mounts`: its weapons; `sensors.ground_m`; `mobility`), `.soldiers` a
squad's soldiers, `rules.movement.speed_factors` the off-road factors. The machines: `us_m1_abrams_sep_v3_trophy`,
`us_m2_bradley_ifv_m2a4`, `ah_64e_guardian`, `us_m109_paladin_m109a7`, `rifle_squad` with the Javelin and Stinger
teams' launchers; `eastern_t_90_t_90m_proryv`, `eastern_bmp_ifv_family_bmp_3`, `eastern_ka_52_alligator_ka_52m`,
`eastern_2s19_msta_s_2s19m2`, `eastern_rifle_squad` with the RPG-7 and Igla-S teams' (`fromArmata` in `units.ts`).

Taken as they are: range, minimum range, penetration, damage per round, blast radius, projectile speed, ammunition,
armour (front, side, rear, roof), hp (a squad: its soldiers' together), sight (`ground_m`), speed (`road_kmh` ×
the off-road factor: tracks 0.7, on foot 0.8; helicopters their `cruise_kmh`), prices. Folded into lite's model:
- Rate of fire: Armata's sustained rate (a magazine's rounds and their interval, the aim between bursts, the reload,
  over the magazine), fired on whole steps: a shot every reload rounded up to `DT`, carrying the rounds fired meanwhile
  (one burst per shooter: a squad's rifles are 8 soldiers' bursts together).
- Hit chance: Armata flies each round with a scatter (mrad). Lite's accuracy is a round's chance against a vehicle's
  face (3.6 × 2.4 m; a soldier's, 0.6 × 1.7, for bullets) with that scatter as one standard deviation, at a tenth of
  the range, halving (`halfRange`) so as to match it again at full range (`scatterHit`). Guided missiles (0.5 mrad):
  0.95, flat.
- Not modelled: Armata's partial penetration (`partial_from`: a shell's 12 pen does something to a 40 roof there,
  next to nothing here), the shorter ranges and wider scatter against aircraft (a gun reaches a helicopter as far as
  the ground), separate damage against soldiers, ranging in (better aim after half a minute on one spot), Trophy,
  guided missiles fired only standing, the LMG, marksman rifle and grenade launcher (lite's 3 weapons a unit). The
  howitzer's spread stays lite's (10 m + 1.2 % of the range), shared with the GPU's shader.

## As an agent (#767)

A save kept on the server (`lite_networks`, version > 3: a commander and one network per kind) plays live battles on
armata.game as an agent: on /agents, Commander "Training network" and the save (its owner's own; `agents.lite_network_id`,
set null when the save is deleted). `LiteCommander` (`armata/live.ts`) is the training's seat (`seat.ts`) fed by the
agent's own view each second: the runner asks it every second (`Commander.pace = "second"`, the view in
`DecisionInput.view`, the acks back through `settle`), it buys, readies and orders its units itself, within Armata's
orders a second. The agent's "Every (s)" is how often a decision is written to the feed, with the orders of the
seconds between; `plan` is each kind's standing order (its zone or zones and stance) and what it bought, `rationale` /
`explanation` its commander's decisions in words, a line each: `<m:ss> <tag>: <text>` (and ` because <r1>; <r2>`),
`<tag>` one of zone, stance, buy, counter, resell (the browser extension reads them back as the Commander card, #768).

What differs from training, a live battle showing only our side: no enemy view (its rewards don't matter, but the
commander's "destroyed" input counts only the match report's kills, which come at its end: 0 until then), no map
scenario (no houses or tree lines: the units take no cover), and the time input reads the battle's length the save
trained with (`config.duration`).

## On the home page (#584, #733)

The home page plays a battle live in the visitor's browser, under its hero ("Two networks, one battle":
`components/home/home-battle.tsx`, `store/actions/home.ts`): Armata's battles on its own engine (#945; on Lite Sim until
then), in the training's battle worker (`public/lab/lite-worker.js` and Armata's decoder, public; the engine loaded
from armata.game), on one of the home page's maps
(`HOME_MAP_SEEDS`, `lib/lite/home-battle.ts`; `GET /api/public/maps/:seed?duel=1&size=`, public, only those seeds,
each made once by the server's command line), played until Armata ends it (#945: no length; an hour of fighting at most,
`HOME_STOP_AFTER_S`, which bounds the frames the tab keeps, ~7 KB a second of battle; the networks read the time against the length they trained on), the map's size as the visitor picks. #945: "New
map each battle" (ticked by default) plays a brand-new map each battle instead, from a bounded pool (`HOME_FRESH_SEEDS`:
seeds 1001–1100, the only others the public route makes: each map is a few MB kept on the server). The battle
card is the training's (`BattleReplay`: its map, its shots, the score over it, the summary at the end), its stats as it
plays (the summary's charts), each side's commander in words (`CommanderNotes`: in a duel both seats explain) and its
chain of command (`ChainOfCommandView`, either side whose networks play).

Who plays (#667, #669): the saves admins show there ("Show on home" on a save of theirs in "Saved on the server":
`lite_networks.home_at`, several at once): since #733, saves of Armata's battles (version after 3; lite's own
simulator's aren't listed). Anyone lists them at `GET /api/public/lite/home` (the latest 8 shown: names and numbers,
never their owner, no networks) and reads one's networks at `GET /api/public/lite/home/:id` when it first plays (one
not shown is not found; its history left out). Each battle two different ones fight (a duel's map), picked at random or
as the visitor picks each side (`homeMatchIds`); East may be Armata's AI ("rules", medium), as it is when only one save is
shown; with none, West plays fresh networks. A signed-in visitor also picks from their own saves of Armata's battles
("Your networks", only they see them: `own:<id>`, read with their session from `/api/lite/networks`; the summaries carry
the save's `version`), and "at random" draws from them too. East's networks are fitted to West's settings, as the training's East is
(`rivalsFrom`). The replay's own speed picker sets the pace. A battle over (its summary shown), the next starts. It plays only while on screen (an IntersectionObserver: scrolled
away, its worker goes; back, a new battle), and with reduced motion only once the visitor asks ("Play a battle"). The
saves' networks stay out of the store. The 2D hero battle of lite's own simulator went with #733 (git history has it).
