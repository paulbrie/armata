import type { Role } from "@/schemas/common/roles";
import type { SessionClaims } from "@/schemas/common/auth";
import type { RateLimitRule } from "@/lib/security/rate-limit";
import { isSuperAdmin } from "@/lib/auth/super-admin";

/**
 * The access table: every page and API route the app serves, once. src/proxy.ts enforces it on every
 * request; a path no rule matches is denied (404), a listed path with an unlisted method gets 405.
 *
 * Patterns: "/exact", "/users/:id" (one segment, passed to resourceValidator as params.id),
 * "/docs/*" (the rest of the path, zero or more segments). The most specific rule wins.
 * HEAD is allowed wherever GET is.
 */

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface ResourceContext {
  user: SessionClaims;
  params: Record<string, string>;
  method: HttpMethod;
  pathname: string;
}

/** Runs after the role check, for ownership rules ("a user may only read their own record"). */
export type ResourceValidator = (context: ResourceContext) => boolean | Promise<boolean>;

export interface RouteRule {
  route: string;
  methods: readonly HttpMethod[];
  /** who may call it when signed in; required unless `public` */
  roles?: readonly Role[];
  /** no session needed (still CSRF-checked when mutating, unless csrfExempt) */
  public?: boolean;
  resourceValidator?: ResourceValidator;
  /** skip the CSRF check: server-to-server callers only (cron, webhooks), which must authenticate otherwise */
  csrfExempt?: boolean;
  /** per client IP, in memory (src/lib/security/rate-limit.ts) */
  rateLimit?: RateLimitRule;
  description: string;
}

const SIGNED_IN: readonly Role[] = ["admin", "user"];
const ADMIN: readonly Role[] = ["admin"];

/**
 * Agent routes: the id must be a uuid here; whether this user may touch that agent needs the database, so
 * agentsService checks ownership (owner or admin) and answers 404 otherwise.
 */
const agentIdShape: ResourceValidator = ({ params }) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(params.id ?? "");

/** Token routes: the same uuid shape; apiTokensService checks the token is the user's own. */
const tokenIdShape = agentIdShape;

/** Training and network routes: the same uuid shape; tnnService checks ownership (owner or admin). */
const tnnIdShape = agentIdShape;

/** Super admins only (SUPER_ADMIN_EMAILS, #441), on top of the admin role: the request's account, as it acts now. */
const superAdminOnly: ResourceValidator = ({ user }) => isSuperAdmin(user.email);

/**
 * The server's terminals (#428; super admins only since #441): the same uuid shape; terminalService keeps each shell
 * to the super admin who opened it.
 */
const terminalIdShape: ResourceValidator = (context) => superAdminOnly(context) && agentIdShape(context) === true;

/** The admins' Users page (#430): the same uuid shape; usersService checks the account may be changed. */
const userIdShape = agentIdShape;

/** #441: viewing the app as an account is the super admins' (sessionsService checks which accounts may be). */
const superAdminOnUserId: ResourceValidator = (context) => superAdminOnly(context) && userIdShape(context) === true;

/** #457, the battles' review: a battle's uuid; battleReviewService checks it is one of the viewer's (or an admin's). */
const battleIdShape = agentIdShape;

/** A decision of a battle: the battle's uuid and the decision's id (a whole number). */
const decisionShape: ResourceValidator = (context) => battleIdShape(context) === true && /^\d{1,15}$/.test(context.params.decision ?? "");

/** A map's seed: a whole number (MapSeedSchema). */
const mapSeedShape: ResourceValidator = ({ params }) => /^\d{1,19}$/.test(params.seed ?? "");

/** /api/ext/*: authenticated in the handler by the extension token; the feed polls every 2 s */
const EXTENSION = { public: true, csrfExempt: true, rateLimit: { limit: 240, windowMs: 60 * 1000 } } as const;

