"use client";

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useDeepSubject } from "subjecto/react";
import { $home } from "@/store/subjects";
import { loadTrainingBattles } from "@/store/actions/home";
import { COUNT_UP_MS, ROLL_MS, digitsOf, easeOut, planRoll, wheelAt, type WheelRoll } from "@/components/home/odometer";

/** How often the hero reads the count again (training tabs report about once a minute). */
const REFRESH_MS = 60_000;

/** the system's "reduce motion", as React reads a store (the server's render: no) */
const CALM = "(prefers-reduced-motion: reduce)";
const readCalm = () => window.matchMedia(CALM).matches;
const subscribeCalm = (listener: () => void) => {
  const query = window.matchMedia(CALM);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
};

/** a wheel's strip: 0–9 and a 0 again, so a 9 rolls on into the 0 above it */
const STRIP = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0];

/**
 * The hero's count: every training battle played, on the players' own computers (the server's count: each training
 * tab reports its battles; those before the count began estimated from the charts kept in the saves). Its line is
 * there from the start, a dash until the number comes, so nothing moves when it does.
 *
 * #872: the number rolls like an odometer, a wheel per digit. It counts up from zero (about 2 s) the first time it is
 * on screen, then rolls up to each new total read (about once a minute; a tab in the background rolls once, to the
 * latest, when it shows again: the frames wait for it). The wheels hold the number's full width from the start, so
 * the caption beside it doesn't move as the digits roll. A screen reader reads the number alone, as soon as it comes,
 * never the steps; with reduced motion it is the plain number, as it comes.
 */
export function TrainingBattlesCount({ className = "" }: { className?: string }) {
  const [total] = useDeepSubject($home, "trainingBattles");
  const calm = useSyncExternalStore(subscribeCalm, readCalm, () => false);
  const root = useRef<HTMLParagraphElement>(null);
  const [seen, setSeen] = useState(false);

  useEffect(() => {
    void loadTrainingBattles();
    const timer = setInterval(() => void loadTrainingBattles(), REFRESH_MS);
    return () => clearInterval(timer);
  }, []);

  // the count-up waits for the number to come into view (a small phone, a page already scrolled past it)
  useEffect(() => {
    const element = root.current;
    if (!element || seen) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) setSeen(true);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [seen]);

  const shown = total !== null && (seen || calm);
  return (
    <p ref={root} className={`flex flex-wrap items-baseline gap-x-3 gap-y-1 ${className}`} aria-live="polite">
      <span className="font-[family-name:var(--font-display)] text-4xl leading-none tracking-[0.04em] text-[#73dbff] tabular-nums sm:text-5xl">
        {shown ? <Odometer value={total} still={calm} /> : <span aria-hidden={total !== null}>—</span>}
        {total !== null && <span className="sr-only">{total.toLocaleString("en-US")}</span>}
      </span>
      <span className="text-xs tracking-[0.16em] text-[#a9b0bb] uppercase">
        training battles played on the players&apos; computers
      </span>
    </p>
  );
}

/** the number's wheels (hidden from screen readers: the count beside them reads it whole) */
function Odometer({ value, still }: { value: number; still: boolean }) {
  const digits = digitsOf(value);
  const strips = useRef<(HTMLSpanElement | null)[]>([]);
  /** each wheel's position now, ones first; none yet: the first roll is the count-up, from zero */
  const positions = useRef<number[] | null>(null);
  /** the total the wheels last finished rolling to (none yet: the count-up is still to come) */
  const target = useRef<number | null>(null);

  // before paint: the wheels where they are (at 0 on the first render), then the roll to `value` on the next frames
  useLayoutEffect(() => {
    const draw = (wheels: readonly number[]) =>
      wheels.forEach((position, place) => {
        const strip = strips.current[place];
        if (strip) strip.style.transform = `translateY(${-position}em)`;
      });
    const prior = target.current;
    const first = prior === null;
    const from = positions.current ?? [];
    const delta = first ? value : value - prior;
    target.current = value;
    const rolls: WheelRoll[] = planRoll(from, value, delta);
    const end = rolls.map((roll) => wheelAt(roll, 1));
    if (still || delta <= 0) {
      positions.current = end;
      draw(end);
      return;
    }
    const start = rolls.map((roll) => roll.from);
    positions.current = start;
    draw(start);
    const duration = first ? COUNT_UP_MS : ROLL_MS;
    let began: number | null = null;
    let done = false;
    let frame = requestAnimationFrame(function step(now) {
      began ??= now;
      const progress = easeOut((now - began) / duration);
      const wheels = rolls.map((roll) => wheelAt(roll, progress));
      positions.current = wheels;
      draw(wheels);
      if (progress < 1) frame = requestAnimationFrame(step);
      else done = true;
    });
    // stopped mid-roll (a newer total, or React's second run in development): the next roll goes on from where the
    // wheels are, to cover all the growth since the last finished one (still the count-up, if that one was)
    return () => {
      cancelAnimationFrame(frame);
      if (!done) target.current = prior;
    };
  }, [value, still]);

  // the digits as the number is written (commas every three), the highest first
  const wheels = digits
    .map((_, place) => place)
    .reverse()
    .flatMap((place) => {
      const wheel = (
        <span key={place} className="relative inline-block [clip-path:inset(0)]">
          {/* its width and baseline: a hidden digit, so the caption beside it lines up as with plain text */}
          <span className="invisible">0</span>
          <span
            ref={(element) => void (strips.current[place] = element)}
            className="absolute inset-x-0 top-0 flex flex-col will-change-transform"
          >
            {STRIP.map((digit, index) => (
              <span key={index} className="block h-[1em]">
                {digit}
              </span>
            ))}
          </span>
        </span>
      );
      return place > 0 && place % 3 === 0 ? [wheel, <span key={`,${place}`}>,</span>] : [wheel];
    });
  return <span aria-hidden="true">{wheels}</span>;
}
