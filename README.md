# Armata arena

**How small can a commander be?**

An arena for measuring small intelligence against large in [Armata](https://www.armata.game), a real-time
combined-arms wargame with real physics and fog of war. Tiny neural networks of a few thousand weights, trained by
evolution on the players' own computers, fight the same battles as leading language models (Claude) and Armata's
own built-in AI: same maps, same rules, same budget, same clock. The record says how much intelligence a battle
really takes.

> Armata is its developer's game; this project plays it through its public AI interface and is not affiliated with
> it. The game's files (its simulation, stream decoder and unit icons) are downloaded from armata.game when needed and
> never committed here.

## What's inside

| | |
|---|---|
| **Training** (`/training`) | West's networks learn Armata's battles in your browser: one small network per kind of unit and one for the commander, trained by evolution strategies on Armata's own engine, running in Web Workers on every core. Opponents: Armata's AI at each level, the **Sentinel** (fixed rules of ours), and earlier networks, weighted toward those it still loses to. See [How training works](#how-training-works). |
| **Lite Sim** (`/training/lite`) | Armata's battles distilled (same maps, units and rules, a battle in a fraction of a second), to try a training idea before it runs on Armata's engine. |
| **Agents** (`/agents`) | Armata AIs commanded by Claude (`claude -p`, a decision every few seconds, with a written doctrine and your instructions mid-battle), by a tiny net, or by networks from Training. They play online on armata.game; **duels** set two of your agents against each other. |
| **Play** (`/play`) | Watch an agent play: every decision, its rationale, the orders it sent and how the game answered. |
| **Home page** | A live battle between two trained networks, played on Lite Sim in the visitor's browser, and the count of every training battle played so far. |
| **Networks** (`/networks`) | Battlegroups (a commander and one network per kind of unit, saved from Training) their owners chose to publish, with their last evaluation on unseen maps; anyone can download one and Import it in Training. Below, the earlier single tiny nets, with a module that runs one beside the game. |
| **Browser extension** | *Armata Commander*: a chat panel on armata.game to give your AI instructions while it plays (`npm run extension:build`). |
| **Lab bridge** | A coding agent (Claude Code, say) pairs with your training tab by a one-use code and drives it: start, pause, change settings, watch battles, export networks. Your computer plays; the agent reads the results. |

## How it fits together

```mermaid
flowchart LR
  subgraph browser["Your browser"]
    page["/training page"] --> lead["lead worker<br/>(evolution, networks)"]
    lead --> w1["battle workers<br/>(Armata's engine, one per core)"]
  end
  subgraph server["Next.js server"]
    api["API routes<br/>(Zod in, service, Zod out)"] --> db[("Postgres")]
    maps["map maker<br/>(Armata's command line)"]
    worker["agent worker<br/>(Claude, tiny nets, duels)"]
  end
  site["armata.game"]
  w1 -- "loads the engine (wasm)" --> site
  lead -- "maps" --> maps
  page -- "saves, battle counts" --> api
  worker -- "plays agents' seats" --> site
  worker --> db
```

- The **server** never plays training battles: it makes maps, stores saves and results, and runs the agent worker.
  The battles are played by the people training, in their browsers.
- **Agents** play live games on armata.game's servers through its AI interface: the worker reads each battle's stream
  and sends orders.
- Everything the app accepts or answers goes through **Zod** schemas; every route is declared once in
  [`src/routes-control.ts`](src/routes-control.ts) (access, CSRF, rate limits); services are the only database
  callers. Details: [knowledge/architecture.md](knowledge/architecture.md).

## Quick start

Requires Node 24 (`nvm use`) and Docker.

```bash
cp .env.example .env            # set AUTH_GOOGLE_ID / AUTH_GOOGLE_SECRET and SUPER_ADMIN_EMAILS
npm install
docker compose up -d            # Postgres on 127.0.0.1:5560
npm run migrate
npm run dev                     # http://localhost:3022/projects/armata
```

Sign in with Google: an email in `SUPER_ADMIN_EMAILS` gets in as admin; anyone else asks to join and waits for an
admin (`/admin/users`), or `npm run user:create -- --email someone@example.com` lets them in beforehand. Set
`NEXT_BASE_PATH=` empty in `.env` to serve the app at the root.

To train on Armata's engine and play agents, fetch the game's files (kept in the git-ignored `vendor/`):

```bash
npm run armata:fetch -- --sim   # the stream decoder, and the simulation the server makes maps with (~100 MB)
npm run lab:build               # the training's battle worker, with the decoder bundled in (part of `build`)
npm run agent                   # the agent worker: plays every enabled agent (needs `claude` signed in)
```

## How training works

West's side is played by **one network per kind of unit** (infantry, tanks, helicopters, IFVs, artillery, air
defence, supply, jets) and **one for the commander**, which buys the army and sends each kind to a zone with a stance.
Fixed rules of ours turn their outputs into Armata's orders (a garrison stays on a threatened zone, units don't chase
past a leash, squads ride their IFVs…). Which rules are fixed, rewarded or left to learning is kept in
[knowledge/lite-doctrine.md](knowledge/lite-doctrine.md).

