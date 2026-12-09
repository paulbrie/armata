"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { cn } from "@/lib/utils";
import { knobLabel, shareOf, stepBy, valueAt, type KnobScale } from "@/lib/knob";

/**
 * A rotary knob (#733, the training's Rewards and Settings): turned by dragging up or right (Shift: finely), by the
 * keyboard's arrows (Page Up/Down: ten notches, Home/End: the ends) or the wheel while focused; double-click puts its
 * default back; its value, clicked, is typed in (beyond the arc's range too: the caller checks it). It commits once a
 * drag is released, not at every pixel. `bipolar`: the arc lights from zero, a negative value in its own colour.
 */

/** the arc: 270°, from the lower left round to the lower right */
const START = -135;
const SWEEP = 270;
/** pixels of drag for the whole arc */
const DRAG_PX = 220;
/** a press moved less than this isn't a turn (a click to focus it, a double-click): its value stays as it is */
const TURN_FROM_PX = 4;

/** a point on the dial, rounded (the server's and the browser's trigonometry differ in the last digits: hydration) */
const polar = (r: number, degrees: number) => {
  const a = ((degrees - 90) * Math.PI) / 180;
  return [Math.round((50 + r * Math.cos(a)) * 100) / 100, Math.round((50 + r * Math.sin(a)) * 100) / 100] as const;
};

function arc(r: number, from: number, to: number): string {
  if (Math.abs(to - from) < 0.01) return "";
  const [a, b] = from < to ? [from, to] : [to, from];
  const [x1, y1] = polar(r, a);
  const [x2, y2] = polar(r, b);
  return `M${x1.toFixed(2)},${y1.toFixed(2)} A${r},${r} 0 ${b - a > 180 ? 1 : 0} 1 ${x2.toFixed(2)},${y2.toFixed(2)}`;
}

export interface KnobProps {
  label: string;
  value: number;
  scale: KnobScale;
  onCommit: (value: number) => void;
  /** what double-click puts back */
  defaultValue?: number;
  /** the arc lights from zero (a reward that may be a penalty) */
  bipolar?: boolean;
  /** how the value reads (default: three significant digits) */
  format?: (value: number) => string;
  /** a longer explanation (the knob's description, and its tooltip) */
  hint?: string;
  unit?: string;
  /** marked beside its label (a kind's own reward, set over the shared one) */
  marked?: boolean;
  size?: "sm" | "md";
  className?: string;
}

