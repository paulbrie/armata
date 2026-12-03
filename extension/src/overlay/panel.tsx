import { useEffect, useId, useRef, useState } from "react";
import { useDeepSubject } from "subjecto/react";
import { format, parseISO } from "date-fns";
import type { AgentMessage, AgentStatus } from "@/schemas/entities/agent";
import { MESSAGE_MAX_CHARS } from "@/schemas/entities/agent";
import { $commander } from "../store/subjects";
import { saveToken, selectAgent, sendInstruction, setCollapsed, signOut, switchSide, toggleVisible, checkSignIn } from "../store/actions";
import { onPanelKey } from "./keyboard";

/** Examples for an empty chat: a click puts one in the box. */
const SUGGESTIONS = ["Focus the enemy coming from the left lane", "Hold the nearest objective, don't push", "Fall back and regroup at our entry", "Buy anti-tank"];

const STATUS_LABEL: Record<AgentStatus, string> = {
  offline: "offline (worker not running)",
  waiting: "waiting to be seated",
  seated: "seated",
  playing: "playing",
  error: "error",
};

/** The Commander panel over the game: the chat with your AI. Renders from $commander only. */
export function Overlay({ root }: { root: ShadowRoot }) {
  const [visible] = useDeepSubject($commander, "visible");
  const [collapsed] = useDeepSubject($commander, "collapsed");
  const [side] = useDeepSubject($commander, "side");
  if (!visible) return null;
  return <div className={`root ${side}`}>{collapsed ? <Pill /> : <Panel root={root} />}</div>;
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

function Panel({ root }: { root: ShadowRoot }) {
  const [auth] = useDeepSubject($commander, "auth");
  const [agents] = useDeepSubject($commander, "agents");
  const [side] = useDeepSubject($commander, "side");

  return (
    <section className="panel" aria-label="Armata Commander" data-testid="commander-panel">
      <header className="header">
        <span className="title">Commander</span>
        <AgentPicker />
        <button type="button" className="icon" title={`Move to the ${side === "right" ? "left" : "right"}`} aria-label="Move the panel to the other side" onClick={() => void switchSide()}>
          ⇄
        </button>
        <button type="button" className="icon" title="Fold" aria-label="Fold the panel" aria-expanded onClick={() => void setCollapsed(true)}>
          ▾
        </button>
        <button type="button" className="icon" title="Hide (the toolbar icon shows it again)" aria-label="Hide the panel" onClick={() => void toggleVisible(false)}>
          ×
        </button>
      </header>
      {auth !== "signedIn" ? (
        <TokenForm />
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
          <Thread />
          <Composer root={root} />
        </>
      )}
      {auth === "signedIn" && <Footer />}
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
          <select id={id} value={agent.id} onChange={(event) => void selectAgent(event.target.value)}>
            {agents.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </>
      ) : (
        <span className="agent-name">{agent.name}</span>
      )}
      <span className="sr-only">: {STATUS_LABEL[agent.status]}</span>
    </span>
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
          {playing ? `Playing ${battle.side} in room ${battle.room}` : agent.statusDetail ?? STATUS_LABEL[agent.status]}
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

function Composer({ root }: { root: ShadowRoot }) {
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
    // keys never reach React here (keyboard.ts stops them for the game's sake): Enter sends, Escape folds
    onPanelKey((event) => {
      if (event.key === "Escape") {
        void setCollapsed(true);
        return;
      }
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing && root.activeElement === box.current) {
        event.preventDefault();
        void submitRef.current();
      }
    });
    return () => {
      fill = null;
      onPanelKey(null);
    };
  }, [root]);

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
          Agents page
        </a>{" "}
        (Browser extension) and paste it here.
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

function Footer() {
  const [email] = useDeepSubject($commander, "email");
  return (
    <div className="footer">
      <span>{email}</span>
      <button type="button" onClick={() => void signOut()}>
        Sign out
      </button>
    </div>
  );
}
