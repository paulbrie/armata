import { useEffect, useState } from "react";
import { useDeepSubject } from "subjecto/react";
import type { LiveState, LiveUnit } from "@/schemas/entities/agent";
import { $commander } from "../store/subjects";

/**
 * The Army tab: the agent's battle as it stands, written by the agent every 2 s (`battles.live`): its money, each of
 * its units, the zones, the enemy it has identified, what it bought and lost, its orders and the game's answers, its
 * decisions. Everything the agent itself can know, to tune it.
 */

/** a state older than this, while the battle runs, says so (the agent stopped writing it) */
const STALE_S = 10;

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
const credits = (value: number) => Math.round(value).toLocaleString("en-US");
const who = (holder: string | null) => (holder === "us" ? "ours" : holder === "them" ? "theirs" : "nobody's");

/** The clock, ticking every second (how old the state is). */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

export function Army() {
  const now = useNow();
  const [live] = useDeepSubject($commander, "live");
  const [liveAt] = useDeepSubject($commander, "liveAt");
  const [battle] = useDeepSubject($commander, "battle");
  if (!live) {
    return (
      <div className="thread">
        <div className="empty">
          {battle
            ? "No live state for this battle yet: the agent writes it every 2 seconds once it reads the battle (an agent worker from before this view writes none)."
            : "No battle yet. When the AI plays, its money, units, the zones and the enemy it sees show here, every 2 seconds."}
        </div>
      </div>
    );
  }
  const ageS = liveAt ? Math.max(0, Math.round((now - Date.parse(liveAt)) / 1000)) : null;
  const running = battle?.status === "running";
  return (
    <div className="thread army" data-testid="commander-army">
      <p className="summary">
        {live.phase === "preparation" ? `preparation${live.preparationRemainingS !== null ? `, ${Math.round(live.preparationRemainingS)} s left` : ""}` : `${clock(live.fightingS)} of fighting`}
        {live.scores && ` · score ${Math.round(live.scores.us)}–${Math.round(live.scores.them)}`}
        {live.result && ` · ${live.result}`}
        {ageS !== null && (running && ageS > STALE_S ? <span className="stale"> · {ageS} s old</span> : ` · ${ageS} s ago`)}
      </p>
      <Money live={live} />
      <Zones live={live} />
      <Units units={live.units} />
      <Enemy live={live} />
      <Bought live={live} />
      <Orders live={live} />
      {live.commander.length > 0 && (
        <section aria-label="The commander">
          <h3>Commander</h3>
          <ul className="lines">
            {live.commander.map((line, index) => (
              <li key={index}>{line}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Money({ live }: { live: LiveState }) {
  const money = live.money;
  if (!money) return null;
  return (
    <section aria-label="Money">
      <h3>Money</h3>
      <dl className="stats" data-testid="commander-army-money">
        <div>
          <dt>Credits</dt>
          <dd>{credits(money.credits)}</dd>
        </div>
        <div>
          <dt>Income</dt>
          <dd>{money.incomePerMinute !== null ? `+${credits(money.incomePerMinute)}/min` : "–"}</dd>
        </div>
        <div>
          <dt>Units</dt>
          <dd>
            {money.units ?? live.units.length}
            {money.cap !== null && ` / ${money.cap}`}
          </dd>
        </div>
        <div>
          <dt>Spent</dt>
          <dd>{credits(money.spent)}</dd>
        </div>
        <div>
          <dt>Received</dt>
          <dd title={`since the first look (${credits(money.start)} then): income, bounties, refunds`}>{credits(money.received)}</dd>
        </div>
        <div>
          <dt>Army</dt>
          <dd title="what our units on the field cost / what the enemy identified now cost">
            {credits(live.worth.ours)} vs {credits(live.worth.theirs)}
          </dd>
        </div>
      </dl>
      {money.pending.length > 0 && <p className="note">On the way: {money.pending.map((each) => each.name).join(", ")}</p>}
    </section>
  );
}

function Zones({ live }: { live: LiveState }) {
  if (!live.objectives.length) return null;
  return (
    <section aria-label="Zones">
      <h3>Zones</h3>
      <ul className="rows">
        {live.objectives.map((zone) => (
          <li key={zone.id} className={`row zone ${zone.owner ?? "none"}`}>
            <span className="name">{zone.id}</span>
            <span>
              {who(zone.owner)}
              {zone.capturing && ` · ${zone.capturing === "us" ? "we take it" : "they take it"} ${Math.round(zone.progress * 100)}%`}
              {zone.contested && " · contested"}
            </span>
            <span className="dim">
              {zone.ours} vs {zone.theirs} near
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

const tone = (value: number) => (value >= 60 ? "good" : value >= 30 ? "warn" : "bad");

function Units({ units }: { units: LiveUnit[] }) {
  const sorted = [...units].sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);
  return (
    <section aria-label="Our units">
      <h3>Units ({units.length})</h3>
      {sorted.length === 0 ? (
        <p className="note">None on the field.</p>
      ) : (
        <ul className="rows" data-testid="commander-army-units">
          {sorted.map((unit) => (
            <li key={unit.id} className="row unit">
              <div className="head">
                <span className="name">
                  {unit.name} <span className="dim">{unit.id}</span>
                </span>
                <span className={`bar ${tone(unit.health)}`} role="meter" aria-label="health" aria-valuenow={unit.health} aria-valuemin={0} aria-valuemax={100}>
                  <span style={{ width: `${unit.health}%` }} />
                </span>
                <span className="num">{unit.health}%</span>
              </div>
              <div className="detail">
                {[
                  unit.soldiers && `${unit.soldiers} soldiers`,
                  unit.ammo !== undefined && <span key="ammo" className={unit.ammo < 30 ? "warn" : undefined}>ammo {unit.ammo}%</span>,
                  unit.state,
                  unit.order,
                  unit.zone && `in ${unit.zone}`,
                  unit.aiming && `aiming at ${unit.aiming.join(", ")}`,
                  unit.inside,
                  unit.suppression && <span key="sup" className="warn">{unit.suppression}</span>,
                  unit.holdingFire && "holding fire",
                  unit.withdrawing && <span key="wd" className="warn">withdrawing</span>,
                  unit.smoke !== undefined && `smoke ${unit.smoke}`,
                  `${clock(unit.sinceS)} on the field`,
                ]
                  .filter(Boolean)
                  .map((part, index) => (
                    <span key={index} className="part">
                      {part}
                    </span>
                  ))}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Enemy({ live }: { live: LiveState }) {
  const enemies = [...live.enemies].sort((a, b) => (a.nearestM ?? Infinity) - (b.nearestM ?? Infinity) || a.id - b.id);
  return (
    <section aria-label="The enemy">
      <h3>
        Enemy: {live.enemies.length} identified, {live.contacts} contacts, {live.enemiesSeen} seen in all
      </h3>
      {enemies.length > 0 && (
        <ul className="rows">
          {enemies.map((enemy) => (
            <li key={enemy.id} className="row">
              <span className="name">
                {enemy.name} <span className="dim">{enemy.id}</span>
              </span>
              <span className="dim">
                {enemy.cost !== null && `${enemy.cost} cr · `}
                {enemy.nearestM !== null ? `${enemy.nearestM} m from ours` : "–"}
                {enemy.damaged && " · damaged"}
                {enemy.inBuilding && " · in a building"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Bought({ live }: { live: LiveState }) {
  const lost = live.gone.filter((each) => each.how === "lost");
  const left = live.gone.filter((each) => each.how === "left");
  if (!live.bought.length && !live.gone.length) return null;
  return (
    <section aria-label="Bought and lost">
      <h3>Bought and lost</h3>
      {live.bought.length > 0 && (
        <p className="note">
          Bought: {live.bought.map((each) => `${each.count}× ${each.name} (${credits(each.credits)})`).join(", ")}
        </p>
      )}
      {lost.length > 0 && (
        <p className="note">
          Lost {lost.length} ({credits(lost.reduce((sum, each) => sum + (each.cost ?? 0), 0))} cr):{" "}
          {lost
            .slice()
            .reverse()
            .map((each) => `${each.name} at ${clock(each.atS)}`)
            .join(", ")}
        </p>
      )}
      {left.length > 0 && <p className="note">Left the field (refunded, out of fuel): {left.map((each) => each.name).join(", ")}</p>}
    </section>
  );
}

function Orders({ live }: { live: LiveState }) {
  const { orders, decisions } = live;
  return (
    <section aria-label="Orders and decisions">
      <h3>Orders and decisions</h3>
      <dl className="stats">
        <div>
          <dt>Orders</dt>
          <dd>{orders.sent}</dd>
        </div>
        <div>
          <dt>Admitted</dt>
          <dd>{orders.admitted}</dd>
        </div>
        <div>
          <dt>Refused</dt>
          <dd className={orders.refused ? "warn" : undefined}>
            {orders.refused}
            {orders.unsent > 0 && ` (+${orders.unsent} unsent)`}
          </dd>
        </div>
        <div>
          <dt>Decisions</dt>
          <dd>
            {decisions.count}
            {decisions.failed > 0 && <span className="warn"> ({decisions.failed} failed)</span>}
          </dd>
        </div>
        <div>
          <dt>Took</dt>
          <dd title="the last decision / on average">{decisions.lastMs !== null ? `${decisions.lastMs} / ${decisions.meanMs} ms` : "–"}</dd>
        </div>
        <div>
          <dt>Last</dt>
          <dd>{decisions.sinceS !== null ? `${decisions.sinceS} s ago` : "–"}</dd>
        </div>
      </dl>
      {orders.byKind.length > 0 && <p className="note">By kind: {orders.byKind.map((each) => `${each.kind} ${each.count}`).join(", ")}</p>}
      {orders.reasons.length > 0 && (
        <p className="note">
          Refusals{orders.unitsRefused > 0 && ` (${orders.unitsRefused} by units)`}: {orders.reasons.map((each) => `${each.reason} ×${each.count}`).join("; ")}
        </p>
      )}
    </section>
  );
}
