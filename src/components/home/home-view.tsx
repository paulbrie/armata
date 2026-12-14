import type { CSSProperties, ReactNode } from "react";
import Link from "next/link";
import { Download } from "lucide-react";
import { withBasePath } from "@/lib/base-path";
import { EXTENSION_ZIP_PATH } from "@/lib/extension";
import { HomeBattle } from "@/components/home/home-battle";
import { ArenaBoard } from "@/components/home/arena-board";
import { TrainingBattlesCount } from "@/components/home/training-battles-count";
import { Scoreboard } from "@/components/home/scoreboard";
import { ArenaPanel } from "@/components/home/arena-panel";

/**
 * The home page (#429): this app as an arena for measuring small intelligence against large in Armata's battles,
 * in armata.game's own look: dark navy glass, a cyan accent and red for the enemy, tall condensed capitals with wide
 * tracking, monospace text, panels with corner brackets, a slanted call to action. One layout for every screen
 * (the battle goes under the text on narrow ones). Static; in the browser the hero plays a battle (#584) and the board
 * loads its data. #868: the hero's right side is a scoreboard, small against large in measured numbers (under the text
 * on narrow screens). The Commander
 * extension downloads from here (#447).
 */

const SLANT: CSSProperties = { clipPath: "polygon(14px 0, 100% 0, calc(100% - 14px) 100%, 0 100%)" };
const FOCUS = "focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-4 focus-visible:outline-[#73dbff]";
const DISPLAY = "font-[family-name:var(--font-display)] uppercase";

function Eyebrow({ children }: { children: ReactNode }) {
  return <p className="text-xs tracking-[0.22em] text-[#73dbff] uppercase">{children}</p>;
}

/** A panel with the game's corner brackets (top left, bottom right). */
function Bracketed({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`relative border border-[#73dbff]/30 bg-[#050f17]/85 p-5 sm:p-6 ${className}`}>
      <span aria-hidden className="absolute -top-px -left-px size-3 border-t-2 border-l-2 border-[#73dbff]" />
      <span aria-hidden className="absolute -right-px -bottom-px size-3 border-r-2 border-b-2 border-[#73dbff]" />
      {children}
    </div>
  );
}

/** A section's title with the thin accent rule above it. */
function RuleTitle({ children, as: Tag = "h3" }: { children: ReactNode; as?: "h2" | "h3" }) {
  return (
    <Tag className="flex flex-col gap-3 text-sm font-semibold tracking-[0.16em] text-[#e6f5ff] uppercase">
      <span aria-hidden className="h-px w-10 bg-[#73dbff]" />
      {children}
    </Tag>
  );
}

const CONTENDERS: { name: string; status: "live" | "experiment" | "next"; size: string; body: string }[] = [
  {
    name: "A single tiny net",
    status: "live",
    size: "≈250–370 weights",
    body: "One small network reads a few dozen numbers off its side's view (the armies seen, the objectives, the credits) and decides what to buy and where to send it. Trained by evolution, on the players' own computers.",
  },
  {
    name: "Layered tiny nets",
    status: "experiment",
    size: "a few nets of a few dozen weights",
    body: "A team of tiny nets with one job each (scouts, armour, infantry, fires, air defence, supply), or a net steering a hand-written playbook. Do small specialists beat one generalist?",
  },
  {
    name: "Leading models",
    status: "live",
    size: "frontier scale",
    body: "Claude commands a side: the battle's brief and a written doctrine once, then the situation every few seconds, and orders back. A person can give it instructions mid-battle.",
  },
  {
    name: "Trained open models",
    status: "next",
    size: "open weights",
    body: "Open models fine-tuned on the battles played here: every decision any commander makes is kept, as the situation it saw, the orders it gave and what came of them.",
  },
];

const STATUS: Record<(typeof CONTENDERS)[number]["status"], { label: string; className: string }> = {
  live: { label: "Playing", className: "border-[#8cf29e]/50 text-[#8cf29e]" },
  experiment: { label: "Experiment", className: "border-[#ffcc66]/50 text-[#ffcc66]" },
  next: { label: "Next", className: "border-[#a9b0bb]/50 text-[#a9b0bb]" },
};

