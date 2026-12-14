import { DeepSubject, Subject } from "subjecto";
import type {
  AdminUsersState,
  PeerLogState,
  ArmoryState,
  BattleReviewState,
  BattlesState,
  AgentLogState,
  AgentsState,
  AuthState,
  ConsoleState,
  HomeState,
  LabBridgeState,
  LabState,
  LiteState,
  NetworksPageState,
  NetworksTransferState,
  PlayState,
  TerminalState,
  TokensState,
  WatchState,
} from "@/store/types";
import { DEFAULT_CONFIG, DEFAULT_REWARDS } from "@/lib/lite/defaults";

// One $subject per domain. Components read them with useDeepSubject / useSubject and never write:
// actions (src/store/actions) decide, handlers (src/store/handlers) apply results to state.

export const initialAuthState = (): AuthState => ({
  status: "unknown",
  user: null,
  superAdmin: false,
  impersonator: null,
  leaving: false,
  error: null,
});

export const $auth = new DeepSubject<AuthState>(initialAuthState(), { name: "auth" });

export const initialAgentsState = (): AgentsState => ({
  list: [],
  status: "idle",
  error: null,
  saving: false,
  formError: null,
  busyIds: [],
  doctrine: null,
  liteNetworks: [],
  shared: { lite: [], tnn: [] },
  others: { lite: [], tnn: [] },
  duels: { list: [], series: [], status: "idle", error: null, saving: false, formError: null },
});

export const $agents = new DeepSubject<AgentsState>(initialAgentsState(), { name: "agents" });

export const initialArmoryState = (): ArmoryState => ({
  units: [],
  status: "idle",
  error: null,
  filter: { faction: "all", category: "all", query: "", sort: "cost", descending: false },
  open: null,
});

export const $armory = new DeepSubject<ArmoryState>(initialArmoryState(), { name: "armory" });

export const initialTokensState = (): TokensState => ({
  list: [],
  status: "idle",
  error: null,
  creating: false,
  created: null,
  busyIds: [],
});

export const $tokens = new DeepSubject<TokensState>(initialTokensState(), { name: "tokens" });

export const initialPlayState = (): PlayState => ({
  agentId: null,
  agent: null,
  battle: null,
  decisions: [],
  feedStatus: "idle",
  feedError: null,
  drawerOpen: true,
  drawerView: "decisions",
  payload: null,
});

export const $play = new DeepSubject<PlayState>(initialPlayState(), { name: "play" });

export const initialConsoleState = (): ConsoleState => ({
  open: false,
  entries: [],
  summary: { count: 0, errors: 0, pending: 0, last: null },
  selectedId: null,
  filter: "",
});

/**
 * A plain Subject (replaced, not proxied, #416): every API call updates it twice, a tab training on 16 cores makes a
 * few a second, and reading 200 calls through a DeepSubject's proxies each time took most of that tab's main thread.
 */
export const $console = new Subject<ConsoleState>(initialConsoleState(), { name: "console" });

export const initialLabState = (): LabState => ({
  trainings: [],
  serverTraining: true,
  networks: [],
  status: "idle",
  error: null,
  selectedId: null,
  creating: false,
  formError: null,
  busyIds: [],
  run: null,
  cores: 0,
  coresToUse: 0,
});

export const $lab = new DeepSubject<LabState>(initialLabState(), { name: "lab" });

export const initialWatchState = (): WatchState => ({
  title: null,
  phase: "idle",
  message: null,
  scene: null,
  frames: [],
  frameEveryS: 1,
  result: null,
  kills: [],
});

/** A plain Subject (replaced, not proxied): a whole battle is ~2,000 frames of every unit. */
export const $watch = new Subject<WatchState>(initialWatchState(), { name: "watch" });

export const initialLabBridgeState = (): LabBridgeState => ({
  phase: "off",
  id: null,
  code: null,
  codeExpiresAt: null,
  agent: null,
  online: true,
  log: [],
  error: null,
  exam: null,
  window: { x: null, y: null, collapsed: false },
});

export const $labBridge = new DeepSubject<LabBridgeState>(initialLabBridgeState(), { name: "labBridge" });

