import type { ArmoryUnit } from "@/schemas/api/armory";
import type { ArmoryFilter } from "@/lib/armata/armory";
import type { ExposedLiteNetwork, LiteNetworkSummary } from "@/schemas/api/lite";
import type { ModuleSources } from "@/schemas/api/module-sources";
import type { OtherLiteNetwork, OtherTnnNetwork } from "@/schemas/api/agents";
import type { BattleFrame, BattleScene, BattleKill } from "@/lib/armata/sim/frames";
import type { EpisodeResult } from "@/lib/armata/sim/episode";
import type { LaneStatus } from "@/lib/armata/lab/pool";
import type { PublicUser } from "@/schemas/entities/user";
import type { ArmataKind as UnitKind } from "@/lib/lite/armata/kinds";
import type { CommanderNote } from "@/lib/lite/armata/explain";
import type { LiteScript } from "@/lib/lite/armata/script-names";
import type { GenerationProgress } from "@/lib/lite/protocol";
import type { Impersonator } from "@/schemas/api/auth";
import type { NetworksImportResponse } from "@/schemas/api/admin-networks";
import type { BattleSummary } from "@/schemas/api/battles";
import type { ScoreboardResponse } from "@/schemas/api/scoreboard";
import type { AgentLogLine, CommanderPayload, DecisionEntry, PublicAgent, PublicBattle } from "@/schemas/entities/agent";
import type { PublicApiToken } from "@/schemas/entities/api-token";
import type { PublicDuel, PublicSeries } from "@/schemas/entities/duel";
import type { PublicArenaResponse } from "@/schemas/api/agents";
import type { PeerThread } from "@/schemas/entities/peer";
import type { AdminUser } from "@/schemas/entities/admin-user";
import type { ExposedNetwork, PublicNetwork, PublicTraining } from "@/schemas/entities/tnn";
import type { RewardWeights } from "@/lib/lite/sim";
import type { GenerationStats, LiteConfig } from "@/lib/lite/trainer";

/** "unknown" until the first /api/auth/me answer; "loading" while one is in flight. */
export type AuthStatus = "unknown" | "loading" | "authenticated" | "anonymous";

export interface AuthState {
  status: AuthStatus;
  user: PublicUser | null;
  /** #441: listed in SUPER_ADMIN_EMAILS (the terminal, viewing as another account, moving networks) */
  superAdmin: boolean;
  /** #441: the super admin viewing the app as `user` (null: the user's own session) */
  impersonator: Impersonator | null;
  /** stopping to view as `user` is under way */
  leaving: boolean;
  /** a message to show (the current user didn't load), cleared by the next attempt */
  error: string | null;
}

export type LoadStatus = "idle" | "loading" | "ready" | "error";

/** The user's Armata AIs (the /agents page, and the picker beside the game). */
export interface AgentsState {
  list: PublicAgent[];
  status: LoadStatus;
  error: string | null;
  /** the connect form is being submitted */
  saving: boolean;
  formError: string | null;
  /** agents with a change in flight (enable, disable, remove) */
  busyIds: string[];
  /** #442: the doctrine editor, open on one agent at a time (null: closed) */
  doctrine: DoctrineEditorState | null;
  /** #767: the person's saves from /training that play Armata (the "lite" commander's picker), newest first */
  liteNetworks: LiteNetworkSummary[];
  /**
   * #910: what others show on /networks, which an agent may play too (their own included: the pickers leave those out):
   * battlegroups (the "lite" commander) and tiny nets ("tnn"), with who trained them
   */
  shared: { lite: ExposedLiteNetwork[]; tnn: ExposedNetwork[] };
  /** #925: every other player's, for an admin or an account let see them all (empty for others) */
  others: { lite: OtherLiteNetwork[]; tnn: OtherTnnNetwork[] };
  /** agent duels: the person's two agents fighting each other in a room the worker hosts */
  duels: DuelsState;
}

/** The Duel card: the person's duels (newest first), and asking for one. */
export interface DuelsState {
  list: PublicDuel[];
  /** #945: the person's duel series (two agents fighting again and again in arenas), newest first */
  series: PublicSeries[];
  status: LoadStatus;
  error: string | null;
  /** a duel is being asked for */
  saving: boolean;
  formError: string | null;
}

/** #442: a Claude agent's doctrine being read or edited. */
export interface DoctrineEditorState {
  agentId: string;
  status: LoadStatus;
  /** the agent's own doctrine as saved (null: the built-in one) */
  saved: string | null;
  saving: boolean;
  error: string | null;
}

