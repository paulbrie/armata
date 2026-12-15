# West's doctrine (#733): the master document

This document lists the rules West's commander and units must follow in Armata's battles on /lite, and how training
applies each one. When the doctrine changes, it changes here first; the code follows (`src/lib/lite/armata/*`).

This is not an Armata AI's doctrine (#442, `agents.doctrine`). That one is the DOCTRINE section of a Claude
commander's prompt, written for a language model. This one is for the tiny networks and the rules around them.

## How a rule is applied

Every rule is applied in one of three ways. Each rule below says which.

| Way | What it means | Can training change it? |
|---|---|---|
| **Rule** | Fixed code in `seat.ts` / `commander-net.ts`: the same situation always gives the same result | No. Only a change to the code (or its constant) can |
| **Reward** | The networks are paid (or charged) for it; a weight on /lite's Rewards card (`RewardWeights`, `src/lib/lite/defaults.ts`) | Yes: training decides how well it's followed |
| **Learnt** | The networks have an input to see it and an output to act on it, but are paid for nothing specific | Yes: left to the networks entirely |

A rule makes training faster: the networks don't have to discover it. But they can't learn when it's wrong. Once a
behaviour is well established, a rule can be turned into a reward (or an input) so the networks can adapt it.

A battle itself is deterministic. The same networks on the same map always play the same battle. The randomness is
only in training (the noise evolution adds to the networks).

## Principles, in order

1. **Never let East hold all three zones.** It ends the match at once, whatever the score.
2. **Win the score.** Armata scores the zones held over time, so take and keep zones.
3. **Trade up.** Destroy dearer than you lose. A unit's worth is its price.
4. **Spend everything on the right army.** Credits kept do nothing. Buy a mix, and answer what East fields.
5. **Keep the army alive and supplied.** Repair, rearm, take cover, support friends in contact.

When two rules conflict, the higher principle wins (a garrison stays in a zone rather than chase a kill).

## The commander

The commander is one network per side, deciding every 5 s (`COMMAND_EVERY_S`).

### Economy

| Rule | How | Constant | Status | From |
|---|---|---|---|---|
| Spend credits: they do nothing kept | Learnt (its "spend" output) + **rule**: at 600 credits or more it buys anyway | `SPEND_ANYWAY` 600 | in place | A run learnt to buy nothing (no losses, reward 0) and training stood still |
| Buy a mixed army, not one kind | **Rule**: a buying score per kind is read as the army's shares; each purchase goes to the kind furthest below its share, saved for while it can't be paid (below 600 credits) | `MIX_SHARPNESS` 3 | in place | One-kind armies. 2026-12-10: it bought the furthest below its share *among those it could pay*, so the cheapest kind went whenever its price came in: 18 supply trucks and one tank against the Sentinel's 11 tanks (map 101, generation 109) |
| Answer what East fields (air defence against aircraft and helicopters, tanks against armour, Bradleys against infantry, helicopters against artillery, tanks against air defence) | **Rule**: the counters table, bought when its "counter" output is above −0.5. **Reward**: "Counter" pays a counter unit for hurting what it answers | `COUNTERS` (`kinds.ts`), `COUNTER_ABOVE` −0.5, a counter forgotten after `COUNTER_WAIT_S` 90 s | in place | Left alone it never countered; its Apaches flew into East's air defence |
| Resell what's useless | Learnt (its "resell" output) + **rule** on what may go: a unit idle in a quiet zone, or air defence with nothing flying for 2 minutes; never a unit on the field under 90 s, a garrison, or a carrier with its squad; the dearest goes first, one every 30 s at most | `RESELL_AFTER_S` 90, `AIR_IDLE_S` 120, `RESELL_EVERY_S` 30 | in place | Air defence bought for jets was resold at once |
| Keep the army supplied | Learnt: it sees the share of its army hurt and short of ammunition; supply trucks are a kind it buys | — | in place | — |
| Know the price of a loss | **Reward**: "Enemy destroyed" and "Unit lost" per 200 credits of the unit's price | `PRICE_UNIT` 200 | in place | An Apache lost counted as a squad lost |
| Know East's army, not only what's in sight now | Learnt: per class, East's units identified in the last 3 minutes less ours (the fog's: only what our units saw; forgotten after 3 minutes unseen) | `SEEN_FORGET_S` 180 | in place | Against the Sentinel's 12 tanks it saw 2 or 3 at a time, bought 6 tanks and 3 air defence for an enemy that never flies |
| Send tanks against tanks, keep IFVs from them | Learnt: for each zone, East's armour identified within 500 m in the last minute (the fog's, where last seen). **Reward**: "Armour destroyed" pays the commander each enemy tank lost, on top of "Enemy destroyed", per 200 credits of its price (`armourKill`, 0 by default) | `ARMOUR_NEAR_M` 500, `ARMOUR_SEEN_S` 60 | in place | The Sentinel's T-90s destroyed our Bradleys at the middle while our tanks held a quiet zone: not one T-90 destroyed (map 101, generation 340) |
| Save for a dear unit when it's the right answer | **Rule**: the kind its army wants most is saved for (the row above); past 600 credits it buys what it can pay | `SPEND_ANYWAY` 600 | in place | The same battle: never a tank bought after the first |