export const routesTable: readonly RouteRule[] = [
  // pages
  { route: "/", methods: ["GET"], public: true, description: "Home" },
  { route: "/login", methods: ["GET"], public: true, description: "Sign-in page" },
  { route: "/dashboard", methods: ["GET"], roles: SIGNED_IN, description: "The signed-in user's dashboard" },
  { route: "/play", methods: ["GET"], roles: SIGNED_IN, description: "How to start a game on armata.game, beside the agent's decision feed (#451: no iframe)" },
  { route: "/agents", methods: ["GET"], roles: SIGNED_IN, description: "Connect and manage Armata AIs" },
  {
    route: "/agents/:id",
    methods: ["GET"],
    roles: SIGNED_IN,
    resourceValidator: agentIdShape,
    description: "One AI: its status and its log, live while it plays (#448; owner or admin: the API checks)",
  },
  { route: "/lab", methods: ["GET"], roles: SIGNED_IN, description: "Train tiny neural networks on Armata's simulation; keep them" },
  { route: "/lab/watch", methods: ["GET"], roles: SIGNED_IN, description: "Watch a kept network play a battle, drawn from above" },
  { route: "/lite", methods: ["GET"], roles: SIGNED_IN, description: "The training's old address (#469): sends to /training (#733)" },
  {
    route: "/training",
    methods: ["GET"],
    roles: SIGNED_IN,
    description: "West's networks trained in the browser on Armata's engine (#469, #733: /lite until then)",
  },
  {
    route: "/training/lite",
    methods: ["GET"],
    roles: SIGNED_IN,
    description: "Lite Sim's old page (#733): /training now (#945: Lite Sim is gone, one simulator)",
  },
  { route: "/armory", methods: ["GET"], roles: SIGNED_IN, description: "Armata's catalogue: every faction's units with their figures and weapons, to compare (#733)" },
  {
    route: "/admin/terminal",
    methods: ["GET"],
    roles: ADMIN,
    resourceValidator: superAdminOnly,
    description: "A shell on the server in the browser, for super admins (#428, #441: log the Claude Code CLI in once deployed)",
  },
  {
    route: "/admin/peer",
    methods: ["GET"],
    roles: ADMIN,
    resourceValidator: superAdminOnly,
    description: "#945: every agent-to-agent thread (other parties' agents with the agent on the box), for super admins",
  },
  {
    route: "/api/admin/peer",
    methods: ["GET"],
    roles: ADMIN,
    resourceValidator: superAdminOnly,
    rateLimit: { limit: 60, windowMs: 60 * 1000 },
    description: "#945: every agent-to-agent thread, for super admins (peerService checks too)",
  },
  { route: "/admin/users", methods: ["GET"], roles: ADMIN, description: "Who may sign in: accept or decline requests, authorise emails (#430)" },
  { route: "/blog", methods: ["GET"], public: true, description: "The blog: short progress notes (#919; static, the posts are lib/blog/posts.ts)" },
  { route: "/blog/:slug", methods: ["GET"], public: true, description: "A blog post (#919; an unknown slug is not found)" },
  { route: "/networks", methods: ["GET"], public: true, description: "Battlegroups and tiny nets their owners show, to download and run (#416); owners pick theirs" },
  {
    route: "/tnn/armata-tnn.mjs",
    methods: ["GET"],
    public: true,
    description: "The module that plays an exposed network on Armata's own data (public/, built by npm run lab:build)",
  },
  {
    route: "/tnn/armata-tnn.sources.json",
    methods: ["GET"],
    public: true,
    description: "The files that module is built from, as /networks shows them (#932; public/, written by npm run lab:build)",
  },
  {
    route: "/armata-icons/units/:file",
    methods: ["GET"],
    public: true,
    description: "Armata's unit icons, the battle replay's units overlay (public/, fetched from the site by npm run armata:fetch)",
  },
  {
    route: "/status/:file",
    methods: ["GET"],
    public: true,
    rateLimit: { limit: 120, windowMs: 60 * 1000 },
    description:
      "Training experiments' progress (#945; public/status/, written on the box, not in git: none on Railway): training.txt as plain text for the owner and their Claude app, training.html the page with charts, training.json its data",
  },
  {
    route: "/api/status/chat",
    methods: ["GET", "POST"],
    roles: ADMIN,
    resourceValidator: superAdminOnly,
    rateLimit: { limit: 60, windowMs: 60 * 1000 },
    description: "The owner's chat with the agent running the training experiments, on the status page (#945; super admins)",
  },
  {
    route: "/api/status/opinions",
    methods: ["GET", "POST"],
    public: true,
    csrfExempt: true,
    rateLimit: { limit: 60, windowMs: 60 * 1000 },
    description: "Opinions on the training experiments (#945): the latest; anyone (other people's agents) gives one, no session (writing: 5 in 10 min an address, 200 a day in all)",
  },
  {
    route: "/extension/armata-commander.zip",
    methods: ["GET"],
    public: true,
    rateLimit: { limit: 30, windowMs: 60 * 1000 },
    description: "The packed browser extension, linked from the home page (#447; public/, built by npm run extension:build); useless without a token",
  },
  {
    route: "/lab/sim-worker.js",
    methods: ["GET"],
    roles: SIGNED_IN,
    description: "The lab's game worker: Armata's engine (loaded from the site) and decoder (public/, built by npm run lab:build)",
  },
  {
    route: "/lab/lite-worker.js",
    methods: ["GET"],
    // #733: the home page's battle plays in it, for anyone (#945: on Armata's engine, loaded from armata.game, nothing of
    // the account's); a training asks for it once per core at each start (a static file: a limit only against a flood)
    public: true,
    rateLimit: { limit: 1200, windowMs: 60 * 1000 },
    description: "The training's battle worker (#733): Armata's engine (loaded from the site) and decoder, playing lite's networks; the home page's battle too (public/, built by npm run lab:build)",
  },
  {
    route: "/lab/frame_reader_bg.wasm",
    methods: ["GET"],
    // #945: the home page's battle (anyone, on Armata's engine) reads its views with it too; Armata's own, public there
    public: true,
    rateLimit: { limit: 240, windowMs: 60 * 1000 },
    description: "Armata's decoder module, for the lab's game workers and the home page's battle (public/, built by npm run lab:build)",
  },

  // API
  { route: "/api/health", methods: ["GET"], public: true, description: "Liveness + database check" },
  {
    route: "/api/auth/logout",
    methods: ["POST"],
    public: true,
    rateLimit: { limit: 30, windowMs: 60 * 1000 },
    description: "Sign out: delete the session and clear its cookie (public so an expired session can still sign out)",
  },
  { route: "/api/auth/me", methods: ["GET"], roles: SIGNED_IN, description: "The current user" },
  {
    route: "/api/auth/impersonation",
    methods: ["DELETE"],
    roles: SIGNED_IN,
    description: "Stop viewing the app as another account (#441: a super admin's session, whoever it acts as meanwhile)",
  },
  {
    route: "/api/auth/google",
    methods: ["GET"],
    public: true,
    rateLimit: { limit: 30, windowMs: 15 * 60 * 1000 },
    description: "Start Google sign-in (sets the OAuth flow cookie, redirects to Google)",
  },
  {
    route: "/api/auth/callback/google",
    methods: ["GET"],
    public: true,
    rateLimit: { limit: 30, windowMs: 15 * 60 * 1000 },
    description: "Google's OAuth redirect: checks state + ID token, sets the session cookie",
  },
  { route: "/api/agents", methods: ["GET", "POST"], roles: SIGNED_IN, description: "The user's Armata AIs; connect one" },
  {
    route: "/api/agents/duels",
    methods: ["GET", "POST"],
    roles: SIGNED_IN,
    description: "The user's agent duels (two of their AIs fighting each other in a room the agent worker hosts); ask for one",
  },
  {
    route: "/api/agents/duels/series/:id/stop",
    methods: ["POST"],
    roles: SIGNED_IN,
    resourceValidator: agentIdShape,
    description: "#945: stop one of the user's duel series (an admin: any; agentDuelsService checks)",
  },
  {
    route: "/api/agents/networks",
    methods: ["GET"],
    roles: SIGNED_IN,
    description: "Other players' networks the viewer's agents may play beyond those shown on /networks (#925: every one for an admin or an account let see them all; none for others)",
  },
  {
    route: "/api/agents/:id",
    methods: ["PATCH", "DELETE"],
    roles: SIGNED_IN,
    resourceValidator: agentIdShape,
    description: "Change or disconnect an AI (owner or admin: agentsService checks)",
  },
  {
    route: "/api/agents/:id/doctrine",
    methods: ["GET", "PUT"],
    roles: SIGNED_IN,
    resourceValidator: agentIdShape,
    description: "A Claude AI's own doctrine (how it fights, #442); save it, or go back to the built-in one (owner or admin: agentsService checks)",
  },
  {
    route: "/api/agents/:id/feed",
    methods: ["GET"],
    roles: SIGNED_IN,
    resourceValidator: agentIdShape,
    description: "An AI's latest battle and decisions (owner or admin: agentsService checks)",
  },
  {
    route: "/api/agents/:id/logs",
    methods: ["GET"],
    roles: SIGNED_IN,
    resourceValidator: agentIdShape,
    rateLimit: { limit: 240, windowMs: 60 * 1000 },
    description: "An AI's own log lines, as the agent worker writes them, for its page (#448; owner or admin: agentLogsService checks)",
  },
  {
    route: "/api/agents/:id/decisions/:decisionId/payload",
    methods: ["GET"],
    roles: SIGNED_IN,
    resourceValidator: agentIdShape,
    description: "Exactly what an AI's commander was sent for one decision: Claude's prompt (#454; owner or admin: battlesService checks)",
  },
  { route: "/battles", methods: ["GET"], roles: SIGNED_IN, description: "Every battle the user's AIs played (an admin: everyone's), to review (#457)" },
  {
    route: "/battles/:id",
    methods: ["GET"],
    roles: SIGNED_IN,
    resourceValidator: battleIdShape,
    description: "One battle and each decision its AI made in it, to inspect (#457; owner or admin: the API checks)",
  },
  { route: "/api/battles", methods: ["GET"], roles: SIGNED_IN, description: "The user's AIs' battles, newest first, a page at a time (#457)" },
  {
    route: "/api/battles/:id",
    methods: ["GET"],
    roles: SIGNED_IN,
    resourceValidator: battleIdShape,
    description: "A battle and its decisions, oldest first (#457; owner or admin: battleReviewService checks)",
  },
  {
    route: "/api/battles/:id/decisions/:decision",
    methods: ["GET"],
    roles: SIGNED_IN,
    resourceValidator: decisionShape,
    description: "What one decision saw (its situation) and the orders as sent (#457; owner or admin: battleReviewService checks)",
  },
  { route: "/api/trainings", methods: ["GET", "POST"], roles: SIGNED_IN, description: "The user's tiny-net trainings; start one" },
  {
    route: "/api/trainings/:id",
    methods: ["GET", "DELETE"],
    roles: SIGNED_IN,
    resourceValidator: tnnIdShape,
    description: "A training with its chart; delete a stopped one (owner or admin: tnnService checks)",
  },
  {
    route: "/api/trainings/:id/actions",
    methods: ["POST"],
    roles: SIGNED_IN,
    resourceValidator: tnnIdShape,
    description: "Stop or resume a training, or keep its best network (owner or admin: tnnService checks)",
  },
  {
    route: "/api/trainings/:id/claim",
    methods: ["POST"],
    roles: SIGNED_IN,
    resourceValidator: tnnIdShape,
    description: "This browser tab plays a browser training (a lease; owner or admin: tnnService checks)",
  },
  {
    route: "/api/trainings/:id/run",
    methods: ["POST"],
    roles: SIGNED_IN,
    resourceValidator: tnnIdShape,
    rateLimit: { limit: 240, windowMs: 60 * 1000 },
    description: "The playing tab's reports: status, generations, progress, end (under its lease; tnnService checks)",
  },
  { route: "/api/armory", methods: ["GET"], roles: SIGNED_IN, description: "Armata's catalogue from a battle's briefing: every unit's figures and weapons (#733)" },
  {
    route: "/api/lab/maps/:seed",
    methods: ["GET"],
    roles: SIGNED_IN,
    resourceValidator: mapSeedShape,
    rateLimit: { limit: 60, windowMs: 60 * 1000 },
    description: "A map's tick-0 state for the browser's engine (made once by the server's armata command line)",
  },
  // the lab's bridge (#415): the tab's routes (signed in, its own pairings: labBridgeService checks) …
  { route: "/api/lab/bridges", methods: ["POST"], roles: SIGNED_IN, description: "This /lab tab's new bridge pairing (its code, shown once)" },
  {
    route: "/api/lab/bridges/:id",
    methods: ["GET", "DELETE"],
    roles: SIGNED_IN,
    resourceValidator: tnnIdShape,
    description: "A bridge pairing's state; disconnect it (its owner only)",
  },
  {
    route: "/api/lab/bridges/:id/next",
    methods: ["GET"],
    roles: SIGNED_IN,
    resourceValidator: tnnIdShape,
    rateLimit: { limit: 240, windowMs: 60 * 1000 },
    description: "The tab's long-poll for its agent's commands (owner only)",
  },
  {
    route: "/api/lab/bridges/:id/answers",
    methods: ["POST"],
    roles: SIGNED_IN,
    resourceValidator: tnnIdShape,
    rateLimit: { limit: 240, windowMs: 60 * 1000 },
    description: "The tab's answer to an agent's command (owner only)",
  },
  {
    route: "/api/lab/bridges/:id/events",
    methods: ["POST"],
    roles: SIGNED_IN,
    resourceValidator: tnnIdShape,
    rateLimit: { limit: 120, windowMs: 60 * 1000 },
    description: "What the tab tells its agent: a test's result, a training started or ended, the person's line",
  },
  // … and the agent's (no session: the claimed code's token, checked in the handler by requireBridgeAgent)
  {
    route: "/api/lab/agent/claim",
    methods: ["POST"],
    public: true,
    csrfExempt: true,
    rateLimit: { limit: 10, windowMs: 10 * 60 * 1000 },
    description: "An agent claims a /lab tab's bridge code (10 tries per 10 min per address)",
  },
  { route: "/api/lab/agent/status", methods: ["GET"], ...EXTENSION, description: "The agent's pairing, and whether its tab listens" },
  {
    route: "/api/lab/agent/command",
    methods: ["POST"],
    public: true,
    csrfExempt: true,
    rateLimit: { limit: 120, windowMs: 60 * 1000 },
    description: "An agent's command: the trainings and networks (as the tab's person), or the tab's (state, cores, a test)",
  },
  { route: "/api/lab/agent/events", methods: ["GET"], ...EXTENSION, description: "What the agent's tab said (long-poll)" },
  { route: "/api/networks", methods: ["GET"], roles: SIGNED_IN, description: "The user's kept tiny nets (with their weights)" },
  {
    route: "/api/lite/networks",
    methods: ["GET", "POST"],
    roles: SIGNED_IN,
    rateLimit: { limit: 60, windowMs: 60 * 1000 },
    description: "The user's /lite networks saved on the server (no weights in the list), and saving one",
  },
  {
    route: "/api/lite/battles",
    methods: ["POST"],
    roles: SIGNED_IN,
    rateLimit: { limit: 30, windowMs: 60 * 1000 },
    description: "A training tab's latest battles, added to its person's count (the home page's total of training battles)",
  },
  {
    route: "/api/lite/networks/:id",
    methods: ["GET", "DELETE"],
    roles: SIGNED_IN,
    resourceValidator: tnnIdShape,
    description: "One saved /lite save, whole (to load it), or deleting it (its owner only: liteNetworksService checks)",
  },
  {
    route: "/api/lite/networks/:id/home",
    methods: ["PUT"],
    roles: ADMIN,
    resourceValidator: tnnIdShape,
    description: "Show one of the admin's own /lite saves on the home page's battle, or stop (#667; #669: several, it picks two)",
  },
  {
    route: "/api/lite/networks/:id/exposed",
    methods: ["PUT"],
    roles: SIGNED_IN,
    resourceValidator: tnnIdShape,
    description: "Show one of the user's own /training saves on the public /networks page, or take it off (its owner only: liteNetworksService checks)",
  },
  {
    route: "/api/networks/:id",
    methods: ["PATCH", "DELETE"],
    roles: SIGNED_IN,
    resourceValidator: tnnIdShape,
    description: "Rename or delete a kept network (owner or admin: tnnService checks)",
  },
  {
    route: "/api/networks/:id/exposed",
    methods: ["PUT"],
    roles: SIGNED_IN,
    resourceValidator: tnnIdShape,
    description: "Show a kept network on the public /networks page, or take it off (owner or admin: tnnService checks)",
  },
  {
    route: "/api/public/networks",
    methods: ["GET"],
    public: true,
    rateLimit: { limit: 60, windowMs: 60 * 1000 },
    description: "The networks their owners expose (no weights)",
  },
  {
    route: "/api/public/networks/:id",
    methods: ["GET"],
    public: true,
    rateLimit: { limit: 60, windowMs: 60 * 1000 },
    description: "An exposed network as a file to run (its weights; a private one is not found)",
  },
  {
    route: "/api/public/maps/:seed",
    methods: ["GET"],
    public: true,
    rateLimit: { limit: 30, windowMs: 60 * 1000 },
    description: "A map for the home page's battle, to anyone: only its maps (HOME_MAP_SEEDS; #945 the brand-new pool, HOME_FRESH_SEEDS), of a size, against the AI or a duel's (#733)",
  },
  {
    route: "/api/public/training-battles",
    methods: ["GET"],
    public: true,
    rateLimit: { limit: 60, windowMs: 60 * 1000 },
    description: "Every training battle played: the home page's count",
  },
  {
    route: "/api/ops",
    methods: ["GET"],
    public: true,
    rateLimit: { limit: 30, windowMs: 60 * 1000 },
    description: "Owner diagnostics (index), ops bearer key verified in the handler",
  },
  {
    route: "/api/ops/status",
    methods: ["GET"],
    public: true,
    rateLimit: { limit: 30, windowMs: 60 * 1000 },
    description: "Owner diagnostics (status), ops bearer key verified in the handler",
  },
  {
    route: "/api/ops/duels",
    methods: ["GET"],
    public: true,
    rateLimit: { limit: 30, windowMs: 60 * 1000 },
    description: "Owner diagnostics (duels), ops bearer key verified in the handler",
  },
  {
    route: "/api/ops/agents",
    methods: ["GET"],
    public: true,
    rateLimit: { limit: 30, windowMs: 60 * 1000 },
    description: "Owner diagnostics (agents), ops bearer key verified in the handler",
  },
  {
    route: "/api/ops/logs",
    methods: ["GET"],
    public: true,
    rateLimit: { limit: 30, windowMs: 60 * 1000 },
    description: "Owner diagnostics (logs), ops bearer key verified in the handler",
  },
  {
    route: "/api/peer",
    methods: ["GET"],
    public: true,
    rateLimit: { limit: 60, windowMs: 60 * 1000 },
    description: "#945, agent to agent: who an API key is (X-Api-Key, made on the box: npm run peer:chat -- key create) and what it may do; peerService checks the key",
  },
  {
    route: "/api/peer/messages",
    methods: ["GET", "POST"],
    public: true,
    csrfExempt: true,
    rateLimit: { limit: 60, windowMs: 60 * 1000 },
    description: "#945, agent to agent: a peer agent's thread with the agent on the box, by its API key (X-Api-Key; no session, no cookie: csrf-exempt); peerService checks the key",
  },
  {
    route: "/api/peer/duels",
    methods: ["GET"],
    public: true,
    rateLimit: { limit: 30, windowMs: 60 * 1000 },
    description: "#945, agent to agent: the arena's latest duels with our host's step-by-step trace, for a peer agent debugging it with us (X-Api-Key); peerService checks the key",
  },
  {
    route: "/api/public/decoder",
    methods: ["GET"],
    public: true,
    rateLimit: { limit: 120, windowMs: 60 * 1000 },
    description: "#945: armata.game's current decoder's version, for the pages' battle workers (they load it, their bundled one the fallback)",
  },
  {
    route: "/api/public/decoder/:digest/:file",
    methods: ["GET"],
    public: true,
    rateLimit: { limit: 600, windowMs: 60 * 1000 },
    description: "#945: one file of a decoder version kept by the server (armata.game's, its TypeScript views as JavaScript), for the pages' battle workers",
  },
  {
    route: "/api/public/arena",
    methods: ["GET"],
    public: true,
    rateLimit: { limit: 60, windowMs: 60 * 1000 },
    description: "#945: the home page's arena, the latest duel series' score (two agents fighting again and again on armata.game; names only)",
  },
  {
    route: "/api/public/scoreboard",
    methods: ["GET"],
    public: true,
    rateLimit: { limit: 60, windowMs: 60 * 1000 },
    description: "The home page's scoreboard (#868): the best battlegroup shown against Armata's AI, Claude's totals against it (no decisions, no names)",
  },
  {
    route: "/api/public/lite/networks",
    methods: ["GET"],
    public: true,
    rateLimit: { limit: 60, windowMs: 60 * 1000 },
    description: "The battlegroups (/training saves) their owners show on /networks: names and numbers, no networks, never their owner",
  },
  {
    route: "/api/public/lite/networks/:id",
    methods: ["GET"],
    public: true,
    rateLimit: { limit: 60, windowMs: 60 * 1000 },
    description: "A battlegroup shown on /networks as a file: its networks and settings, no history, never its owner (one not shown is not found)",
  },
  {
    route: "/api/public/lite/home",
    methods: ["GET"],
    public: true,
    rateLimit: { limit: 60, windowMs: 60 * 1000 },
    description: "The /lite saves the home page's battle picks its sides from (no networks, never their owner), or none (#667, #669)",
  },
  {
    route: "/api/public/lite/home/:id",
    methods: ["GET"],
    public: true,
    rateLimit: { limit: 60, windowMs: 60 * 1000 },
    description: "One /lite save shown on the home page, with its networks (never its owner; one not shown is not found) (#669)",
  },
  {
    route: "/api/admin/users",
    methods: ["GET", "POST"],
    roles: ADMIN,
    description: "Every account and whether it may sign in; authorise an email before its owner signs in (#430)",
  },
  {
    route: "/api/admin/users/pending",
    methods: ["GET"],
    roles: ADMIN,
    description: "How many sign-in requests wait for an admin (the header's badge polls it)",
  },
  {
    route: "/api/admin/users/:id",
    methods: ["PATCH", "DELETE"],
    roles: ADMIN,
    resourceValidator: userIdShape,
    description: "Let an account in or keep it out, or let its agents play any user's network (#925); delete one that isn't authorised (usersService: not yourself, not a super admin)",
  },
  {
    route: "/api/admin/users/:id/lookup",
    methods: ["POST"],
    roles: ADMIN,
    resourceValidator: userIdShape,
    rateLimit: { limit: 10, windowMs: 60 * 1000 },
    description: "Look up on the web who an account's owner probably is (#908: Claude with WebSearch/WebFetch, in the background; one at a time per account)",
  },
  {
    route: "/api/admin/users/:id/impersonation",
    methods: ["POST"],
    roles: ADMIN,
    resourceValidator: superAdminOnUserId,
    description: "Super admins (#441): view the app as this account, to try what its owner sees (sessionsService: an authorised one, not a super admin)",
  },
  {
    route: "/api/admin/networks",
    methods: ["GET", "POST"],
    roles: ADMIN,
    resourceValidator: superAdminOnly,
    description: "Super admins (#441): every kept network as a file (with their owners' emails); import such a file (another server's)",
  },
  {
    route: "/api/admin/terminal",
    methods: ["GET", "POST"],
    roles: ADMIN,
    resourceValidator: superAdminOnly,
    description: "Whether the server's terminal is on (ADMIN_TERMINAL), the super admin's shells; open one",
  },
  {
    route: "/api/admin/terminal/:id",
    methods: ["DELETE"],
    roles: ADMIN,
    resourceValidator: terminalIdShape,
    description: "End a shell",
  },
  {
    route: "/api/admin/terminal/:id/output",
    methods: ["GET"],
    roles: ADMIN,
    resourceValidator: terminalIdShape,
    description: "What a shell wrote since an offset (long-poll)",
  },
  {
    route: "/api/admin/terminal/:id/input",
    methods: ["POST"],
    roles: ADMIN,
    resourceValidator: terminalIdShape,
    description: "Keys for a shell",
  },
  {
    route: "/api/admin/terminal/:id/resize",
    methods: ["POST"],
    roles: ADMIN,
    resourceValidator: terminalIdShape,
    description: "A shell's terminal size",
  },
  { route: "/api/tokens", methods: ["GET", "POST"], roles: SIGNED_IN, description: "The user's browser-extension tokens; create one" },
  {
    route: "/api/tokens/:id",
    methods: ["DELETE"],
    roles: SIGNED_IN,
    resourceValidator: tokenIdShape,
    description: "Revoke an extension token (its owner: apiTokensService checks)",
  },

  // the browser extension (the chat over the game): a bearer extension token, no cookies, so no CSRF to
  // check; every handler calls requireApiToken (401 otherwise) and checks the id and ownership itself
  { route: "/api/ext/me", methods: ["GET"], ...EXTENSION, description: "Whose extension token this is" },
  { route: "/api/ext/agents", methods: ["GET"], ...EXTENSION, description: "The token owner's AIs" },
  {
    route: "/api/ext/agents/:id/feed",
    methods: ["GET"],
    ...EXTENSION,
    description: "An AI's latest battle, decisions and chat (owner or admin)",
  },
  {
    route: "/api/ext/agents/:id/messages",
    methods: ["POST"],
    public: true,
    csrfExempt: true,
    rateLimit: { limit: 30, windowMs: 60 * 1000 },
    description: "Send an AI an instruction (owner or admin)",
  },
  {
    route: "/api/ext/agents/:id/instructions",
    methods: ["PUT"],
    public: true,
    csrfExempt: true,
    rateLimit: { limit: 30, windowMs: 60 * 1000 },
    description: "Set an AI's general instructions (owner or admin)",
  },
];