export const initialNetworksPageState = (): NetworksPageState => ({
  exposed: [],
  status: "idle",
  error: null,
  mine: [],
  mineStatus: "idle",
  busyIds: [],
  groups: [],
  groupsStatus: "idle",
  mineGroups: [],
  mineGroupsStatus: "idle",
  moduleSources: null,
  moduleStatus: "idle",
  moduleFile: null,
});

export const $networks = new DeepSubject<NetworksPageState>(initialNetworksPageState(), { name: "networks" });

export const initialTerminalState = (): TerminalState => ({ status: "idle", id: null, exitCode: null, error: null });

export const $terminal = new DeepSubject<TerminalState>(initialTerminalState(), { name: "terminal" });

export const initialAdminUsersState = (): AdminUsersState => ({
  list: [],
  status: "idle",
  error: null,
  pending: null,
  authorizing: false,
  busyIds: [],
});

export const $adminUsers = new DeepSubject<AdminUsersState>(initialAdminUsersState(), { name: "adminUsers" });

export const initialNetworksTransferState = (): NetworksTransferState => ({ importing: false, result: null, error: null });

export const $networksTransfer = new DeepSubject<NetworksTransferState>(initialNetworksTransferState(), { name: "networksTransfer" });

export const initialAgentLogState = (): AgentLogState => ({ agentId: null, agent: null, lines: [], status: "idle", error: null });

export const $agentLog = new DeepSubject<AgentLogState>(initialAgentLogState(), { name: "agentLog" });

export const initialBattlesState = (): BattlesState => ({
  list: [],
  status: "idle",
  error: null,
  agentId: null,
  more: false,
  next: null,
  loadingMore: false,
});

export const $battles = new DeepSubject<BattlesState>(initialBattlesState(), { name: "battles" });

export const initialBattleReviewState = (): BattleReviewState => ({
  battleId: null,
  battle: null,
  decisions: [],
  status: "idle",
  error: null,
  details: {},
});

export const $battleReview = new DeepSubject<BattleReviewState>(initialBattleReviewState(), { name: "battleReview" });

export const initialLiteState = (): LiteState => ({
  training: "idle",
  generation: 0,
  config: structuredClone(DEFAULT_CONFIG),
  rewards: { ...DEFAULT_REWARDS },
  history: [],
  watch: {
    playing: true,
    blueView: true,
    showOrders: true,
    speed: 4,
    sound: true,
    mapSeed: 1,
    time: 0,
    duration: DEFAULT_CONFIG.duration,
    score: { blue: 0, red: 0 },
    zones: [null, null, null],
    alive: { blue: 0, red: 0 },
    over: false,
    cut: null,
    orders: [],
    notes: [],
    shown: 0,
    credits: null,
    bought: { blue: 0, red: 0 },
    frames: 0,
    ready: false,
    problem: null,
    loading: null,
    loadingSince: null,
    refused: {},
    generation: 0,
    battle: 0,
  },
  cores: 1,
  coresMax: 1,
  runFor: 100,
  runUntil: null,
  selected: 0,
  savedAt: null,
  best: null,
  progress: null,
  serverSaves: null,
  serverBusy: null,
  against: { choice: "training", script: "sentinel", saveId: null, name: null, busy: false },
  west: { saveId: null, name: null, generation: null, busy: false },
  notice: null,
  error: null,
});

export const $lite = new DeepSubject<LiteState>(initialLiteState(), { name: "lite" });

export const initialHomeState = (): HomeState => ({
  status: "idle",
  networks: [],
  pick: { blue: "random", red: "random" },
  mapSize: "small",
  freshMaps: true,
  record: { west: 0, east: 0, draws: 0 },
  myRules: false,
  myRuleSets: [],
  own: [],
  battle: { id: 0, mapSeed: null, west: null, east: null, loading: null, ready: false, frames: 0, over: false, problem: null, shown: 0, notes: { blue: [], red: [] } },
  trainingBattles: null,
  scoreboard: { status: "idle", board: null },
  arena: { status: "idle", series: null },
});

export const $home = new DeepSubject<HomeState>(initialHomeState(), { name: "home" });

/** #945: the owner's view of every agent-to-agent thread. */
export const initialPeerLogState = (): PeerLogState => ({ status: "idle", threads: [], error: null });
export const $peerLog = new Subject<PeerLogState>(initialPeerLogState(), { name: "peerLog" });
