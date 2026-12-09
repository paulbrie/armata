# The commander we want: traits (#733)

What we want /lite's commander (and the units under it) to do in Armata's battles, how the networks get each trait
now (what they see, what they can do, what they're paid for), and what's still open. The commander is one network per
side, deciding every 5 s (`src/lib/lite/armata/commander-net.ts`, `seat.ts`); each kind of unit has its own network
(`unit-net.ts`). Rewards are weights on /lite's Rewards card (`RewardWeights`). A trait the networks have no input,
output or reward for can't be learnt: each one below says which it has.

Status: **in place** (the networks have it, training decides how well) · **open** (to build).

## Economy

| Trait | How | Status |
|---|---|---|
| Spend its credits: in Armata credits kept do nothing | its "spend" output decides when; 600 credits or more are spent anyway (`SPEND_ANYWAY`: a run learnt to buy nothing, no units, no losses, a reward of 0, and training stood still) | in place |
| Buy a mixed army, not one kind | a buying score per kind, read as the army's shares; each purchase goes to the kind furthest below its share | in place |
| Buy the answer to what the enemy fields (air defence against helicopters and aircraft, tanks against armour, Bradleys against infantry, helicopters against artillery) | it sees the enemy identified by threat (aircraft apart) and its worth; its "counter" output buys the answer to the most valuable threat (`COUNTERS` in `kinds.ts`), unless its network learns not to (it counters above −0.5: left to find it alone, it never did, and its Apaches flew into East's air defence); a counter is paid more for hurting what it answers ("Counter") | in place |
| Resell what's useless: a unit idle in a quiet zone, air defence with nothing flying (for 2 minutes), never a unit on the field under 90 s nor a garrison | it sees how many loiter and how much air defence is idle; its "resell" output refunds the dearest of them, one every 30 s at most | in place |
| Keep the army supplied: a supply truck when units are hurt or short of ammunition | it sees the share of its army hurt and short of ammunition; supply is a kind it buys | in place |
| Know the price of what it loses, not only the count | its pay for a unit destroyed or lost is per 200 credits of its price (an Apache lost: about four squads) | in place |
| Save for a dear unit when it's the right answer (a tank costs 480 against a squad's 90) | it can only save below 600 credits | open |

## Zones

| Trait | How | Status |
|---|---|---|
| Take zones: they're Armata's score | paid per point of the score margin ("Score margin"), per zone taken (+30) and lost (−30) | in place |
| Send ground units to take a zone: helicopters can't | it counts only ground units at a zone, helicopters apart; helicopters are sent to watch over a zone from 400 m behind it, not onto it | in place |
| Not sit on what's already ours: a garrison of two in a quiet zone, the rest moves on | units beyond a quiet zone's garrison of two cost "Loitering"; holding a zone pays only while it's threatened | in place |
| Go onto the zones not ours, not hang back | a ground unit is paid per second it stands in a zone not ours ("Taking"; in a battle of generation 55 its units fell back while East took all three) | in place |
| Never let the enemy hold all three zones: that ends the match | the match's outcome pays the commander (±100, "Match won") and each kind that fought (±20); units engage only enemies within 500 m of their spot or in reach (a leash: chasing East's fast scouts emptied the zones, and East took all three) | in place |
| Keep the zones it holds when it attacks elsewhere | at a zone of ours under threat, the two ground units nearest its centre stay, whatever their kind's order (a whole kind sent off emptied the last zone held, map 109, generation 231) | in place |
| Defend a zone under attack | holding pays while an enemy is within 600 m or taking it; damage to an enemy that fires at one of ours counts double | in place |
| Pick the zone where the fight can be won (where the enemy is weak) | it sees our and their units near each zone | in place (learnt) |
| Concentrate, then attack: wait for a group before going into a defended zone | — (the Lab's tiny nets had "group") | open |

## Fighting

| Trait | How | Status |
|---|---|---|
| Attack or hold back by kind (the stance): attack-move, fire at will, or hold fire until fired on | a stance per kind (−1 survival … +1 attack), weighing the units' pay for damage and death | in place |
| Support friends in contact rather than fight alone | a unit within 300 m of a friend in contact earns "Support" | in place |
| Take cover: a squad in a house, a vehicle in a tree line, when the enemy is near | a "cover" output; paid for cover only with an enemy within 800 m | in place |
| Carry the squads to the fight and drop them there | squads are bought aboard a Bradley; it drops them at the zone or with an enemy within 400 m, or when its network says so | in place |
| Get repaired and rearmed when hurt | a hurt unit's "repair" output sends it to the nearest supply truck; the truck is paid for what it gives back | in place |
| Artillery: set up out of reach and fire on what others spot | "hold" sets it up; paid for standing with an enemy in range ("Artillery steady") | in place |
| Not lose units for nothing: trade up, not down | units pay for dying ("Death"); the commander for each one lost | in place |
| Use smoke to break contact | a "smoke" output | in place |
| Flank: come at a zone from the side the enemy isn't facing | — | open |
| Scout first: find the enemy before committing | — (recon units aren't a kind yet) | open |

## How to read a battle for these

- The battle card draws each unit's orders under it: its kind's zone and stance from the commander (attack orange,
  survival green, balanced grey), what its network chose (going, engaging, holding, falling back, boarding, taking
  cover, repair, serving), and a line to its spot.
- The Orders card logs every order, purchase, counter and resale.
- Beside the kills, each side's credits received, reimbursed and spent, and its fills (units repaired or rearmed).
- `npm run bridge -- lite state` gives the same over the bridge, with the orders Armata refused (`watch.refused`).
