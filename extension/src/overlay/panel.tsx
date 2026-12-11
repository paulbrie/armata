import { useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { useDeepSubject } from "subjecto/react";
import { format, parseISO } from "date-fns";
import type { AgentMessage, AgentStatus, DecisionEntry, OrderOutcome, PublicAgent } from "@/schemas/entities/agent";
import { GENERAL_INSTRUCTIONS_MAX_CHARS, MESSAGE_MAX_CHARS } from "@/schemas/entities/agent";
import { $commander } from "../store/subjects";
import {
  checkSignIn,
  placePanel,
  saveGeneralInstructions,
  saveToken,
  selectAgent,
  sendInstruction,
  setCollapsed,
  showTab,
  signOut,
  switchSide,
  toggleVisible,
} from "../store/actions";
import { PANEL_TABS } from "../store/handlers";
import { commandEntries, type CommandTag } from "../store/command";
import { placeLabel } from "../store/place";
import type { PanelTab } from "../store/types";
import { fitFrame, movedFrame, resizedFrame, type PanelFrame, type Viewport } from "../store/frame";
import { onPanelKey } from "./keyboard";
import { Army } from "./army";
import { Battle } from "./battle";

/** Examples for an empty chat: a click puts one in the box. */
const SUGGESTIONS = ["Focus the enemy coming from the left lane", "Hold the nearest objective, don't push", "Fall back and regroup at our entry", "Buy anti-tank"];

/** #463: what kind of commander an agent has, in the picker; only a Claude one reads the chat */
const COMMANDER_LABEL: Record<PublicAgent["commander"], string> = { claude: "Claude", tnn: "tiny net", lite: "Training network", scripted: "scripted" };

const STATUS_LABEL: Record<AgentStatus, string> = {
  offline: "offline (worker not running)",
  waiting: "waiting to be seated",
  seated: "seated",
  playing: "playing",
  error: "error",
};

/**
 * The Commander panel over the game: the chat with your AI. Renders from $commander only. `onReady` is called
 * once it is mounted and subscribed: subjecto's hooks miss a change made between a component's first render
 * and its subscription, so the content script changes nothing before then.
 */
export function Overlay({ root, onReady }: { root: ShadowRoot; onReady?: () => void }) {
  const [visible] = useDeepSubject($commander, "visible");
  const [collapsed] = useDeepSubject($commander, "collapsed");
  const [side] = useDeepSubject($commander, "side");
  const [frame] = useDeepSubject($commander, "frame");
  const viewport = useViewport();
  // #918: the frame while a drag is under way (stored when it ends)
  const [draft, setDraft] = useState<PanelFrame | null>(null);
  // after the hooks above (and the children's) have subscribed: effects run in that order
  useEffect(() => onReady?.(), [onReady]);
  if (!visible) return null;

  const shown = draft ?? (frame ? fitFrame(frame, viewport) : null);
  /** #918: a drag on the head moves the panel, one on its corner grip resizes it; kept where it is let go. */
  const gesture = (kind: "move" | "resize") => (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    if (kind === "move" && (event.target as Element).closest("button, select, input, textarea, a")) return;
    const rect = event.currentTarget.closest(".panel")?.getBoundingClientRect();
    if (!rect) return;
    const start: PanelFrame = shown ?? { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
    const handle = event.currentTarget;
    const from = { x: event.clientX, y: event.clientY };
    handle.setPointerCapture(event.pointerId);
    event.preventDefault();
    let last = start;
    let moved = false;
    const onMove = (next: PointerEvent) => {
      const dx = next.clientX - from.x;
      const dy = next.clientY - from.y;
      if (!moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      moved = true;
      const now = { width: window.innerWidth, height: window.innerHeight };
      last = kind === "move" ? movedFrame(start, dx, dy, now) : resizedFrame(start, dx, dy, now);
      setDraft(last);
    };
    const onEnd = () => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onEnd);
      handle.removeEventListener("pointercancel", onEnd);
      if (moved) void placePanel(last);
      setDraft(null);
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onEnd);
    handle.addEventListener("pointercancel", onEnd);
  };

  const place: CSSProperties | undefined = shown ? { left: shown.x, top: shown.y, right: "auto", bottom: "auto" } : undefined;
  return (
    <div className={`root ${side}${shown ? " framed" : ""}${draft ? " dragging" : ""}`} style={place}>
      {collapsed ? (
        <Pill />
      ) : (
        <Panel root={root} frame={shown} onMove={gesture("move")} onResize={gesture("resize")} />
      )}
    </div>
  );
}

/** The window's size, followed (a moved panel is fitted back in when the window shrinks). */
function useViewport(): Viewport {
  const read = () => ({ width: window.innerWidth, height: window.innerHeight });
  const [viewport, setViewport] = useState<Viewport>(read);
  useEffect(() => {
    const onResize = () => setViewport(read());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return viewport;
}

function Pill() {
  const [agent] = useDeepSubject($commander, "agent");
  const [unread] = useDeepSubject($commander, "unread");
  return (
    <button type="button" className="pill" aria-expanded={false} onClick={() => void setCollapsed(false)} data-testid="commander-pill">
      <span className={`dot ${agent?.status ?? ""}`} aria-hidden />
      <span>Commander{agent ? ` · ${agent.name}` : ""}</span>
      {unread > 0 && (
        <span className="badge">
          {unread}
          <span className="sr-only"> new answers</span>
        </span>
      )}
    </button>
  );
}

type Gesture = (event: ReactPointerEvent<HTMLElement>) => void;

function Panel({ root, frame, onMove, onResize }: { root: ShadowRoot; frame: PanelFrame | null; onMove: Gesture; onResize: Gesture }) {
  const [auth] = useDeepSubject($commander, "auth");
  const [agents] = useDeepSubject($commander, "agents");
  const [side] = useDeepSubject($commander, "side");
  const [place] = useDeepSubject($commander, "place");
  const [feedError] = useDeepSubject($commander, "feedError");

  return (
    <section
      className="panel"
      aria-label="Armata Commander"
      data-testid="commander-panel"
      style={frame ? { width: frame.width, height: frame.height, maxHeight: "none" } : undefined}
    >
      <header
        className="header"
        title={frame ? "Drag to move it · double-click: back in its corner" : "Drag to move it anywhere"}
        onPointerDown={onMove}
        onDoubleClick={(event) => {
          if (frame && !(event.target as Element).closest("button, select")) void placePanel(null);
        }}
      >
        <span className="title">Commander</span>
        <AgentPicker />
        <button
          type="button"
          className="icon"
          title={frame ? "Back in its corner" : `Move to the ${side === "right" ? "left" : "right"}`}
          aria-label={frame ? "Put the panel back in its corner" : "Move the panel to the other side"}
          onClick={() => void switchSide()}
        >
          ⇄
        </button>
        <button type="button" className="icon" title="Fold" aria-label="Fold the panel" aria-expanded onClick={() => void setCollapsed(true)}>
          ▾
        </button>
        <button type="button" className="icon" title="Hide (the toolbar icon shows it again)" aria-label="Hide the panel" onClick={() => void toggleVisible(false)}>
          ×
        </button>
      </header>
      {auth === "signedIn" && <Scope />}
      {auth !== "signedIn" ? (
        <TokenForm />
      ) : agents.length === 0 && feedError ? (
        <div className="form" data-testid="commander-agents-failed">
          <p className="error" role="alert">
            Your AIs couldn&apos;t be read: {feedError}
          </p>
          <p className="hint">Trying again every few seconds.</p>
        </div>
      ) : agents.length === 0 && place ? (
        <div className="form" data-testid="commander-none-here">
          <p>None of your AIs is in {placeLabel(place)} yet.</p>
          <p className="hint">Seat one in the room&apos;s lobby: it shows here within seconds, once its agent worker has taken the seat.</p>
          <a href={`${__APP_URL__}/agents`} target="_blank" rel="noreferrer">
            Your AIs, on the Agents page
          </a>
        </div>
      ) : agents.length === 0 ? (
        <div className="form">
          <p>No AI connected to your account yet.</p>
          <a href={`${__APP_URL__}/agents`} target="_blank" rel="noreferrer">
            Connect one on the Agents page
          </a>
        </div>
      ) : (
        <>
          <Latest />
          <Tabs root={root} />
        </>
      )}
      {auth === "signedIn" && <Footer />}
      {/* #918: drag to resize (the head moves it) */}
      <div className="grip" aria-hidden title="Drag to resize" onPointerDown={onResize} data-testid="commander-grip" />
    </section>
  );
}

function AgentPicker() {
  const [agents] = useDeepSubject($commander, "agents");
  const [agent] = useDeepSubject($commander, "agent");
  const id = useId();
  if (!agent) return <span className="agent" />;
  return (
    <span className="agent">
      <span className={`dot ${agent.status}`} title={STATUS_LABEL[agent.status]} aria-hidden />
      {agents.length > 1 ? (
        <>
          <label htmlFor={id} className="sr-only">
            AI
          </label>
          <select id={id} value={agent.id} onChange={(event) => void selectAgent(event.target.value)} data-testid="commander-agent">
            {agents.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} · {COMMANDER_LABEL[item.commander]}
              </option>
            ))}
          </select>
        </>
      ) : (
        <span className="agent-name">
          {agent.name} · {COMMANDER_LABEL[agent.commander]}
        </span>
      )}
      <span className="sr-only">: {STATUS_LABEL[agent.status]}</span>
    </span>
  );
}