### Zones

| Rule | How | Constant | Status | From |
|---|---|---|---|---|
| Never let East hold all three | **Reward**: the match's outcome pays the commander ("Match won" ±100) and each kind that fought (±20). **Rule**: the leash and the garrison below | `win` 100, `teamWin` 20 | in place | Generations 134–143: East took all three while our units chased its scouts |
| Take zones | **Reward**: "Score margin" per point gained on East; "Zone taken" +30, "Zone lost" −30 | `score` 1, `capture` 30, `zoneLost` −30 | in place | — |
| Only ground units take zones | **Rule**: the commander counts only ground units at a zone; helicopters watch over a zone from 400 m behind it, spread over 80 m | `OVERWATCH_M` 400, `OVERWATCH_SPREAD_M` 80 | in place | Lone helicopters tried to take zones |
| Keep what we hold when attacking elsewhere | **Rule**: at a zone of ours under threat (an enemy or contact within 600 m, or being taken), the two ground units nearest its centre stay, whatever their kind's order | `GARRISON` 2, `QUIET_M` 600 | in place | Map 109, generation 231: a whole kind sent off emptied the last zone held |
| Take zones with fighting units, not support (air defence, supply trucks, artillery sent alone to capture one) | Learnt: the commander sees, for each zone, our fighting units near (tanks, squads, IFVs) and our support near (air defence, supply, artillery), the last commander inputs (kept networks read them as 0 until they learn them). **Reward**: "Taking" can be set to 0 for a kind in the per-kind unit rewards, so it isn't paid for capturing; a new training sets it (and "Support") to 0 for artillery and supply (#930, `STANDOFF_BY_KIND` in `defaults.ts`; a save keeps its own) | `FIGHTING`, `SUPPORT` (`seat.ts`) | in place | The commander sent air defence and supply to capture zones; T-90s killed M-SHORADs sent alone to attack |
| Don't sit on a quiet zone of ours | **Reward**: "Loitering" charges each unit beyond the garrison of two, per second, in a quiet zone. "Zone held under threat" pays only while it's threatened. 0 for artillery in a new training (#930: it charged a howitzer firing from a quiet zone of ours) | `loiter` −0.1, `teamZone` 0.1 | in place | Units sat on owned zones without supporting others |
| Hold more than half the zones (Armata's way to win: 2 of 3, 3 of 5, 4 of 7) | **Rule** (the moving front): on a bigger map (5 or 7 zones) the commander's three zones are the three nearest its entry it doesn't hold yet, so each one taken moves the front on; with fewer than three left, those and its own nearest the front. A zone of ours behind the front keeps its garrison of two, quiet or not. **Reward**: "Most zones held" per second while we hold more than half, as much taken while East does. Learnt: it sees the share of all the zones held, ours and East's (the last commander inputs) | `majority` 0.1, `GARRISON` 2 | in place (#945) | Medium and large maps: it never took more than three zones (it could only ever choose among the three nearest its entry) |
| Pick the zone where the fight can be won | Learnt: it sees our and their units near each zone | `ZONE_NEAR_M` 200 | in place | — |
| Split a kind across zones (hold one, take another with the same kind) | Learnt, with "Zones per kind: split": its zone scores per kind read as shares, the kind's units split by them (each keeps its zone while it can) | `ZONE_SHARPNESS` 3 | better on Lite Sim (2026-12-09: from the same generation-67 networks, 60 generations each, the evaluation won 72–82 % split against 45–57 % one, holding more zones; from the first generations on); to try on Armata (#733) | 4 infantry could only all go to one zone |
| Concentrate, then attack | — | — | open | — |

## The units

Each kind of unit has its own network (`unit-net.ts`). The commander gives each kind a zone and a stance; each unit
chooses what to do about it: go, engage, hold or fall back, plus smoke, ride, cover and repair.

### Fighting

| Rule | How | Constant | Status | From |
|---|---|---|---|---|
| Attack or hold back by kind | Learnt: a stance per kind from the commander. **Rule**: below −0.3 the kind holds fire until fired on; above +0.3 it attack-moves. **Reward**: damage ×1.5 and death ×0.5 on attack orders, the reverse on survival | `HOLD_FIRE_BELOW` −0.3, `ATTACK_MOVE_ABOVE` 0.3 | in place | — |
| Engage near the zone, don't chase | **Rule** (the leash): a unit engages only enemies within 500 m of its spot in its zone, or already in its weapons' reach | `LEASH_M` 500 | in place | Generations 134–143: units chased East's fast scouts and emptied the zones |
| Trade up, don't die for nothing | **Reward**: "Damage" and "Kill" (shared by those aiming), "Death" once | `damage` 10, `kill` 10, `death` −20 | in place | — |
| Defend a friend under fire | **Reward**: damage to an enemy that's firing at one of ours counts double; "Support" per second within 300 m of a friend in contact (0 for artillery and supply in a new training, #930: it paid them to close in) | `DEFENDING` 2, `SUPPORT_M` 300, `support` 0.2 | in place | — |
| Take cover near the enemy (a squad in a house, a vehicle in a tree line) | Learnt (its "cover" output, the nearest house or tree line within 300 m). **Reward**: "Cover" only with an enemy within 800 m or its weapons' reach (0.1 for artillery in a new training, #930) | `COVER_M` 300, `THREAT_M` 800, `TREE_LINE_M` 15, `cover` 0.3 | in place | Not paying for a quiet position (cover, loitering and holding pay only under threat) |
| Go onto zones not ours | **Reward**: "Taking" per second a ground unit stands in a zone not ours (0 for artillery and supply in a new training, #930) | `TAKE_SLACK_M` 30, `take` 0.5 | in place | Generation 55: units fell back while East took all three |
| Follow the commander's orders | **Reward**: "Following orders" per metre closer to its spot. **Rule**: an idle unit 40 m or more from its spot is sent again, every 10 s at most | `ARRIVED_M` 40, `RESEND_S` 10, `follow` 0.02 | in place | — |
| Use smoke to break contact | Learnt (its "smoke" output), once every 15 s at most | `SMOKE_EVERY_S` 15 | in place | — |
| Stay on the map | **Rule**: moves are kept 30 m inside the map's edge; "back" is 200 m | `EDGE_M` 30, `BACK_M` 200 | in place | — |
| Flank: come at a zone from the side the enemy isn't facing | — | — | open | — |
| Scout first: find the enemy before committing | — (recon units aren't a kind) | — | open | — |

### Kinds with a job of their own

| Rule | How | Constant | Status |
|---|---|---|---|
| Squads ride to the fight | **Rule**: squads are bought aboard a Bradley (Armata sells none on foot); it drops them 150 m from their spot, or with an enemy within 400 m, or when its network says so ("ride") | `UNLOAD_AT_M` 150, `UNLOAD_ENEMY_M` 400 | in place |
| Artillery sets up out of reach and fires on what others spot | Learnt (#945): its network says when ("engage": fire; "hold": set up, firing nothing) and, with four "aim" outputs (near, in a group within the 36 m blast, soft, standing still since the last look), what a target is worth; the seat gives it the enemy in its reach (past its least range, on the ground) those weights score highest, kept unless another scores 0.15 more (each change costs a 3 s aim). Aims at 0 (networks from before): the nearest. Armata's howitzers fire only at a target they're given (`fires_on_its_own: false`): before #945 none of ours fired (0 kills in 128 measured battles). **Reward** (#930, a new training): "Artillery fire" per round it actually fires at the target it was given, in reach, ×the standoff: from a quarter with the nearest enemy ground unit 450 m off or nearer to the whole from 900 m; a round fired at nothing pays nothing, nor does an empty gun. "Artillery steady" (per second standing at a target in reach, firing or empty: in #930 ~300 a howitzer a battle with no kill, flat for 12 generations) is 0 in a new training; a save keeps its own | `AIM_OUTPUTS`, `ARTILLERY` (`artillery.ts`), `fire` 2.5, `STANDOFF_FROM_M` 300, `STANDOFF_FULL_M` 900 (`standoff.ts`), `steady` 0 (a save's: 0.5) | in place |
| Support stays out of the enemy's reach (artillery, air defence, supply) | Learnt (#930): two unit inputs, the last (kept networks read them as 0): the nearest identified enemy ground unit (km) and whether one has it within its weapons' reach against it (Armata's `targets.ground` range for its class, infantry or vehicle; a squad's from its soldiers' weapons; not said: 900 m). **Reward**: "Exposed" per second in such reach, a charge only. Aircraft and helicopters don't count: they go where they like, and air defence is there to answer them; our own flying units are never exposed. Counted, a battle's: rounds fired (and at a target), seconds exposed, units lost (`lite:duel`, `lite:train`'s evaluation line, a generation's `conduct`) | `exposed` −0.25, `UNKNOWN_REACH_M` 900 (`standoff.ts`) | in place, not yet trained (#930: the owner, "artillery and support should have a reward for NOT being close to an enemy unit") |
| A hurt or empty unit gets repaired and rearmed | Learnt (its "repair" output, when below 70 % strength or 30 % ammunition). **Rule**: it goes to the nearest supply truck within 1.5 km, undeploying first | `HURT_BELOW` 0.7, `SHORT_BELOW` 0.3, `REPAIR_M` 1500 | in place |
| Jets strike where their kind is sent (an F-16C: air-to-air missiles against helicopters and jets, air-to-ground missiles against armour). A jet arrives ~10 s after it's bought, circles its destination with 180 s of fuel, then withdraws to its side's edge and leaves: a one-off strike for its price, nothing refunded | **Rule**: a jet's spot is its zone (it circles over it, it takes no zone and no cover); it engages enemies within 1.5 km of its spot; it isn't repaired nor resold. Learnt: when the commander buys one (it's one of the kinds) | `AIR_LEASH_M` 1500 | in place |
| Supply trucks serve the hurt | **Rule**: a truck's "engage" moves it to a hurt friend. **Reward**: "Resupply" per unit of strength or ammunition given back within 50 m | `SERVICE_M` 50, `resupply` 10 | in place |

## How a battle is counted

These rules decide what the rewards see. They are measurement, not behaviour.

- A unit missing from its side's view two looks (seconds) in a row is gone: destroyed, unless its side resold it. Its
  kill goes to whoever last aimed at it (`GONE_LOOKS` 2). Armata's own report lists kills only when a match ends by
  itself, so battles cut at their duration would otherwise pay almost no kills.
- A unit last seen withdrawing (a jet out of fuel, leaving by its side's edge; any unit its side sent home for a refund, as Armata's AI does with ground units) is neither a kill nor a loss when it's gone (one shot down on its way out counts when the match report names it).
  Until generation 313 East's departing jets were counted as our kills.
- The outcome is Armata's: holding all three zones wins outright; otherwise, at the end, the higher score wins.

## Trying a change first

A change to the doctrine (a rule, a reward, a setting) is tried on Armata's engine itself (#945: Lite Sim, the distilled
copy it was tried on before, is gone): scripted duels on the training servers (`npm run lite:duel`, the doctrines in
`script.ts`), a headless training (`npm run lite:train`), and Armata's evaluation to judge it.

## Training protocol

The conditions the doctrine is trained and judged under. /lite's settings card holds them. Its defaults
(`DEFAULT_CONFIG`) are older and differ; set these explicitly.

| Setting | Value | Why |
|---|---|---|
| East | Armata's built-in AI, medium | Its difficulty changes only its income, not its play |
| East's income | Equal to West's first ("funding": equal) | In real games our networks get equal or better funding. Against Armata's +30 % (medium) or +60 % (hard), training learnt the wrong lessons |
| Battle length | 15 minutes (900 s) | 5 minutes was too short to take zones |
| Battles per generation | 36 | Fewer gave noisy steps |
| Learning rate | 0.02, then 0.01 once the evaluation passes 90 % | Larger rates drifted |
| Training maps | 24 (seeds 1–24) | 8 maps were learnt too well: 100 % on the evaluation, 4 of 6 on unseen maps |
| Evaluation | maps 101–103 every generation. As a check: 105–115 (map 104 is the same map as 103). Against a pool: 10 maps (`evalMaps`) every 5 generations (`evalEvery`), against its Armata's AI and Sentinel only, going back to the best networks on a drop (`keepBest`) | 30 maps were ±2.4 of noise, and 18 of them against saves already beaten every time (Fable's review, 2026-12-10) |
| Pool | "More battles against the opponents it loses to" (`poolFocus`) | Even turns gave the Sentinel ~10 % of the battles and saves already beaten ~60 % |
| Kept networks | only when better; named `<version>.<generation>` (`equal-gen260`) | The win rate slid twice after a peak |

Next, raise East's income step by step: +10 %, +20 %, then Armata's +30 %, moving up once the evaluation holds 100 %.

## Open

The doctrine we want but don't have yet:

- **West's army as broad as East's.** West buys eight kinds (aircraft since #733's restart), one unit each. East's AI fields some 25 different units
  (cheap scouts, Tigrs, snipers and squads, plus tanks, air defence, rocket artillery and jets). The Armory (`/armory`)
  lists both catalogues. Under discussion: a kind per role (infantry, anti-tank teams, air defence teams, recon, IFVs,
  light and main tanks, attack helicopters, aircraft, artillery, air defence vehicles, supply), the unit within a kind
  picked by price.
- **Recon and scouting first**, **flanking**, **concentrating before an attack**, **saving for a dear unit**.

## Changing the doctrine

1. Write the rule here first: what, why (the battle that showed it: map, generation), and how it's applied (rule,
   reward or learnt).
2. Prefer a reward when the networks could learn it, and a rule when they can't in reasonable time or when breaking it
   loses the match (the garrison, the leash).
3. A new input or output for the networks changes their shape: it goes at the end, and a network of the old shape is
   fitted with zero weights for it (`upgradeParams`: it plays as before until training uses it), in a tab, a pool or
   an agent alike. A shape that can't be fitted (another hidden size) starts afresh.
4. Check it on a battle (`npm run bridge -- lite watch <file> --map N --wait`) before a long training.

## How to read a battle for these

- The battle card draws each unit's orders under it. Each kind's zone and stance come from the commander: attack
  orange, survival green, balanced grey. Beside them is what the unit's network chose (going, engaging, holding,
  falling back, boarding, taking cover, repair, serving), with a line to its spot.
- The Orders card logs every order, purchase, counter and resale.
- Beside the kills, each side's ledger shows the credits received, reimbursed and spent, and its fills (units repaired
  or rearmed).
- `npm run bridge -- lite state` gives the same over the bridge, with the orders Armata refused (`watch.refused`).
  `lite watch` fetches the battle on screen unit by unit.
- The battle card's "West plays" and "East plays" choose who fights: the training's networks, Armata's AI, or any
  network saved on the server.
