import { useState, type PointerEvent } from "react";
import { useDeepSubject } from "subjecto/react";
import type { LiveState } from "@/schemas/entities/agent";
import { $commander } from "../store/subjects";
import {
  ACTIVITIES,
  chainOf,
  destinationOf,
  lossBars,
  knownEntry,
  mapBounds,
  niceTicks,
  project,
  scoreSeries,
  spendingBars,
  worthSeries,
  type Activity,
  type Bar,
  type ChainZone,
  type Duo,
  type Holder,
} from "../store/battle";

/**
 * The Battle tab: the agent's battle in figures, from what the panel already polls (`live`, every 2 s, and the
 * decisions' snapshots), for any commander: the map (zones, our units, the enemy identified), the chain of command
 * (our units by kind, linked to their zones, a pip per unit for what it does), the score race, the armies' worth over
 * time (kept by the store, `worth`), what was spent and lost. Plain SVG; colours from the panel's `--viz-*` (validated
 * on its glass, never the only cue: shapes, labels and a legend carry them too).
 */

/** the panel's content width (380 − 2 × 12): every drawing's viewBox is this wide */
const W = 356;

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
const credits = (value: number) => Math.round(value).toLocaleString("en-US");
const compact = (value: number) => (value >= 10_000 ? `${Math.round(value / 1000)}K` : credits(value));
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const owned = (holder: Holder) => (holder === "us" ? "ours" : holder === "them" ? "theirs" : "nobody's");
const ownerVar = (holder: Holder) => (holder === "us" ? "var(--viz-ours)" : holder === "them" ? "var(--viz-theirs)" : "var(--viz-none)");

export function Battle() {
  const [live] = useDeepSubject($commander, "live");
  const [battle] = useDeepSubject($commander, "battle");
  const [decisions] = useDeepSubject($commander, "decisions");
  const [worth] = useDeepSubject($commander, "worth");
  if (!live && !battle) {
    return (
      <div className="thread">
        <div className="empty">No battle yet. When the AI plays, its battle shows here in figures: the map, its chain of command, the score and the armies over time, what it spent and lost.</div>
      </div>
    );
  }
  const scores = scoreSeries(decisions, live);
  const armies = worthSeries(worth);
  return (
    <div className="thread army viz" data-testid="commander-battle">
      {live ? (
        <>
          <p className="summary">
            {live.phase === "preparation" ? "preparation" : `${clock(live.fightingS)} of fighting`}
            {live.scores && ` · score ${Math.round(live.scores.us)}–${Math.round(live.scores.them)}`}
            {live.result && ` · ${live.result}`}
          </p>
          <section aria-label="Map">
            <h3>Map</h3>
            <MiniMap live={live} />
          </section>
          <section aria-label="Chain of command">
            <h3>Chain of command</h3>
            <ChainOfCommand live={live} />
            {live.commander.length > 0 && (
              // a network commander's own words (zone and stance by kind): an extra, the chain above doesn't need them
              <ul className="lines" aria-label="The commander's notes">
                {live.commander.map((line, index) => (
                  <li key={index}>{line}</li>
                ))}
              </ul>
            )}
          </section>
        </>
      ) : (
        <div className="empty">Waiting for the first state: the agent writes it every 2 seconds once it reads the battle. The map, the chain of command and the armies show then.</div>
      )}
      <section aria-label="Score">
        <h3>Score</h3>
        <DuoChart points={scores} format={(value) => String(Math.round(value))} label="Score" empty={live && live.phase === "preparation" ? "The score starts with the fighting." : "No score yet."} />
      </section>
      {live && (
        <>
          <section aria-label="Armies' worth">
            <h3>Armies&apos; worth (credits)</h3>
            <DuoChart points={armies} format={compact} label="Worth of our army and of the enemy identified" them="Enemy seen" empty="Builds up from now: a point every 2 seconds while the panel is open." />
          </section>
          <Spending live={live} />
        </>
      )}
    </div>
  );
}

// --- the map ------------------------------------------------------------------------------------------------------