const BATTLEFIELD: { title: string; body: string }[] = [
  { title: "Fog of war", body: "A commander sees only what its units see. The rest is contacts, noises and memory." },
  { title: "Real physics", body: "Every shell, missile and bullet flies. Cover, buildings and range decide who hits whom." },
  { title: "Combined arms", body: "Infantry, armour, artillery, air defence, helicopters and jets, bought with a budget." },
  { title: "Real time", body: "The battle doesn't wait. A slow thought is a lost objective." },
];

const SCORING: { step: string; title: string; body: string }[] = [
  {
    step: "01",
    title: "The same battles",
    body: "Generated maps, picked by seed: towns, rivers and tree lines. Networks are judged on maps they never trained on.",
  },
  {
    step: "02",
    title: "The same enemy",
    body: "Armata's own built-in AI at its hard level, or another contender in a duel. Same rules, same budget, same clock.",
  },
  {
    step: "03",
    title: "One record",
    body: "Games won and lost, and the points' lead. Set it beside the commander's size: how much mind does a battle take?",
  },
];

export function HomeView() {
  return (
    <div className="flex-1 bg-[#050f17] font-mono text-[#c9ced6]">
      {/* hero */}
      <section className="relative overflow-hidden border-b border-[#73dbff]/15">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(60rem_40rem_at_80%_30%,rgba(115,219,255,0.10),transparent_70%)]"
        />
        <div className="relative mx-auto grid w-full max-w-6xl items-center gap-10 px-5 py-12 sm:px-8 sm:py-16 lg:grid-cols-[minmax(0,1fr)_minmax(0,30rem)] lg:py-20">
          <div className="flex flex-col gap-6">
            <p className="flex items-center gap-3">
              <span className={`${DISPLAY} text-2xl tracking-[0.3em] text-[#e6f5ff] [text-shadow:0_0_12px_rgba(115,219,255,0.45)]`}>Armata</span>
              <span className="border border-[#73dbff]/70 px-1.5 py-0.5 text-[0.65rem] tracking-[0.2em] text-[#73dbff] uppercase">Arena</span>
              {/* #908: in alpha (a small group, things change every day) */}
              <span
                className="bg-[#ffb454] px-1.5 py-0.5 text-[0.65rem] font-semibold tracking-[0.2em] text-[#050f17] uppercase"
                title="Armata is in alpha: a small group of people, and things change every day"
              >
                Alpha
              </span>
            </p>
            <Eyebrow>Micro intelligence · against the giants</Eyebrow>
            <h1 className={`${DISPLAY} text-5xl leading-[0.95] font-medium tracking-[0.04em] text-[#f4fbff] sm:text-6xl lg:text-7xl`}>
              How small can
              <br />a commander be?
            </h1>
            <p className="max-w-xl text-sm leading-relaxed sm:text-base">
              An arena in Armata, a real-time combined-arms wargame with real physics and fog of war. Tiny nets of a few hundred
              weights, teams of them, leading language models and open models trained for the job all fight the same battles,
              against the same enemy. The record says how much intelligence a battle really takes.
            </p>
            <TrainingBattlesCount />
            <Bracketed className="flex max-w-xl flex-col gap-4">
              <p className="text-xs font-semibold tracking-[0.2em] text-[#73dbff] uppercase">Enter the arena</p>
              <div className="flex flex-wrap items-center gap-3">
                <Link
                  href="/networks"
                  style={SLANT}
                  className={`${DISPLAY} ${FOCUS} bg-[#73dbff] px-8 py-2.5 text-xl tracking-[0.22em] text-[#050f17] transition-colors hover:bg-[#a6e9ff]`}
                >
                  See the networks
                </Link>
                <Link
                  href="/lab"
                  className={`${FOCUS} border border-[#73dbff]/40 px-4 py-2.5 text-xs tracking-[0.16em] text-[#e6f5ff] uppercase transition-colors hover:border-[#73dbff] hover:bg-[#73dbff]/10`}
                >
                  Train one in the Lab
                </Link>
              </div>
              <div className="h-px bg-[#73dbff]/15" />
              <p className="text-xs leading-relaxed text-[#a9b0bb]">
                The Lab trains on your own computer, in your browser, on Armata&apos;s engine.{" "}
                <Link href="/login" className={`${FOCUS} text-[#73dbff] underline-offset-4 hover:underline`}>
                  Sign in
                </Link>{" "}
                to train, to keep networks, or to{" "}
                <Link href="/play" className={`${FOCUS} text-[#73dbff] underline-offset-4 hover:underline`}>
                  watch Claude play
                </Link>
                .
              </p>
            </Bracketed>
          </div>
          {/* #868: the tale of the tape, small against large (under the text on narrow screens) */}
          <Scoreboard />
        </div>
      </section>

      {/* #733: a battle, live: two networks shown here fight on Armata's engine in the visitor's own browser (#945) */}
      <section aria-labelledby="live-battle" className="border-b border-[#73dbff]/15">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-5 py-12 sm:px-8 2xl:max-w-[1600px]">
          <div className="flex max-w-3xl flex-col gap-3">
            <Eyebrow>Live · on your computer</Eyebrow>
            <h2 id="live-battle" className={`${DISPLAY} text-4xl tracking-[0.05em] text-[#f4fbff] sm:text-5xl`}>
              Two networks, one battle
            </h2>
            <p className="text-sm leading-relaxed">
              Networks trained here fight each other, played live in your browser on Armata&apos;s own engine, or one of them
              against Armata&apos;s AI. Pick who plays each side and the map; each commander&apos;s decisions are written out as it
              makes them, and the stats follow the battle.
            </p>
          </div>
          <HomeBattle />
          {/* #945: two of our agents fighting again and again on armata.game itself, and the score */}
          <ArenaPanel />
        </div>
      </section>

      {/* the contenders */}
      <section aria-labelledby="contenders" className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-5 py-14 sm:px-8">
        <div className="flex max-w-3xl flex-col gap-3">
          <Eyebrow>The contenders</Eyebrow>
          <h2 id="contenders" className={`${DISPLAY} text-4xl tracking-[0.05em] text-[#f4fbff] sm:text-5xl`}>
            Hundreds of weights against billions
          </h2>
          <p className="text-sm leading-relaxed">
            Each one commands a whole side: buys its army, sends it to the objectives, fights for them. The gap in size is
            many orders of magnitude; the gap in results is what the arena measures.
          </p>
        </div>
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {CONTENDERS.map((contender) => (
            <li key={contender.name} className="flex flex-col gap-3 border border-[#73dbff]/15 bg-[#081622] p-5">
              <div className="flex items-start justify-between gap-2">
                <RuleTitle>{contender.name}</RuleTitle>
                <span className={`shrink-0 border px-1.5 py-0.5 text-[0.65rem] tracking-[0.16em] uppercase ${STATUS[contender.status].className}`}>
                  {STATUS[contender.status].label}
                </span>
              </div>
              <p className={`${DISPLAY} text-lg tracking-[0.08em] text-[#73dbff]`}>{contender.size}</p>
              <p className="text-sm leading-relaxed">{contender.body}</p>
            </li>
          ))}
        </ul>
      </section>

      {/* the battlefield */}
      <section aria-labelledby="battlefield" className="border-y border-[#73dbff]/15 bg-[#081622]">
        <div className="mx-auto grid w-full max-w-6xl gap-10 px-5 py-14 sm:px-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <div className="flex flex-col gap-3">
            <Eyebrow>Why Armata</Eyebrow>
            <h2 id="battlefield" className={`${DISPLAY} text-4xl tracking-[0.05em] text-[#f4fbff]`}>
              A hard test
            </h2>
            <p className="text-sm leading-relaxed">
              Not a board game and not a benchmark of questions: a living battlefield where seeing, guessing, timing and
              spending all count, played through the game&apos;s own AI interface.{" "}
              <a
                href="https://www.armata.game"
                className={`${FOCUS} text-[#73dbff] underline-offset-4 hover:underline`}
                rel="noopener"
              >
                Armata
              </a>{" "}
              is its developer&apos;s game; this arena plays it.
            </p>
          </div>
          <ul className="grid gap-8 sm:grid-cols-2">
            {BATTLEFIELD.map((item) => (
              <li key={item.title} className="flex flex-col gap-2">
                <RuleTitle>{item.title}</RuleTitle>
                <p className="text-sm leading-relaxed">{item.body}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* the browser extension (#447) */}
      <section aria-labelledby="extension" className="mx-auto grid w-full max-w-6xl gap-10 px-5 py-14 sm:px-8 lg:grid-cols-2 lg:items-center">
        <div className="flex flex-col gap-4">
          <Eyebrow>Browser extension</Eyebrow>
          <h2 id="extension" className={`${DISPLAY} text-4xl tracking-[0.05em] text-[#f4fbff]`}>
            Command your AI over the game
          </h2>
          <p className="text-sm leading-relaxed">
            Armata Commander puts a chat panel on armata.game: tell the AI fighting for you what to do (&ldquo;hold the
            bridge&rdquo;, &ldquo;in 2v2, focus red-2&rdquo;). It reads your instruction within seconds, carries it out and
            answers. For Chrome, and other browsers built on Chromium.
          </p>
          <div>
            <a
              href={withBasePath(EXTENSION_ZIP_PATH)}
              download
              style={SLANT}
              className={`${DISPLAY} ${FOCUS} inline-flex items-center gap-3 bg-[#73dbff] px-6 py-2.5 text-lg tracking-[0.14em] text-[#050f17] sm:px-8 sm:text-xl sm:tracking-[0.22em] transition-colors hover:bg-[#a6e9ff]`}
            >
              <Download aria-hidden className="size-5" />
              Download the extension
            </a>
          </div>
        </div>
        <Bracketed>
          <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm leading-relaxed">
            <li>Download the extension and unzip it.</li>
            <li>
              In Chrome, open <code className="text-[#e6f5ff]">chrome://extensions</code>, turn on{" "}
              <b className="text-[#e6f5ff]">Developer mode</b>, click <b className="text-[#e6f5ff]">Load unpacked</b> and pick the
              unzipped folder.
            </li>
            <li>
              <Link href="/login" className={`${FOCUS} text-[#73dbff] underline-offset-4 hover:underline`}>
                Sign in
              </Link>{" "}
              and create a token on{" "}
              <Link href="/agents" className={`${FOCUS} text-[#73dbff] underline-offset-4 hover:underline`}>
                your agents&apos; page
              </Link>
              , then paste it in the Commander panel on armata.game.
            </li>
            <li>The extension&apos;s toolbar icon shows or hides the panel.</li>
          </ol>
        </Bracketed>
      </section>

      {/* scoring, and the board */}
      <section className="mx-auto grid w-full max-w-6xl gap-12 px-5 py-14 sm:px-8 lg:grid-cols-2">
        <div aria-labelledby="scoring" className="flex flex-col gap-6">
          <div className="flex flex-col gap-3">
            <Eyebrow>How a match is scored</Eyebrow>
            <h2 id="scoring" className={`${DISPLAY} text-4xl tracking-[0.05em] text-[#f4fbff]`}>
              Same ground, same enemy
            </h2>
          </div>
          <ol className="flex flex-col gap-5">
            {SCORING.map((item) => (
              <li key={item.step} className="grid grid-cols-[3rem_minmax(0,1fr)] gap-3">
                <span className={`${DISPLAY} text-3xl text-[#73dbff]/80 tabular-nums`}>{item.step}</span>
                <span className="flex flex-col gap-1">
                  <span className="text-sm font-semibold tracking-[0.12em] text-[#e6f5ff] uppercase">{item.title}</span>
                  <span className="text-sm leading-relaxed">{item.body}</span>
                </span>
              </li>
            ))}
          </ol>
        </div>
        <div aria-labelledby="board" className="flex flex-col gap-6">
          <div className="flex flex-col gap-3">
            <Eyebrow>On the board</Eyebrow>
            <h2 id="board" className={`${DISPLAY} text-4xl tracking-[0.05em] text-[#f4fbff]`}>
              Networks shown here
            </h2>
            <p className="text-sm leading-relaxed">
              Tiny nets their trainers chose to publish, with their exam: games against the built-in AI on maps they never
              trained on. Anyone can download one and run it beside the game.
            </p>
          </div>
          <Bracketed>
            <ArenaBoard />
          </Bracketed>
        </div>
      </section>
    </div>
  );
}