/** The user's browser-extension tokens (the Agents page). */
/** #733, the Armory page: Armata's catalogue and the table's filter. */
export interface ArmoryState {
  units: ArmoryUnit[];
  status: LoadStatus;
  error: string | null;
  filter: ArmoryFilter;
  /** the unit whose details are open */
  open: string | null;
}

export interface TokensState {
  list: PublicApiToken[];
  status: LoadStatus;
  error: string | null;
  creating: boolean;
  /** the token just created: its secret is shown this once, until dismissed */
  created: { id: string; secret: string } | null;
  /** tokens being revoked */
  busyIds: string[];
}

/** The drawer's views: each decision with its orders, or just the orders (every one the AI sent). */
export type DrawerView = "decisions" | "orders";

/** /play: the selected agent's decision feed in the drawer (the game itself runs on armata.game, #451). */
export interface PlayState {
  agentId: string | null;
  agent: PublicAgent | null;
  battle: PublicBattle | null;
  /** the battle's decisions, oldest first */
  decisions: DecisionEntry[];
  feedStatus: LoadStatus;
  feedError: string | null;
  drawerOpen: boolean;
  drawerView: DrawerView;
  /** #454: the decision whose payload (what the commander was sent) is open, loaded on demand */
  payload: { decisionId: number; status: LoadStatus; data: CommanderPayload | null; error: string | null } | null;
}

/** #448, /agents/[id]: one agent as it is now, and its log, polled while the page is open. */
export interface AgentLogState {
  agentId: string | null;
  agent: PublicAgent | null;
  /** oldest first, the latest MAX_AGENT_LOG_LINES at most */
  lines: AgentLogLine[];
  status: LoadStatus;
  error: string | null;
}

export type ApiCallState = "pending" | "ok" | "error";

/** One browser → API call, as the console shows it (from src/services/client/api-call-events.ts). */
export interface ApiCallEntry {
  id: string;
  method: string;
  /** with the base path, as fetched */
  url: string;
  /** epoch ms */
  startedAt: number;
  state: ApiCallState;
  /** null while pending; 0 when no answer came (network error) */
  status: number | null;
  durationMs: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  /** masked, pretty-printed JSON (null: no body) */
  requestBody: string | null;
  responseBody: string | null;
}

/** The API console (bottom bar): the latest calls, newest last. */
/** What the closed console bar shows, kept by the handlers (#416: the bar reads this, never the whole list). */
export interface ConsoleSummary {
  count: number;
  errors: number;
  pending: number;
  /** the newest call */
  last: ApiCallEntry | null;
}

export interface ConsoleState {
  open: boolean;
  entries: ApiCallEntry[];
  summary: ConsoleSummary;
  /** the call whose details are expanded */
  selectedId: string | null;
  /** narrows the list by method, path or status */
  filter: string;
}

/** A training this tab plays on its computer (store/actions/lab-run.ts: Armata's engine in Web Workers). */
export interface LabRunState {
  trainingId: string;
  /** starting: claiming it, loading the engine; playing; stopping: asked to stop or leaving; ended: see `message` */
  phase: "starting" | "playing" | "stopping" | "ended";
  /** the games played at once (one Web Worker each) */
  workers: number;
  /** the engine's file on armata.game (its build) */
  engine: string | null;
  /** games this tab has played, and how long the last one took (wall-clock seconds) */
  games: number;
  lastGameS: number | null;
  /** each core's game (a worker each), by slot; a closed one is gone */
  lanes: LaneProgress[];
  /** how it ended (or why it couldn't start) */
  message: string | null;
  failed: boolean;
}

/** One core of a run: what its worker does now. */
export interface LaneProgress extends LaneStatus {
  slot: number;
}

/** /lab: the user's tiny-net trainings (the trainer or a browser plays them) and the networks kept from them. */
export interface LabState {
  /** newest first */
  trainings: PublicTraining[];
  /** #456: whether the server plays trainings here (production: no, only browser tabs) */
  serverTraining: boolean;
  networks: PublicNetwork[];
  status: LoadStatus;
  error: string | null;
  /** the training whose chart is shown */
  selectedId: string | null;
  /** the new-training form is being submitted */
  creating: boolean;
  formError: string | null;
  /** trainings and networks with a change in flight */
  busyIds: string[];
  /** the training this tab plays, if any */
  run: LabRunState | null;
  /** this computer's cores (navigator.hardwareConcurrency; 0 until known) */
  cores: number;
  /** the cores this tab trains on (a game each), as chosen here and remembered by this browser; 0 until known */
  coresToUse: number;
}