/** #463: whose AIs the panel lists: the game the tab shows, or all of yours on the game's other pages. */
function Scope() {
  const [place] = useDeepSubject($commander, "place");
  const [agents] = useDeepSubject($commander, "agents");
  return (
    <p className="scope" data-testid="commander-scope">
      {place
        ? `Your AIs in ${placeLabel(place)}${agents.length ? ` (${agents.length})` : ""}`
        : "All your AIs: open a room or a battle to see only the AIs in it"}
    </p>
  );
}

const clock = (seconds: number) => {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};

function Latest() {
  const [agent] = useDeepSubject($commander, "agent");
  const [battle] = useDeepSubject($commander, "battle");
  const [latest] = useDeepSubject($commander, "latest");
  const [feedError] = useDeepSubject($commander, "feedError");
  if (!agent) return null;
  const playing = agent.status === "playing" && battle?.status === "running";
  const admitted = latest?.outcomes.filter((outcome) => outcome.status === "admitted").length ?? 0;
  return (
    <>
      {feedError && <p className="notice">{feedError}</p>}
      <div className="latest" data-testid="commander-latest">
        <div className="meta">
          {/* the agent's own line while it plays: it says what keeps it from deciding, when something does (#449) */}
          {playing ? (agent.status === "playing" && agent.statusDetail) || `Playing ${battle.side} in room ${battle.room}` : agent.statusDetail ?? STATUS_LABEL[agent.status]}
          {playing && latest?.snapshot && ` · ${clock(latest.snapshot.timeS)}`}
          {playing && latest && ` · ${admitted}/${latest.outcomes.length} orders`}
        </div>
        {playing && latest && <div className="rationale">{latest.error ?? latest.rationale}</div>}
      </div>
    </>
  );
}