function MiniMap({ live }: { live: LiveState }) {
  const bounds = mapBounds(live);
  if (!bounds) return <p className="note">Nothing on the map yet.</p>;
  const p = project(bounds, W, 236, 10);
  const size = live.map?.size;
  const label = `The map: ${live.units.length} of our units, ${live.enemies.length} enemies identified, ${live.objectives
    .map((zone) => `${zone.id} ${owned(zone.owner === "us" || zone.owner === "them" ? zone.owner : null)}${zone.contested ? ", contested" : ""}`)
    .join("; ")}`;
  return (
    <figure className="viz-figure">
      <svg viewBox={`0 0 ${W} ${p.height}`} className="viz-svg" role="img" aria-label={label} data-testid="commander-battle-map">
        {size && <rect x={p.x(0)} y={p.y(0)} width={size[0]! * p.k} height={size[1]! * p.k} className="viz-field" />}
        {/* the entries: where each side's purchases come in */}
        {(() => {
          const home = knownEntry(live.map?.home);
          return home && <Entry x={p.x(home[0]!)} y={p.y(home[1]!)} holder="us" />;
        })()}
        {(() => {
          const enemyHome = knownEntry(live.map?.enemyHome);
          return enemyHome && <Entry x={p.x(enemyHome[0]!)} y={p.y(enemyHome[1]!)} holder="them" />;
        })()}
        {/* the zones: who holds each (a wash and a ring), contested (a dashed ring around) */}
        {live.objectives.map((zone) => {
          if (!zone.at) return null;
          const holder: Holder = zone.owner === "us" || zone.owner === "them" ? zone.owner : null;
          const cx = p.x(zone.at[0]!);
          const cy = p.y(zone.at[1]!);
          const r = Math.max(6, (zone.radius ?? 50) * p.k);
          return (
            <g key={zone.id}>
              <title>{`${zone.id}: ${owned(holder)}${zone.contested ? ", contested" : ""}${zone.capturing ? `, ${zone.capturing === "us" ? "we take it" : "they take it"} ${Math.round(zone.progress * 100)}%` : ""} · near: ${zone.ours} ours, ${zone.theirs} theirs`}</title>
              <circle cx={cx} cy={cy} r={r} style={{ fill: ownerVar(holder), fillOpacity: holder ? 0.22 : 0.1, stroke: ownerVar(holder) }} strokeWidth={1.5} />
              {zone.contested && <circle cx={cx} cy={cy} r={r + 3.5} className="viz-contested" />}
              <text x={cx} y={cy - r - (zone.contested ? 7 : 4)} textAnchor="middle" className="viz-label">
                {cut(zone.id, 14)}
                {holder && ` · ${owned(holder)}`}
              </text>
            </g>
          );
        })}
        {/* where our units are sent */}
        {live.units.map((unit) => {
          const to = destinationOf(unit.order);
          if (!to) return null;
          return <line key={unit.id} x1={p.x(unit.at[0]!)} y1={p.y(unit.at[1]!)} x2={p.x(to[0])} y2={p.y(to[1])} className="viz-route" />;
        })}
        {/* the enemy identified: diamonds */}
        {live.enemies.map((enemy) => {
          const x = p.x(enemy.at[0]!);
          const y = p.y(enemy.at[1]!);
          const s = 4.6;
          return (
            <polygon key={`e${enemy.id}`} points={`${x},${y - s} ${x + s},${y} ${x},${y + s} ${x - s},${y}`} className="viz-mark" style={{ fill: "var(--viz-theirs)" }}>
              <title>{`Enemy ${enemy.name} ${enemy.id}${enemy.cost !== null ? ` · ${enemy.cost} cr` : ""}${enemy.nearestM !== null ? ` · ${enemy.nearestM} m from ours` : ""}`}</title>
            </polygon>
          );
        })}
        {/* ours: dots */}
        {live.units.map((unit) => (
          <circle key={`u${unit.id}`} cx={p.x(unit.at[0]!)} cy={p.y(unit.at[1]!)} r={3.6} className="viz-mark" style={{ fill: "var(--viz-ours)" }}>
            <title>{`${unit.name} ${unit.id} · ${unit.health}% · ${unit.state}${unit.order ? ` · ${unit.order}` : ""}${unit.zone ? ` · in ${unit.zone}` : ""}`}</title>
          </circle>
        ))}
      </svg>
      <figcaption className="viz-legend">
        <span>
          <svg width="10" height="10" viewBox="-5 -5 10 10" aria-hidden>
            <circle r={3.6} style={{ fill: "var(--viz-ours)" }} />
          </svg>
          ours ({live.units.length})
        </span>
        <span>
          <svg width="10" height="10" viewBox="-5 -5 10 10" aria-hidden>
            <polygon points="0,-4.6 4.6,0 0,4.6 -4.6,0" style={{ fill: "var(--viz-theirs)" }} />
          </svg>
          enemy seen ({live.enemies.length})
        </span>
        <span>
          <svg width="12" height="12" viewBox="-6 -6 12 12" aria-hidden>
            <circle r={4.5} style={{ fill: "var(--viz-none)", fillOpacity: 0.1, stroke: "var(--viz-none)" }} strokeWidth={1.5} />
          </svg>
          zone (its holder named)
        </span>
        <span>
          <svg width="14" height="14" viewBox="-7 -7 14 14" aria-hidden>
            <circle r={5.5} className="viz-contested" />
          </svg>
          contested
        </span>
        {live.map && (
          <span>
            <svg width="10" height="10" viewBox="-5 -5 10 10" aria-hidden>
              <rect x={-3.5} y={-3.5} width={7} height={7} style={{ fill: "none", stroke: "var(--viz-none)" }} strokeWidth={1.5} />
            </svg>
            entries
          </span>
        )}
      </figcaption>
    </figure>
  );
}