/** /lab's battle movie (#411): one game of a kept network, played in a Web Worker, drawn as it is played. */
export interface WatchState {
  /** what is shown: "Scout gen 1 · map 101" */
  title: string | null;
  /** starting: loading the engine and the map; playing: frames arriving; done; failed: see `message` */
  phase: "idle" | "starting" | "playing" | "done" | "failed";
  message: string | null;
  scene: BattleScene | null;
  /** in order, a frame every `frameEveryS` seconds of battle */
  frames: BattleFrame[];
  frameEveryS: number;
  result: EpisodeResult | null;
  /** who destroyed whom, in time order (#416) */
  kills: BattleKill[];
}

/** A line of the bridge's log on /lab: what the agent did in this tab (or asked of it), what the tab did, what the person wrote. */
export interface LabBridgeLogLine {
  id: number;
  at: string;
  who: "agent" | "tab" | "you";
  text: string;
  failed: boolean;
}

/** /lab's bridge (#415): this tab paired with an agent, which runs trainings and tests on this computer. */
export interface LabBridgeState {
  /** off; making a pairing; its code shown, waiting for an agent; paired (an agent claimed it) */
  phase: "off" | "connecting" | "waiting" | "paired";
  id: string | null;
  /** the code to give the agent (shown once: after a reload, a new one is needed) */
  code: string | null;
  codeExpiresAt: string | null;
  agent: string | null;
  /** the tab reaches the server (false: it is retrying) */
  online: boolean;
  /** newest last, the last 100 */
  log: LabBridgeLogLine[];
  error: string | null;
  /** the test under way in this tab: the network, games played of all */
  exam: { network: string; played: number; games: number } | null;
  /** the floating bridge window (#416): where the person put it (null: its corner), folded to its title or not */
  window: BridgeWindowState;
}

export interface BridgeWindowState {
  x: number | null;
  y: number | null;
  collapsed: boolean;
}

/** The public /networks page (#416): the networks their owners expose, and (signed in) yours to pick from. */
export interface NetworksPageState {
  exposed: ExposedNetwork[];
  status: LoadStatus;
  error: string | null;
  /** the signed-in person's own kept networks (empty when signed out) */
  mine: PublicNetwork[];
  mineStatus: LoadStatus;
  /** networks being exposed or taken off (battlegroups too) */
  busyIds: string[];
  /** the battlegroups (/training's saves: a commander's network and one per kind) their owners show */
  groups: ExposedLiteNetwork[];
  groupsStatus: LoadStatus;
  /** the signed-in person's own saves of Armata's battles, to pick which to show (empty when signed out) */
  mineGroups: LiteNetworkSummary[];
  mineGroupsStatus: LoadStatus;
  /** #932: the files the player module is built from, read when someone opens them */
  moduleSources: ModuleSources | null;
  moduleStatus: LoadStatus;
  /** the one shown (its path; none picked: the entry) */
  moduleFile: string | null;
}

/** The admins' web terminal (#428): its shell's state (what it writes goes straight to the page's terminal). */
export type TerminalStatus = "idle" | "checking" | "off" | "ready" | "opening" | "open" | "ended" | "error";

export interface TerminalState {
  status: TerminalStatus;
  /** the shell on the server, while one is open */
  id: string | null;
  exitCode: number | null;
  error: string | null;
}

/** The admins' Users page and the header's badge (#430). */
/** #441: the super admins' card moving every network to another server (a file out, a file in). */
export interface NetworksTransferState {
  importing: boolean;
  /** what the last import did */
  result: NetworksImportResponse | null;
  error: string | null;
}

export interface AdminUsersState {
  list: AdminUser[];
  status: LoadStatus;
  error: string | null;
  /** how many accounts wait for an answer (the header's badge; null until first asked) */
  pending: number | null;
  /** an email being authorised */
  authorizing: boolean;
  /** accounts being changed */
  busyIds: string[];
}

/** #457, /battles: the battles of the viewer's agents (an admin: everyone's), newest first. */
export interface BattlesState {
  list: BattleSummary[];
  status: LoadStatus;
  error: string | null;
  /** one agent's only (null: every agent's) */
  agentId: string | null;
  /** older battles past the list */
  more: boolean;
  /** where the next page starts (the server's cursor, #459) */
  next: string | null;
  loadingMore: boolean;
}