export function Knob({ label, value, scale, onCommit, defaultValue, bipolar, format = knobLabel, hint, unit, marked, size = "md", className }: KnobProps) {
  const id = useId();
  const knob = useRef<HTMLDivElement>(null);
  // the value while it's turned (shown, not yet committed)
  const [turning, setTurning] = useState<number | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const drag = useRef<{ x: number; y: number; share: number; turning: boolean } | null>(null);
  // the typed value's input closing: by Enter or Escape (its blur then mustn't commit it again, or at all)
  const editDone = useRef(false);
  const shown = turning ?? value;
  const share = shareOf(shown, scale);
  const zeroShare = bipolar ? shareOf(0, scale) : 0;
  const angle = START + share * SWEEP;
  const zeroAngle = START + zeroShare * SWEEP;
  const negative = bipolar && shown < 0;
  const commit = (next: number) => {
    if (Number.isFinite(next) && next !== value) onCommit(next);
  };

  // the wheel turns it only while it's focused (a page scrolled over it isn't changed); passive: false, to keep the page still
  const latest = useRef({ value, scale, commit });
  useEffect(() => {
    latest.current = { value, scale, commit };
  });
  useEffect(() => {
    const element = knob.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      if (document.activeElement !== element) return;
      event.preventDefault();
      const { value: now, scale: s, commit: c } = latest.current;
      c(stepBy(now, s, event.deltaY < 0 ? 1 : -1));
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, []);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.focus();
    drag.current = { x: event.clientX, y: event.clientY, share, turning: false };
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const from = drag.current;
    if (!from) return;
    if (!from.turning && Math.hypot(event.clientX - from.x, event.clientY - from.y) < TURN_FROM_PX) return;
    from.turning = true;
    const moved = (from.y - event.clientY + (event.clientX - from.x)) / DRAG_PX;
    // Shift: a tenth as far for the same drag
    const fine = event.shiftKey ? 0.1 : 1;
    setTurning(valueAt(from.share + moved * fine, scale));
  };
  const onPointerUp = () => {
    if (!drag.current) return;
    drag.current = null;
    if (turning !== null) commit(turning);
    setTurning(null);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const notches: Record<string, number> = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 10, PageDown: -10 };
    if (event.key in notches) {
      event.preventDefault();
      commit(stepBy(value, scale, notches[event.key]! * (event.shiftKey ? 10 : 1)));
    } else if (event.key === "Home") {
      event.preventDefault();
      commit(scale.min);
    } else if (event.key === "End") {
      event.preventDefault();
      commit(scale.max);
    } else if (event.key === "Enter") {
      event.preventDefault();
      editDone.current = false;
      setEditing(String(value));
    }
  };
  const typed = () => {
    if (editing === null || editDone.current) return;
    editDone.current = true;
    const parsed = Number(editing.trim());
    setEditing(null);
    if (editing.trim() !== "" && Number.isFinite(parsed)) commit(parsed);
  };

  const px = size === "sm" ? "size-14" : "size-[4.5rem]";
  const ticks = Array.from({ length: 11 }, (_, index) => START + (index * SWEEP) / 10);
  return (
    <div className={cn("flex w-24 flex-col items-center gap-1", className)} title={hint}>
      <span id={`${id}-label`} className="inline-flex max-w-full items-center gap-1 text-center text-xs font-medium text-foreground">
        {marked && <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-primary shadow-[0_0_4px_var(--knob-glow)]" />}
        <span className="truncate">{label}</span>
        {marked && <span className="sr-only">(its own)</span>}
      </span>
      <div
        ref={knob}
        role="slider"
        tabIndex={0}
        aria-labelledby={`${id}-label`}
        aria-describedby={hint ? `${id}-hint` : undefined}
        aria-valuemin={scale.min}
        aria-valuemax={scale.max}
        aria-valuenow={shown}
        aria-valuetext={`${format(shown)}${unit ? ` ${unit}` : ""}`}
        className={cn(
          px,
          "group relative cursor-ns-resize touch-none rounded-full outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card",
        )}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onKeyDown}
        onDoubleClick={() => defaultValue !== undefined && commit(defaultValue)}
      >
        <svg viewBox="0 0 100 100" className="size-full overflow-visible" aria-hidden>
          <defs>
            <radialGradient id={`${id}-cap`} cx="38%" cy="30%" r="75%">
              <stop offset="0%" stopColor="var(--knob-cap-hi)" />
              <stop offset="100%" stopColor="var(--knob-cap-lo)" />
            </radialGradient>
            <linearGradient id={`${id}-rim`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--knob-rim-hi)" />
              <stop offset="100%" stopColor="var(--knob-rim-lo)" />
            </linearGradient>
          </defs>
          {/* the scale's ticks */}
          {ticks.map((tick, index) => {
            const [x1, y1] = polar(47, tick);
            const [x2, y2] = polar(index % 5 === 0 ? 42 : 44, tick);
            return <line key={tick} x1={x1} y1={y1} x2={x2} y2={y2} strokeWidth={index % 5 === 0 ? 1.6 : 1} strokeLinecap="round" className="stroke-muted-foreground/45" />;
          })}
          {/* the track, and the value's arc (from zero when bipolar) */}
          <path d={arc(37, START, START + SWEEP)} fill="none" strokeWidth={5} strokeLinecap="round" className="stroke-muted" />
          <path
            d={arc(37, zeroAngle, angle)}
            fill="none"
            strokeWidth={5}
            strokeLinecap="round"
            className={cn(
              "transition-[stroke] duration-150",
              negative ? "stroke-[#d9480f] drop-shadow-[0_0_4px_rgba(217,72,15,0.55)] dark:stroke-[#ff8a5c] dark:drop-shadow-[0_0_5px_rgba(255,138,92,0.6)]" : "stroke-primary drop-shadow-[0_0_4px_var(--knob-glow)]",
            )}
          />
          {bipolar && (() => {
            const [x1, y1] = polar(33, zeroAngle);
            const [x2, y2] = polar(41, zeroAngle);
            return <line x1={x1} y1={y1} x2={x2} y2={y2} strokeWidth={1.5} className="stroke-muted-foreground/70" />;
          })()}
          {/* the cap: a rim, a domed face, a pointer */}
          <circle cx={50} cy={52} r={29} className="fill-black/25 dark:fill-black/50" />
          <circle cx={50} cy={50} r={29} fill={`url(#${id}-rim)`} />
          <circle cx={50} cy={50} r={25.5} fill={`url(#${id}-cap)`} className="transition-transform duration-150 group-active:scale-[0.98]" style={{ transformOrigin: "50px 50px" }} />
          <g transform={`rotate(${angle} 50 50)`}>
            <line x1={50} y1={29} x2={50} y2={39} strokeWidth={3.5} strokeLinecap="round" className={negative ? "stroke-[#d9480f] dark:stroke-[#ff8a5c]" : "stroke-primary"} />
          </g>
          <circle cx={50} cy={50} r={3} className="fill-muted-foreground/30" />
        </svg>
      </div>
      {editing !== null ? (
        <input
          autoFocus
          aria-label={`${label}: type a value`}
          inputMode="decimal"
          className="h-6 w-20 rounded-md border bg-background px-1.5 text-center text-xs tabular-nums"
          value={editing}
          onChange={(event) => setEditing(event.target.value)}
          onBlur={typed}
          onKeyDown={(event) => {
            if (event.key === "Enter") typed();
            if (event.key === "Escape") {
              editDone.current = true;
              setEditing(null);
            }
          }}
        />
      ) : (
        <button
          type="button"
          className="h-6 min-w-12 rounded-md px-1.5 text-xs font-medium text-foreground tabular-nums hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
          aria-label={`${label}: ${format(shown)}${unit ? ` ${unit}` : ""}, type a value`}
          onClick={() => {
            editDone.current = false;
            setEditing(String(value));
          }}
        >
          {format(shown)}
          {unit && <span className="ml-0.5 text-muted-foreground">{unit}</span>}
        </button>
      )}
      {hint && (
        <span id={`${id}-hint`} className="sr-only">
          {hint}
        </span>
      )}
    </div>
  );
}

/** A choice among a few, as buttons side by side (the training's settings). */
export function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
  hint,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  hint?: string;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1" title={hint}>
      <span id={id} className="text-xs font-medium">
        {label}
      </span>
      <div role="group" aria-labelledby={id} className="inline-flex w-fit flex-wrap gap-0.5 rounded-lg border bg-muted/40 p-0.5">
        {options.map((option) => (
          <button
            key={String(option.value)}
            type="button"
            aria-pressed={option.value === value}
            onClick={() => option.value !== value && onChange(option.value)}
            className={cn(
              "rounded-md px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring",
              option.value === value ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}