function Entry({ x, y, holder }: { x: number; y: number; holder: Holder }) {
  return (
    <g>
      <title>{holder === "us" ? "Our entry: our purchases come in here" : "The enemy's entry"}</title>
      <rect x={x - 4} y={y - 4} width={8} height={8} style={{ fill: "none", stroke: ownerVar(holder) }} strokeWidth={1.5} />
    </g>
  );
}

// --- the chain of command ------------------------------------------------------------------------------------------

const TOP = 6;
const ROW = 34;
const ZROW = 48;
const CMD = { x: 16, r: 12 };
const KIND_X = 40;
const KIND_W = 126;
const ZONE_X = 214;
const ZONE_W = W - ZONE_X - 1;
const PIPS = 14;

const ACTIVITY_VAR: Record<Activity, string> = {
  moving: "var(--viz-moving)",
  holding: "var(--viz-holding)",
  engaging: "var(--viz-engaging)",
  withdrawing: "var(--viz-withdrawing)",
};

/** A unit's pip: a colour and a shape (colour is never alone), as /training's chain of command draws them. */
function Pip({ x, y, activity }: { x: number; y: number; activity: Activity }) {
  const r = 2.9;
  const style = { fill: ACTIVITY_VAR[activity] };
  if (activity === "moving") return <circle cx={x} cy={y} r={r} style={style} />;
  if (activity === "holding") return <rect x={x - r} y={y - r} width={r * 2} height={r * 2} rx={0.8} style={style} />;
  if (activity === "engaging") return <polygon points={`${x},${y - r * 1.35} ${x + r * 1.35},${y} ${x},${y + r * 1.35} ${x - r * 1.35},${y}`} style={style} />;
  return <polygon points={`${x - r * 1.25},${y - r} ${x + r * 1.25},${y - r} ${x},${y + r * 1.15}`} style={style} />;
}

const curve = (x1: number, y1: number, x2: number, y2: number) => {
  const mid = (x1 + x2) / 2;
  return `M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`;
};

function zoneLine(zone: ChainZone): string {
  if (zone.id === null) return "in no zone";
  const parts = [owned(zone.owner)];
  if (zone.capturing) parts.push(`${zone.capturing === "us" ? "we take" : "they take"} ${Math.round(zone.progress * 100)}%`);
  else if (zone.contested) parts.push("contested");
  return parts.join(" · ");
}