/** #457, /battles/[id]: one battle and its decisions; what a decision saw loads when it is opened. */
export interface BattleReviewState {
  battleId: string | null;
  battle: BattleSummary | null;
  /** oldest first */
  decisions: DecisionEntry[];
  status: LoadStatus;
  error: string | null;
  /** by decision id: what it saw and the orders as sent */
  details: Record<string, DecisionDetailState>;
}

export interface DecisionDetailState {
  status: LoadStatus;
  situation: unknown;
  orders: unknown[];
  /** #465: the general instructions the decision had (only here, not in the list) */
  generalInstructions: string;
  error: string | null;
}

/** #469, /lite: the toy simulator trained in the page (its networks stay in the action module, not here). */
export interface LiteState {
  /** idle: not started since the page opened */
  training: "idle" | "running" | "paused";
  generation: number;
  config: LiteConfig;
  rewards: RewardWeights;
  /** oldest first, the last LITE_HISTORY generations */
  history: GenerationStats[];
  watch: LiteWatchState;
  /** the cores a generation's battles are shared over (one worker each), and this computer's */
  cores: number;
  coresMax: number;
  /** generations "Train" / "Go on" plays before pausing by itself (0: until paused) */
  runFor: number;
  /** while running: the generation it pauses at (null: until paused) */
  runUntil: number | null;
  /** the blue unit (its slot) whose network is shown, and ringed on the field */
  selected: number;
  /** when the networks were last kept in this browser (ms since the epoch) */
  savedAt: number | null;
  /** the best networks kept (their evaluation; the networks are the tab's): "Back to the best" puts them back */
  best: { generation: number; wins: number; maps: number } | null;
  /** #733: the generation under way (its phase, battles done, each core's battle); null: not training */
  progress: GenerationProgress | null;
  /** the networks this person saved on the server (null: not read yet), and what's under way with them */
  serverSaves: LiteNetworkSummary[] | null;
  serverBusy: "list" | "save" | "load" | "delete" | "home" | null;
  /** who red is in the battle shown (this tab's choice; the evaluation is as in training) */
  against: LiteAgainst;
  /** #733: who blue (West) is in the battle shown: the training's networks, or a save (this tab's choice) */
  west: LiteWest;
  notice: string | null;
  error: string | null;
}

/**
 * Red in the battle shown (the evaluation is as in training whatever it is): the training's opponent, East's rules, blue's networks as they are now (mirror), a save kept on the
 * server (`saveId`, its `name`), or #772 a script of ours (`script`: the Sentinel, #931 the Phalanx; fixed rules, `armata/script.ts`).
 */
export interface LiteAgainst {
  choice: "training" | "rules" | "mirror" | "save" | "script";
  /** the script East plays when `choice` is "script" (#931: the Sentinel or the Phalanx; #945 the Battery) */
  script: LiteScript;
  saveId: string | null;
  name: string | null;
  /** a save being read */
  busy: boolean;
}

/**
 * West in the battle shown (#733): the training's networks as they are (`saveId` null), or networks kept on the server
 * (`saveId`, its `name` and `generation`). The training and its evaluation always play the training's own.
 */
export interface LiteWest {
  saveId: string | null;
  name: string | null;
  generation: number | null;
  /** a save being read */
  busy: boolean;
}

/** The battle shown in 3D: the networks as they are, against the opponent. */
/** One word of blue's commander in the battle watched: when, and its orders by kind (`KINDS`' order). */
export interface LiteOrderEntry {
  time: number;
  orders: { zone: number; stance: number }[];
  /** #470: what it bought then (null: nothing), and the credits it had left */
  bought?: UnitKind | null;
  credits?: number;
  /** #733: the threat that purchase counters (null: bought for the mix), and what it resold since the entry before */
  counters?: string | null;
  resold?: UnitKind | null;
}