Each generation:

1. **Variations.** Every network is nudged by random noise, in antithetic pairs (+noise and −noise on the same map).
2. **Battles.** Each pair plays one opponent of the pool, on one of the training maps, in the browser's workers.
3. **Update.** Each network moves along its own noise, weighted by the ranks of its own rewards against the same
   opponent (Adam). Equal rewards share their rank.
4. **Evaluation**, every few generations: the networks as they are, on maps they never train on, against Armata's AI
   at each level and the Sentinel. The best networks so far are kept and taken back when a later evaluation falls
   well below them.

The commander sees only what fog of war lets it see: its zones and what's near them, its army and credits, East's
units identified (and remembered a while once out of sight), where East's armour was last seen. Rewards pay kills
weighed by price, zones taken and held, and the match won. More: [knowledge/lite.md](knowledge/lite.md).

## Documentation

| | |
|---|---|
| [knowledge/architecture.md](knowledge/architecture.md) | Request and client paths, the store, the API console |
| [knowledge/lite.md](knowledge/lite.md) | Training on Armata's engine in the browser: networks, inputs, rewards, pool, evaluation, the bridge |
| [knowledge/lite-doctrine.md](knowledge/lite-doctrine.md) | What West's commander and units must do, and how training applies each rule |
| [knowledge/armata.md](knowledge/armata.md) | Agents on armata.game: the AI interface, commanders, decisions, duels |
| [knowledge/armata-browser-sim.md](knowledge/armata-browser-sim.md) | Armata's engine in a page: how it's found, loaded and driven |
| [knowledge/tnn.md](knowledge/tnn.md) | The Lab's tiny nets and their trainer |
| [knowledge/auth-flow.md](knowledge/auth-flow.md) | Google sign-in, sessions, access requests |
| [knowledge/data-model.md](knowledge/data-model.md) | The database tables |
| [knowledge/railway.md](knowledge/railway.md) | Deploying on Railway |
| [CLAUDE.md](CLAUDE.md) | The project's conventions, for contributors and coding agents alike |

## Repository layout

```
src/app/            pages (static shells) and API routes (thin)
src/components/     React components: they render the store and call actions
src/store/          subjecto subjects, actions (logic, API calls) and handlers (state changes)
src/services/       server: the only database callers · client: typed API clients
src/schemas/        Zod: entities, API bodies, common types, Armata's wire shapes
src/lib/lite/       training: evolution, networks, Lite Sim, Armata's seat and battle worker (pure)
src/lib/armata/     agents, Armata's AI interface, its engine in the browser, the Lab's tiny nets
scripts/            agent worker, trainer, bridge, fetch and build scripts
migrations/         SQL migrations (drizzle-kit)
knowledge/          architecture and design notes
extension/          the Armata Commander browser extension
```

## Development

```bash
npm run typecheck && npm run lint && npm test && npm run build   # all four pass before a change is done
npm run test:e2e                # Playwright smoke, desktop and mobile
npm run db:generate             # after editing src/lib/db/schema.ts: the next migration (commit it)
```

Conventions (Zod as the single contract, the routes table, thin layers, the store, tests beside the code) are in
[CLAUDE.md](CLAUDE.md).

## License

[MIT](LICENSE).