function ChainOfCommand({ live }: { live: LiveState }) {
  const chain = chainOf(live);
  if (!chain.groups.length && !chain.zones.length) return <p className="note">No units on the field and no zones yet.</p>;
  const rows = Math.max(1, chain.groups.length);
  const height = TOP * 2 + Math.max(rows * ROW, chain.zones.length * ZROW, 56);
  const kindY = (k: number) => TOP + ((k + 0.5) * (height - TOP * 2)) / rows;
  const zoneY = (z: number) => TOP + ((z + 0.5) * (height - TOP * 2)) / Math.max(1, chain.zones.length);
  const cmdY = height / 2;
  const zoneIndex = (id: string | null) => chain.zones.findIndex((zone) => zone.id === id);
  const described = chain.groups
    .map((group) => `${group.name} ×${group.units.length}: ${group.links.map((link) => `${link.count} ${link.zone ?? "elsewhere"}`).join(", ")}`)
    .join("; ");
  return (
    <figure className="viz-figure">
      <svg viewBox={`0 0 ${W} ${height}`} className="viz-svg" role="img" aria-label={`Chain of command: ${described || "no units"}`} data-testid="commander-battle-chain">
        {/* commander → each kind */}
        {chain.groups.map((group, k) => (
          <path key={`c${group.name}`} d={curve(CMD.x + CMD.r, cmdY, KIND_X, kindY(k))} className="viz-link" />
        ))}
        {/* each kind → its zones, as wide as its units there */}
        {chain.groups.map((group, k) =>
          group.links.map((link) => {
            const z = zoneIndex(link.zone);
            if (z < 0) return null;
            return (
              <path key={`${group.name}-${link.zone}`} d={curve(KIND_X + KIND_W, kindY(k), ZONE_X, zoneY(z))} className="viz-flow" strokeWidth={Math.min(10, 1.2 + link.count * 1.6)}>
                <title>{`${link.count} ${group.name} → ${link.zone ?? "elsewhere"}`}</title>
              </path>
            );
          }),
        )}
        {/* the commander */}
        <g>
          <circle cx={CMD.x} cy={cmdY} r={CMD.r} className="viz-commander" />
          <path d={`M${CMD.x - 6},${cmdY + 3} L${CMD.x - 7},${cmdY - 4} L${CMD.x - 3},${cmdY - 1} L${CMD.x},${cmdY - 6} L${CMD.x + 3},${cmdY - 1} L${CMD.x + 7},${cmdY - 4} L${CMD.x + 6},${cmdY + 3} Z`} className="viz-crown" />
          {chain.credits !== null && (
            <text x={CMD.x} y={cmdY + CMD.r + 11} textAnchor="middle" className="viz-label">
              {compact(chain.credits)}
            </text>
          )}
          {chain.credits !== null && (
            <text x={CMD.x} y={cmdY + CMD.r + 21} textAnchor="middle" className="viz-label">
              cr
            </text>
          )}
        </g>
        {/* the kinds: count, a pip per unit */}
        {chain.groups.map((group, k) => {
          const y = kindY(k);
          const count = ` ×${group.units.length}`;
          return (
            <g key={group.name}>
              <rect x={KIND_X} y={y - 14} width={KIND_W} height={28} className="viz-node" />
              <text x={KIND_X + 5} y={y - 3} className="viz-text">
                {cut(group.name, 20 - count.length)}
                <tspan className="viz-label">{count}</tspan>
                <title>{group.name}</title>
              </text>
              {group.units.slice(0, PIPS).map((each, index) => (
                <Pip key={each.id} x={KIND_X + 8 + index * 7.8} y={y + 7} activity={each.activity} />
              ))}
              {group.units.length > PIPS && (
                <text x={KIND_X + KIND_W - 4} y={y + 10} textAnchor="end" className="viz-label">
                  +{group.units.length - PIPS}
                </text>
              )}
            </g>
          );
        })}
        {/* the zones: who holds each, who's near */}
        {chain.zones.map((zone, z) => {
          const y = zoneY(z);
          return (
            <g key={zone.id ?? "elsewhere"}>
              <rect x={ZONE_X} y={y - 20} width={ZONE_W} height={40} className="viz-node" style={zone.id !== null ? { stroke: ownerVar(zone.owner), strokeWidth: zone.owner ? 1.5 : 1 } : { strokeDasharray: "2 2" }} />
              <text x={ZONE_X + 5} y={y - 8} className="viz-text">
                {zone.id === null ? "elsewhere" : cut(zone.id, 19)}
              </text>
              <text x={ZONE_X + 5} y={y + 3} className="viz-label">
                {zoneLine(zone)}
              </text>
              {zone.id !== null && (
                <text x={ZONE_X + 5} y={y + 14} className="viz-label">
                  near {zone.ours} ours · {zone.theirs} theirs
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <figcaption className="viz-legend">
        {ACTIVITIES.map((activity) => (
          <span key={activity}>
            <svg width="10" height="10" viewBox="-5 -5 10 10" aria-hidden>
              <Pip x={0} y={0} activity={activity} />
            </svg>
            {activity}
          </span>
        ))}
        <span>a link&apos;s width: its units</span>
        {chain.more.kinds > 0 && (
          <span>
            +{chain.more.kinds} more kinds ({chain.more.units} units)
          </span>
        )}
      </figcaption>
    </figure>
  );
}

// --- two lines over the fighting ---------------------------------------------------------------------------------

const CH = 118;
const M = { left: 34, right: 40, top: 10, bottom: 18 };

/**
 * Ours and theirs over the fighting (seconds): two 2 px lines on one axis, a legend with the latest values, end dots
 * and end labels (dropped when they'd collide), a crosshair with both values under the pointer.
 */
function DuoChart({ points, format, label, them = "Them", empty }: { points: Duo[]; format: (value: number) => string; label: string; them?: string; empty: string }) {
  const [hover, setHover] = useState<number | null>(null);
  if (points.length < 2) return <p className="note">{empty}</p>;
  const last = points.at(-1)!;
  const maxS = Math.max(1, last.s);
  const ticks = niceTicks(Math.max(...points.map((point) => Math.max(point.us, point.them))));
  const top = ticks.at(-1)!;
  const x = (s: number) => M.left + (s / maxS) * (W - M.left - M.right);
  const y = (value: number) => CH - M.bottom - (value / top) * (CH - M.top - M.bottom);
  const path = (key: "us" | "them") => points.map((point, i) => `${i ? "L" : "M"}${x(point.s).toFixed(1)},${y(point[key]).toFixed(1)}`).join(" ");
  const xTicks = niceTicks(maxS / 60, 3)
    .map((minutes) => minutes * 60)
    .filter((s) => s <= maxS);
  const shown = hover !== null ? points[hover]! : null;
  const collide = Math.abs(y(last.us) - y(last.them)) < 11;
  const onMove = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const at = ((event.clientX - box.left) / box.width) * W;
    let best = 0;
    points.forEach((point, i) => {
      if (Math.abs(x(point.s) - at) < Math.abs(x(points[best]!.s) - at)) best = i;
    });
    setHover(best);
  };
  return (
    <figure className="viz-figure">
      <div className="viz-legend" aria-hidden>
        <span>
          <svg width="14" height="6" aria-hidden>
            <line x1="1" y1="3" x2="13" y2="3" strokeWidth="2" strokeLinecap="round" style={{ stroke: "var(--viz-ours)" }} />
          </svg>
          Us {format(last.us)}
        </span>
        <span>
          <svg width="14" height="6" aria-hidden>
            <line x1="1" y1="3" x2="13" y2="3" strokeWidth="2" strokeLinecap="round" style={{ stroke: "var(--viz-theirs)" }} />
          </svg>
          {them} {format(last.them)}
        </span>
        {shown && (
          <span className="viz-readout">
            {clock(shown.s)} · us {format(shown.us)} · {them.toLowerCase()} {format(shown.them)}
          </span>
        )}
      </div>
      <svg
        viewBox={`0 0 ${W} ${CH}`}
        className="viz-svg"
        role="img"
        aria-label={`${label} over ${clock(maxS)} of fighting: us ${format(last.us)}, ${them.toLowerCase()} ${format(last.them)}`}
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
      >
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={M.left} x2={W - M.right} y1={y(tick)} y2={y(tick)} className={tick === 0 ? "viz-axis" : "viz-grid"} />
            <text x={M.left - 5} y={y(tick) + 3} textAnchor="end" className="viz-tick">
              {format(tick)}
            </text>
          </g>
        ))}
        {xTicks.map((s) => (
          <text key={s} x={x(s)} y={CH - 4} textAnchor={s === 0 ? "start" : "middle"} className="viz-tick">
            {clock(s)}
          </text>
        ))}
        <path d={path("them")} className="viz-line" style={{ stroke: "var(--viz-theirs)" }} />
        <path d={path("us")} className="viz-line" style={{ stroke: "var(--viz-ours)" }} />
        {shown && <line x1={x(shown.s)} x2={x(shown.s)} y1={M.top - 4} y2={CH - M.bottom} className="viz-axis" />}
        {(["them", "us"] as const).map((key) => {
          const point = shown ?? last;
          return <circle key={key} cx={x(point.s)} cy={y(point[key])} r={3.8} className="viz-mark" style={{ fill: key === "us" ? "var(--viz-ours)" : "var(--viz-theirs)" }} />;
        })}
        {!collide &&
          (["us", "them"] as const).map((key) => (
            <text key={key} x={x(last.s) + 7} y={y(last[key]) + 3} className="viz-text">
              {format(last[key])}
            </text>
          ))}
      </svg>
    </figure>
  );
}

// --- spending and losses -------------------------------------------------------------------------------------------

function Spending({ live }: { live: LiveState }) {
  const spent = spendingBars(live);
  const lost = lossBars(live);
  const lostUnits = lost.reduce((sum, bar) => sum + bar.count, 0);
  const lostCredits = lost.reduce((sum, bar) => sum + bar.value, 0);
  return (
    <>
      <section aria-label="Spent">
        <h3>Spent{spent.length ? `: ${credits(spent.reduce((sum, bar) => sum + bar.value, 0))} cr` : ""}</h3>
        {spent.length ? <Bars bars={spent} label="Credits spent by kind" /> : <p className="note">Nothing bought yet.</p>}
      </section>
      <section aria-label="Lost">
        <h3>Lost{lostUnits ? `: ${lostUnits} units, ${credits(lostCredits)} cr` : ""}</h3>
        {lost.length ? <Bars bars={lost} label="Units lost by kind, what they cost" /> : <p className="note">No losses yet.</p>}
      </section>
    </>
  );
}

const BAR_ROW = 17;
const BAR_H = 10;
const BAR_LABEL = 120;

/** A bar from the baseline at `x0`, `w` long, its data end rounded (4 px, less when it's shorter). */
function barPath(x0: number, y: number, w: number, h: number): string {
  const r = Math.min(4, h / 2, w);
  return `M${x0},${y} H${x0 + w - r} Q${x0 + w},${y} ${x0 + w},${y + r} V${y + h - r} Q${x0 + w},${y + h} ${x0 + w - r},${y + h} H${x0} Z`;
}

function Bars({ bars, label }: { bars: Bar[]; label: string }) {
  const max = Math.max(1, ...bars.map((bar) => bar.value));
  const span = W - BAR_LABEL - 46;
  const height = bars.length * BAR_ROW + 2;
  return (
    <svg viewBox={`0 0 ${W} ${height}`} className="viz-svg" role="img" aria-label={`${label}: ${bars.map((bar) => `${bar.label} ×${bar.count} ${credits(bar.value)}`).join(", ")}`}>
      {bars.map((bar, i) => {
        const y = i * BAR_ROW + 1;
        const w = Math.max(1, (bar.value / max) * span);
        const count = ` ×${bar.count}`;
        return (
          <g key={bar.label}>
            <title>{`${bar.label}: ${bar.count}, ${credits(bar.value)} credits`}</title>
            <text x={0} y={y + BAR_H - 1} className="viz-text">
              {cut(bar.label, 19 - count.length)}
              <tspan className="viz-label">{count}</tspan>
            </text>
            <path d={barPath(BAR_LABEL, y, w, BAR_H)} style={{ fill: "var(--viz-ours)" }} />
            <text x={BAR_LABEL + w + 5} y={y + BAR_H - 1} className="viz-text">
              {compact(bar.value)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