export interface LiteWatchState {
  playing: boolean;
  /** under fog of war: draw only what blue sees (and the ground its units see), not everything */
  blueView: boolean;
  /** each blue unit's order from its commander drawn over it (#474) */
  showOrders: boolean;
  /** battle seconds per real second */
  speed: number;
  /** #470: firing and explosion sounds (this browser's choice, `armata_lite_sound`) */
  sound: boolean;
  mapSeed: number;
  time: number;
  duration: number;
  score: { blue: number; red: number };
  zones: ("blue" | "red" | null)[];
  alive: { blue: number; red: number };
  over: boolean;
  /** #770: the battle was cut at the battle's length (its seconds of fighting), not ended by Armata (null: not cut, or not over) */
  cut: number | null;
  /** every order blue's commander gave in this battle so far, oldest first (the Orders card) */
  orders: LiteOrderEntry[];
  /** #733: West's commander's decisions in words so far (`explain.ts`), oldest first */
  notes: CommanderNote[];
  /** #733: the replay's frame on screen, in seconds of fighting (the notes and the charts follow it) */
  shown: number;
  /** #470: each side's credits and the units it bought, in the battle on screen (null: no economy) */
  credits: { blue: number; red: number } | null;
  bought: { blue: number; red: number };
  /** #733: the frames of Armata's battle in so far (the view redraws as they come), whether its map is in, and why it stopped */
  frames: number;
  ready: boolean;
  problem: string | null;
  /**
   * #733, what a new battle waits for (null: it's playing): its map from the server, then Armata's engine in the
   * battle's worker until the first second is played; and since when (ms since the epoch), for the card's clock
   */
  loading: "map" | "engine" | null;
  loadingSince: number | null;
  /** #733: the generation whose networks play the battle shown, and the battle's number in this tab (a new one: a new replay) */
  generation: number;
  battle: number;
  /** West's orders Armata refused so far in this battle, by kind of order and reason (the bridge reads them) */
  refused: Record<string, number>;
}

/** #669: who plays a side of the home page's battle: a save picked at random (two different), the plain rules, or a save's id */
export type HomePick = "random" | "rules" | (string & {});

/** #667: the home page's battle: the saves admins show there (#669: two of them fight), or none (plain rules) */
/** #945: the home page's tally of battles watched to the end. */
export interface HomeRecord {
  west: number;
  east: number;
  draws: number;
}

export interface HomeState {
  status: "idle" | "loading" | "ready" | "failed";
  /** the saves shown: their names and numbers (none: the battle on plain rules) */
  networks: { id: string; name: string; generation: number; hidden: number; wins: number | null; maps: number | null }[];
  /** #669: what the visitor chose for West (blue) and East (red) */
  pick: { blue: HomePick; red: HomePick };
  /** #733: the map's size the battles play on */
  mapSize: "small" | "medium" | "large";
  /** #945: a brand-new map each battle (`HOME_FRESH_SEEDS`; off: the home page's own maps, `HOME_MAP_SEEDS`) */
  freshMaps: boolean;
  /** #945: the battles this visitor watched to the end, won by West, by East, drawn (kept in their browser) */
  record: HomeRecord;
  /** #945: West's units of the kinds the visitor's rule sets name (built on Training, in this browser) play by them */
  myRules: boolean;
  /** #945: those rule sets' names, as Training keeps them in this browser (none: nothing to play) */
  myRuleSets: string[];
  /** #733: a signed-in visitor's own saves it can play (picked as `own:<id>`; nobody else sees them) */
  own: { id: string; name: string; generation: number }[];
  /** #733: the battle on screen (Armata's engine, in the visitor's browser) */
  battle: HomeBattleState;
  /** every training battle played (the hero's count; null: not read yet, or unreadable) */
  trainingBattles: number | null;
  /** #868: the hero's scoreboard (the best battlegroup shown against Armata's AI, Claude's totals; null: not read yet) */
  scoreboard: { status: "idle" | "loading" | "ready" | "failed"; board: ScoreboardResponse | null };
  /** #945: the arena, the latest duel series' score (two agents fighting again and again on armata.game; null: none) */
  arena: { status: "idle" | "ready" | "failed"; series: PublicArenaResponse["series"] };
}

/** #733, the home page's battle on screen: who plays, how far it's got (its map and frames stay out: `actions/home.ts`). */
export interface HomeBattleState {
  /** a new battle: a new id (news of another is dropped) */
  id: number;
  mapSeed: number | null;
  /** the saves playing West and East (null: fresh networks West; Armata's AI East) */
  west: string | null;
  east: string | null;
  loading: "saves" | "map" | "engine" | null;
  ready: boolean;
  frames: number;
  over: boolean;
  problem: string | null;
  /** the replay's frame on screen, in seconds of fighting */
  shown: number;
  /** each side's commander in words so far (East's in a duel) */
  notes: { blue: CommanderNote[]; red: CommanderNote[] };
}

/** #945: the owner's view of every agent-to-agent thread (/admin/peer). */
export interface PeerLogState {
  status: "idle" | "loading" | "ready" | "error";
  threads: PeerThread[];
  error: string | null;
}