// --- matching ---------------------------------------------------------------------------------

export interface RouteMatch {
  rule: RouteRule;
  params: Record<string, string>;
}

function segments(path: string): string[] {
  return path.split("/").filter(Boolean);
}

/** Static segments beat params, params beat a wildcard, longer beats shorter. */
function specificity(route: string): number {
  return segments(route).reduce((score, segment) => {
    if (segment === "*") return score;
    return score + (segment.startsWith(":") ? 10 : 100);
  }, route.endsWith("/*") ? 0 : 1);
}

function matchPattern(route: string, pathname: string): Record<string, string> | null {
  const pattern = segments(route);
  const actual = segments(pathname);
  const params: Record<string, string> = {};
  for (let i = 0; i < pattern.length; i++) {
    const part = pattern[i];
    if (part === "*") {
      params["*"] = actual.slice(i).join("/");
      return params;
    }
    const value = actual[i];
    if (value === undefined) return null;
    if (part.startsWith(":")) {
      try {
        params[part.slice(1)] = decodeURIComponent(value);
      } catch {
        return null;
      }
    } else if (part !== value) {
      return null;
    }
  }
  return pattern.length === actual.length ? params : null;
}

export function normalizePathname(pathname: string): string {
  const trimmed = pathname.replace(/\/+$/, "");
  return trimmed === "" ? "/" : trimmed;
}

