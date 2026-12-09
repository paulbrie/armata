"use client";

import type { BattleScene, FrameUnit } from "@/lib/armata/sim/frames";
import { IMPACT, shotPoint, shotsAt, type Shot } from "@/lib/armata/sim/projectiles";

/**
 * #733, the shots on a battle's map at the replay's clock (`lib/armata/sim/projectiles.ts`): a rifle's burst, a gun's
 * tracer, an artillery shell's arc with its trail, a missile with its smoke, a helicopter's pair of rockets, and each
 * one's flash where it lands. In the map's metres; `r` is a unit mark's radius.
 */

const TRACER = "stroke-[#b45309] dark:stroke-[#ffd166] drop-shadow-[0_0_2px_rgba(255,170,60,0.9)]";
const FLAME = "fill-[#ea580c] dark:fill-[#ff8a3d] drop-shadow-[0_0_3px_rgba(255,120,40,0.8)]";
const SMOKE = "stroke-[#78716c] dark:stroke-[#d6d3d1]";
const HEAD = "fill-[#1c1917] dark:fill-[#fafaf9]";
/** a missile's or a rocket's body (written out: Tailwind makes only the classes it reads in the source) */
const BODY = "stroke-[#1c1917] dark:stroke-[#fafaf9]";

function ShotMark({ shot, r }: { shot: Shot; r: number }) {
  const { look, progress } = shot;
  if (progress > 1) {
    // its flash where it lands: growing, fading
    const t = (progress - 1) / IMPACT;
    const size = (look === "shell" ? 2.4 : look === "bullets" ? 0.5 : 1.3) * r * (0.4 + t);
    return <circle cx={shot.to[0]} cy={shot.to[1]} r={size} className={FLAME} opacity={0.75 * (1 - t)} />;
  }
  const at = (p: number) => shotPoint(shot, p);
  const head = at(progress);
  const width = r * 0.4;
  switch (look) {
    case "bullets": {
      // a burst: three short dashes
      return (
        <g className={TRACER} strokeWidth={width * 0.8} strokeLinecap="round">
          {[0, 0.1, 0.2].map((lag) => {
            if (progress - lag < 0) return null;
            const a = at(progress - lag);
            const b = at(Math.max(0, progress - lag - 0.05));
            return <line key={lag} x1={b.x} y1={b.y} x2={a.x} y2={a.y} />;
          })}
        </g>
      );
    }
    case "tracer": {
      const tail = at(Math.max(0, progress - 0.18));
      return <line x1={tail.x} y1={tail.y} x2={head.x} y2={head.y} strokeWidth={width * 1.3} strokeLinecap="round" className={TRACER} />;
    }
    case "shell": {
      // its arc: the shell, and its trail behind it
      return (
        <g>
          {[0.04, 0.08, 0.12, 0.16].map((lag, index) => {
            if (progress - lag < 0) return null;
            const p = at(progress - lag);
            return <circle key={lag} cx={p.x} cy={p.y} r={r * (0.45 - index * 0.07)} className={HEAD} opacity={0.45 - index * 0.1} />;
          })}
          <circle cx={head.x} cy={head.y} r={r * 0.55} className={HEAD} />
        </g>
      );
    }
    case "missile":
    case "rocket": {
      // a missile (or a pair of rockets, side by side): its smoke from where it was fired, a flame, a head
      const pair = look === "rocket" ? [-0.45, 0.45] : [0];
      const smokeFrom = at(Math.max(0, progress - (look === "rocket" ? 0.3 : 0.6)));
      return (
        <g>
          {pair.map((offset) => {
            const nx = -Math.sin(head.angle) * r * offset;
            const ny = Math.cos(head.angle) * r * offset;
            const length = r * (look === "rocket" ? 1 : 1.5);
            const back = { x: head.x - Math.cos(head.angle) * length, y: head.y - Math.sin(head.angle) * length };
            return (
              <g key={offset}>
                <line x1={smokeFrom.x + nx} y1={smokeFrom.y + ny} x2={back.x + nx} y2={back.y + ny} strokeWidth={width * 1.6} strokeLinecap="round" className={SMOKE} opacity={0.35} />
                <circle cx={back.x + nx} cy={back.y + ny} r={width * 1.4} className={FLAME} />
                <line x1={back.x + nx} y1={back.y + ny} x2={head.x + nx} y2={head.y + ny} strokeWidth={width * 1.2} strokeLinecap="round" className={BODY} />
              </g>
            );
          })}
        </g>
      );
    }
  }
}

/** The shots in the air for the frame shown at `timeS`. */
export function ShotsLayer({ frame, timeS, speed, scene, r }: { frame: { timeS: number; units: FrameUnit[] }; timeS: number; speed: number; scene: Pick<BattleScene, "kinds">; r: number }) {
  const shots = shotsAt(frame, timeS, (kind) => scene.kinds[kind]?.category ?? null, speed);
  return (
    <g aria-hidden>
      {shots.map((shot) => (
        <ShotMark key={shot.key} shot={shot} r={r} />
      ))}
    </g>
  );
}