function lineMeta(message: AgentMessage): string {
  const at = format(parseISO(message.createdAt), "HH:mm");
  if (message.author === "agent") return at;
  if (message.decisionId !== null) return `${at} · seen ✓`;
  return message.battleId === null ? `${at} · for its next battle` : `${at} · sent`;
}

function Thread() {
  const [messages] = useDeepSubject($commander, "messages");
  const [agent] = useDeepSubject($commander, "agent");
  const list = useRef<HTMLOListElement>(null);

  useEffect(() => {
    const element = list.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [messages.length]);

  if (messages.length === 0) {
    return (
      <div className="thread">
        <div className="empty">
          <span>Tell {agent?.name ?? "your AI"} what to do. It reads it within seconds while it plays, answers, and keeps to it until you say otherwise.</span>
          <div className="chips">
            {SUGGESTIONS.map((text) => (
              <button key={text} type="button" className="chip" onClick={() => fillComposer(text)}>
                {text}
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }
  return (
    <ol className="thread" ref={list} aria-label="Chat with your AI" aria-live="polite" data-testid="commander-thread">
      {messages.map((message) => (
        <li key={message.id} className={`line ${message.author}`} data-author={message.author}>
          <span className="sr-only">{message.author === "user" ? "You" : agent?.name ?? "AI"}: </span>
          <span className="bubble">{message.body}</span>
          <span className="meta">{lineMeta(message)}</span>
        </li>
      ))}
    </ol>
  );
}

// the suggestion chips write into the composer: a tiny channel, so the draft stays the composer's own state
let fill: ((text: string) => void) | null = null;
const fillComposer = (text: string) => fill?.(text);
// Enter in the composer sends: the panel's key handler (Tabs) calls it
let composer: { box: HTMLTextAreaElement | null; submit: () => void } | null = null;

function Composer() {
  const [sending] = useDeepSubject($commander, "sending");
  const [sendError] = useDeepSubject($commander, "sendError");
  const [draft, setDraft] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  const id = useId();

  const submit = async () => {
    if (await sendInstruction(draft)) setDraft("");
  };
  const submitRef = useRef(submit);
  useEffect(() => {
    submitRef.current = submit;
  });

  useEffect(() => {
    fill = (text) => {
      setDraft(text);
      box.current?.focus();
    };
    composer = { box: box.current, submit: () => void submitRef.current() };
    return () => {
      fill = null;
      composer = null;
    };
  }, []);

  return (
    <>
      <form
        className="composer"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <label htmlFor={id} className="sr-only">
          Instruction
        </label>
        <textarea
          id={id}
          ref={box}
          rows={1}
          maxLength={MESSAGE_MAX_CHARS}
          placeholder="e.g. In 2v2, focus red-2"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          data-testid="commander-input"
        />
        <button type="submit" className="primary" disabled={sending || !draft.trim()}>
          {sending ? "…" : "Send"}
        </button>
      </form>
      {sendError && (
        <p className="error" role="alert">
          {sendError}
        </p>
      )}
    </>
  );
}

// #768: "decisions" (the stored tab's name) is the Command tab
const TAB_LABEL: Record<PanelTab, string> = { chat: "Chat", decisions: "Command", orders: "Orders", battle: "Battle", army: "Army", general: "General" };

/** What a commander that isn't Claude is, in words ("lite": a network saved from Training, #767). */
const playsWhat = (agent: PublicAgent) => (agent.commander === "tnn" ? "a tiny net" : agent.commander === "lite" ? "a training network" : "the scripted AI");

/** #463: the composer for a Claude AI; the others don't read instructions, and the panel says so. */
function ChatBox() {
  const [agent] = useDeepSubject($commander, "agent");
  if (agent && agent.commander !== "claude") {
    return (
      <p className="notice" data-testid="commander-no-chat">
        {agent.name} is {playsWhat(agent)}: it doesn&apos;t read instructions. Pick a Claude AI
        above to talk to it.
      </p>
    );
  }
  return <Composer />;
}

const TAG_LABEL: Record<CommandTag, string> = {
  zone: "move",
  stance: "stance",
  buy: "buy",
  counter: "counter",
  resell: "resell",
  says: "says",
  error: "error",
  admitted: "order ✓",
  refused: "refused",
  unsent: "unsent",
};

/**
 * #768, the commander's chain of command in words, newest first, as /lite's Commander card writes it: each decision's
 * time, then what it changed (a lite network's notes: a kind moved, a stance, a purchase, a resale, and because of
 * what), or what it said and the orders it sent with the game's answer; its plan and its "why" folded underneath.
 */
function Command() {
  const [decisions] = useDeepSubject($commander, "decisions");
  const [battle] = useDeepSubject($commander, "battle");
  const entries = commandEntries(decisions);
  if (entries.length === 0) {
    return (
      <div className="thread">
        <div className="empty">
          {battle ? "No decision yet in this battle." : "No battle yet. When the AI plays, each decision shows here: what it changed, why, and its orders."}
        </div>
      </div>
    );
  }
  return (
    <ol className="thread command" aria-label="The commander's decisions this battle, newest first" data-testid="commander-decisions">
      {entries.map((entry) => (
        <li key={entry.key} className="entry">
          <span className="time">{entry.time}</span>
          <div className="body">
            <ul>
              {entry.lines.map((line, index) => (
                <li key={index} className="note">
                  <span>
                    <span className={`chip-tag ${line.tag}`}>{TAG_LABEL[line.tag]}</span>
                    {line.text}
                  </span>
                  {line.reasons.length > 0 && (
                    <span className="because">
                      {line.tag === "zone" || line.tag === "stance" || line.tag === "buy" || line.tag === "counter" || line.tag === "resell" ? "because " : ""}
                      {line.reasons.join("; ")}
                    </span>
                  )}
                </li>
              ))}
            </ul>
            {entry.why && (
              <details>
                <summary>Why these choices</summary>
                <p className="prose">{entry.why}</p>
              </details>
            )}
            {entry.plan && (
              <details>
                <summary>Plan</summary>
                <p className="prose">{entry.plan}</p>
              </details>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

/**
 * The chat, the orders the AI sent, its general instructions. Keys never reach React here (keyboard.ts stops
 * them for the game's sake), so the panel's shortcuts are handled in one place: Escape folds, Enter in the
 * composer sends, the arrow keys move between the tabs.
 */
function Tabs({ root }: { root: ShadowRoot }) {
  const [tab] = useDeepSubject($commander, "tab");
  const ids = useId();
  const tabId = (name: PanelTab) => `${ids}-tab-${name}`;
  const panelId = `${ids}-panel`;

  useEffect(() => {
    onPanelKey((event) => {
      const active = root.activeElement;
      if (event.key === "Escape") {
        void setCollapsed(true);
        return;
      }
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing && composer && active === composer.box) {
        event.preventDefault();
        composer.submit();
        return;
      }
      if ((event.key === "ArrowRight" || event.key === "ArrowLeft") && active?.getAttribute("role") === "tab") {
        event.preventDefault();
        const current = PANEL_TABS.indexOf($commander.getValue().tab);
        const next = PANEL_TABS[(current + (event.key === "ArrowRight" ? 1 : PANEL_TABS.length - 1)) % PANEL_TABS.length]!;
        void showTab(next);
        // the tab buttons stay mounted: focus follows the selection
        requestAnimationFrame(() => (root.getElementById(tabId(next)) as HTMLElement | null)?.focus());
      }
    });
    return () => onPanelKey(null);
    // tabId only depends on the stable useId
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root]);

  return (
    <>
      <div className="tabs" role="tablist" aria-label="Commander views">
        {PANEL_TABS.map((name) => (
          <button
            key={name}
            id={tabId(name)}
            type="button"
            role="tab"
            aria-selected={tab === name}
            aria-controls={panelId}
            tabIndex={tab === name ? 0 : -1}
            className="tab"
            onClick={() => void showTab(name)}
            data-testid={`commander-tab-${name}`}
          >
            {TAB_LABEL[name]}
          </button>
        ))}
      </div>
      <div className="tabpanel" id={panelId} role="tabpanel" aria-labelledby={tabId(tab)}>
        {tab === "chat" ? (
          <>
            <Thread />
            <ChatBox />
          </>
        ) : tab === "decisions" ? (
          <Command />
        ) : tab === "orders" ? (
          <Orders />
        ) : tab === "battle" ? (
          <Battle />
        ) : tab === "army" ? (
          <Army />
        ) : (
          <General />
        )}
      </div>
    </>
  );
}

const MARK: Record<OrderOutcome["status"], string> = { admitted: "✓", refused: "✗", unsent: "–" };

/** Every order the AI sent this battle, newest first, as the game answered it. */
function Orders() {
  const [decisions] = useDeepSubject($commander, "decisions");
  const [battle] = useDeepSubject($commander, "battle");
  const sent = decisions.filter((decision) => decision.outcomes.length > 0 || decision.error);
  if (sent.length === 0) {
    return (
      <div className="thread">
        <div className="empty">
          {battle ? "No orders yet in this battle." : "No battle yet. When the AI plays, every order it sends shows here, with the game's answer."}
        </div>
      </div>
    );
  }
  const total = sent.reduce((sum, decision) => sum + decision.outcomes.length, 0);
  const admitted = sent.reduce((sum, decision) => sum + decision.outcomes.filter((outcome) => outcome.status === "admitted").length, 0);
  return (
    <div className="thread orders" data-testid="commander-orders">
      <p className="summary">
        {total} orders this battle, {admitted} admitted
      </p>
      <ol aria-label="Orders sent this battle, newest first">
        {[...sent].reverse().map((decision) => (
          <OrderGroup key={decision.id} decision={decision} />
        ))}
      </ol>
    </div>
  );
}

function OrderGroup({ decision }: { decision: DecisionEntry }) {
  const admitted = decision.outcomes.filter((outcome) => outcome.status === "admitted").length;
  return (
    <li className="group">
      <div className="meta">
        {decision.snapshot ? clock(decision.snapshot.timeS) : `tick ${decision.tick}`}
        {decision.snapshot && ` · ${decision.snapshot.phase}`}
        {decision.outcomes.length > 0 && ` · ${admitted}/${decision.outcomes.length} admitted`}
      </div>
      {decision.error && <div className="order refused">{decision.error}</div>}
      <ul>
        {decision.outcomes.map((outcome, index) => (
          <li key={index} className={`order ${outcome.status}`} data-status={outcome.status}>
            <span className="mark" aria-hidden>
              {MARK[outcome.status]}
            </span>
            <span className="sr-only">{outcome.status}: </span>
            <span>
              {outcome.label}
              {outcome.error && <span className="why"> ({outcome.error})</span>}
              {outcome.refusedUnits.length > 0 && <span className="units">refused by {outcome.refusedUnits.join("; ")}</span>}
            </span>
          </li>
        ))}
      </ul>
    </li>
  );
}

/** The agent's general instructions: standing orders for every battle. */
function General() {
  const [agent] = useDeepSubject($commander, "agent");
  if (!agent) return null;
  // a fresh form whenever the saved text changes (here or elsewhere): the draft starts from it
  return <GeneralForm key={`${agent.id}:${agent.generalInstructions}`} agent={agent} />;
}

function GeneralForm({ agent }: { agent: PublicAgent }) {
  const [saving] = useDeepSubject($commander, "savingGeneral");
  const [error] = useDeepSubject($commander, "generalError");
  const [savedAt] = useDeepSubject($commander, "generalSavedAt");
  const [draft, setDraft] = useState(agent.generalInstructions);
  const id = useId();
  const changed = draft.trim() !== agent.generalInstructions;
  return (
    <form
      className="form general"
      onSubmit={(event) => {
        event.preventDefault();
        void saveGeneralInstructions(draft);
      }}
    >
      <label htmlFor={id}>Standing orders for every battle</label>
      <p>
        {agent.commander === "claude"
          ? `${agent.name} reads them with each decision. An instruction in the chat overrides them for the moment.`
          : `Only a Claude commander reads them: ${agent.name} plays ${playsWhat(agent)} (change it on the Agents page).`}
      </p>
      <textarea
        id={id}
        rows={5}
        maxLength={GENERAL_INSTRUCTIONS_MAX_CHARS}
        placeholder="e.g. Prefer helicopters to move troops quickly in the field"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        data-testid="commander-general"
      />
      <div className="row">
        <button type="submit" className="primary" disabled={saving || !changed}>
          {saving ? "Saving…" : "Save"}
        </button>
        <span className="count">
          {draft.length.toLocaleString("en")}/{GENERAL_INSTRUCTIONS_MAX_CHARS.toLocaleString("en")}
        </span>
      </div>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : (
        savedAt &&
        !changed && (
          <p className="saved" role="status">
            Saved: a battle under way reads them within seconds.
          </p>
        )
      )}
    </form>
  );
}

function TokenForm() {
  const [auth] = useDeepSubject($commander, "auth");
  const [authError] = useDeepSubject($commander, "authError");
  const [value, setValue] = useState("");
  const id = useId();
  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault();
        void saveToken(value).then((ok) => ok && setValue(""));
      }}
    >
      <p>
        Sign in with an extension token: create one on the{" "}
        <a href={`${__APP_URL__}/agents`} target="_blank" rel="noreferrer">
          Agents page of {APP_HOST}
        </a>{" "}
        (Browser extension) and paste it here. This extension shows that server&apos;s AIs only.
      </p>
      <label htmlFor={id} className="sr-only">
        Extension token
      </label>
      <input
        id={id}
        type="password"
        autoComplete="off"
        spellCheck={false}
        placeholder="armata_ext_…"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        data-testid="commander-token"
      />
      {authError && (
        <p className="error" role="alert">
          {authError}
        </p>
      )}
      <div>
        <button type="submit" className="primary" disabled={auth === "checking" || !value.trim()}>
          {auth === "checking" ? "Checking…" : "Sign in"}
        </button>{" "}
        {authError && !value && (
          <button type="button" className="chip" onClick={() => void checkSignIn()}>
            Retry
          </button>
        )}
      </div>
    </form>
  );
}

/** The app this build talks to (baked in at build time, one per server: #452). */
const APP_HOST = new URL(__APP_URL__).host;

function Footer() {
  const [email] = useDeepSubject($commander, "email");
  return (
    <div className="footer">
      <span title={`Signed in on ${__APP_URL__}`}>
        {email} · {APP_HOST}
      </span>
      <button type="button" onClick={() => void signOut()}>
        Sign out
      </button>
    </div>
  );
}