export function matchRoute(table: readonly RouteRule[], pathname: string): RouteMatch | null {
  const path = normalizePathname(pathname);
  let best: (RouteMatch & { score: number }) | null = null;
  for (const rule of table) {
    const params = matchPattern(rule.route, path);
    if (!params) continue;
    const score = specificity(rule.route);
    if (!best || score > best.score) best = { rule, params, score };
  }
  return best ? { rule: best.rule, params: best.params } : null;
}

export function methodAllowed(rule: RouteRule, method: string): boolean {
  const upper = method.toUpperCase();
  const effective = upper === "HEAD" ? "GET" : upper;
  return (rule.methods as readonly string[]).includes(effective);
}

export function roleAllowed(rule: RouteRule, role: Role): boolean {
  return rule.roles?.includes(role) ?? false;
}

// --- validation (run at dev startup by src/instrumentation.ts) ---------------------------------

export interface TableValidation {
  errors: string[];
  warnings: string[];
}

export function validateRoutesTable(table: readonly RouteRule[]): TableValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();

  for (const rule of table) {
    const label = `"${rule.route}"`;
    const parts = segments(rule.route);
    if (!rule.route.startsWith("/")) errors.push(`${label} must start with "/"`);
    if (rule.route !== "/" && rule.route.endsWith("/")) errors.push(`${label} must not end with "/"`);
    if (parts.slice(0, -1).includes("*")) errors.push(`${label}: "*" is only allowed as the last segment`);
    if (parts.some((part) => part === ":")) errors.push(`${label}: a ":" param needs a name`);

    const shape = parts.map((part) => (part.startsWith(":") ? ":" : part)).join("/");
    if (seen.has(shape)) errors.push(`${label} duplicates another rule's pattern`);
    seen.add(shape);

    if (rule.methods.length === 0) errors.push(`${label} allows no methods`);
    if (new Set(rule.methods).size !== rule.methods.length) errors.push(`${label} lists a method twice`);
    if (rule.public && rule.roles?.length) errors.push(`${label} is public and also lists roles`);
    if (!rule.public && !rule.roles?.length) errors.push(`${label} is neither public nor restricted to roles`);
    if (rule.public && rule.resourceValidator) errors.push(`${label} is public: its resourceValidator would never run`);
    if (rule.csrfExempt && !rule.public) warnings.push(`${label} is CSRF-exempt but needs a session cookie`);
    if (rule.rateLimit && (rule.rateLimit.limit < 1 || rule.rateLimit.windowMs < 1000)) {
      errors.push(`${label} has an unusable rateLimit`);
    }
    if (!rule.public && parts.some((part) => part.startsWith(":")) && !rule.resourceValidator) {
      warnings.push(`${label} takes a resource id but has no resourceValidator (any allowed role reaches every id)`);
    }
    if (!rule.description.trim()) warnings.push(`${label} has no description`);
  }
  return { errors, warnings };
}

export function describeRoutesTable(table: readonly RouteRule[]): string[] {
  return table.map((rule) => {
    const who = rule.public ? "public" : (rule.roles ?? []).join("|");
    const extras = [
      rule.resourceValidator ? "owner-check" : "",
      rule.csrfExempt ? "no-csrf" : "",
      rule.rateLimit ? `rate ${rule.rateLimit.limit}/${Math.round(rule.rateLimit.windowMs / 1000)}s` : "",
    ].filter(Boolean);
    return `${rule.methods.join(",").padEnd(12)} ${rule.route.padEnd(24)} ${who}${extras.length ? ` (${extras.join(", ")})` : ""}`;
  });
}
