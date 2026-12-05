"use client";

import { useCallback, useEffect, useRef, useState, type HTMLAttributes, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { format, parseISO } from "date-fns";
import { ChevronDown, ChevronUp, GripHorizontal, PictureInPicture2 } from "lucide-react";
import { useDeepSubject, useDeepSubjectSelector } from "subjecto/react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { MessageForm } from "@/components/lab/bridge-card";
import { $lab, $labBridge } from "@/store/subjects";
import { foldBridgeWindow, moveBridgeWindow, readBridgeWindow, resumeBridge } from "@/store/actions/lab-bridge";
import type { LabRunState } from "@/store/types";
import type { PublicTraining } from "@/schemas/entities/tnn";

/** The window's size on the page (it is kept inside the viewport by this much). */
const WIDTH = 340;
const MARGIN = 8;
/** Arrow keys move it this far (Shift: further). */
const STEP = 16;
const BIG_STEP = 80;

const WHO = { agent: "Agent", tab: "This tab", you: "You" } as const;

type DocumentPip = { requestWindow(options: { width: number; height: number }): Promise<Window> };
const documentPip = (): DocumentPip | null =>
  typeof window !== "undefined" && "documentPictureInPicture" in window
    ? (window as unknown as { documentPictureInPicture: DocumentPip }).documentPictureInPicture
    : null;

/** The page's styles, copied into the pop-out window (its own document). */
function copyStyles(target: Document): void {
  for (const node of document.head.querySelectorAll('style, link[rel="stylesheet"]')) target.head.appendChild(node.cloneNode(true));
  target.documentElement.className = document.documentElement.className;
  target.body.className = "bg-background text-foreground";
}

const clamp = (value: number, max: number) => Math.max(MARGIN, Math.min(value, Math.max(MARGIN, max - MARGIN)));

/**
 * The bridge (#415) at a glance, on every page while this tab is paired (#416): who works here, the training
 * under way and its generation, a test, the latest steps, a line to the agent. The person drags it by its title
 * (or moves it with the arrow keys there), folds it to its title, or pops it out of the browser into a window of
 * its own (Chrome's Document Picture-in-Picture) that stays on top, anywhere on the screen.
 */
export function BridgeWindow() {
  const [phase] = useDeepSubject($labBridge, "phase");
  const [place] = useDeepSubject($labBridge, "window");
  const [pip, setPip] = useState<Window | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ dx: number; dy: number; pointer: number } | null>(null);
  const [dragAt, setDragAt] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    readBridgeWindow();
    void resumeBridge();
  }, []);

  // a smaller window (or a phone turned) keeps it on screen
  useEffect(() => {
    if (place.x === null || place.y === null) return;
    const keepIn = () => {
      const height = box.current?.offsetHeight ?? 48;
      const x = clamp(place.x!, window.innerWidth - Math.min(WIDTH, window.innerWidth - 2 * MARGIN));
      const y = clamp(place.y!, window.innerHeight - height);
      if (x !== place.x || y !== place.y) moveBridgeWindow(x, y);
    };
    keepIn();
    window.addEventListener("resize", keepIn);
    return () => window.removeEventListener("resize", keepIn);
  }, [place.x, place.y]);

  // the pop-out window closed (or this tab ends): back in the page
  useEffect(() => {
    if (!pip) return;
    const back = () => setPip(null);
    pip.addEventListener("pagehide", back);
    return () => pip.removeEventListener("pagehide", back);
  }, [pip]);
  useEffect(() => () => pip?.close(), [pip]);

  const popOut = useCallback(async () => {
    const api = documentPip();
    if (!api) return;
    const opened = await api.requestWindow({ width: 380, height: 460 });
    copyStyles(opened.document);
    opened.document.title = "Armata · Bridge";
    setPip(opened);
  }, []);

  if (phase === "off") return null;

  if (pip) {
    return (
      <>
        {createPortal(<BridgePanel popped onPopIn={() => pip.close()} />, pip.document.body)}
        <p
          role="status"
          data-testid="bridge-window-popped"
          className="fixed right-4 bottom-[calc(var(--api-console-height,2.25rem)+1rem)] z-40 rounded-lg border bg-background px-3 py-1.5 text-xs text-muted-foreground shadow"
        >
          The bridge is in its own window
        </p>
      </>
    );
  }

  const start = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest("button")) return;
    const rect = box.current!.getBoundingClientRect();
    drag.current = { dx: event.clientX - rect.left, dy: event.clientY - rect.top, pointer: event.pointerId };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragAt({ x: rect.left, y: rect.top });
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current || drag.current.pointer !== event.pointerId) return;
    const height = box.current?.offsetHeight ?? 48;
    setDragAt({
      x: clamp(event.clientX - drag.current.dx, window.innerWidth - (box.current?.offsetWidth ?? WIDTH)),
      y: clamp(event.clientY - drag.current.dy, window.innerHeight - height),
    });
  };
  const end = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current || drag.current.pointer !== event.pointerId) return;
    drag.current = null;
    if (dragAt) moveBridgeWindow(dragAt.x, dragAt.y);
    setDragAt(null);
  };
  const nudge = (event: KeyboardEvent<HTMLButtonElement>) => {
    const step = event.shiftKey ? BIG_STEP : STEP;
    const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
    if (event.key === "Home") {
      event.preventDefault();
      moveBridgeWindow(null, null);
      return;
    }
    if (!delta) return;
    event.preventDefault();
    const rect = box.current!.getBoundingClientRect();
    moveBridgeWindow(
      clamp(rect.left + delta[0]!, window.innerWidth - rect.width),
      clamp(rect.top + delta[1]!, window.innerHeight - rect.height),
    );
  };

  const at = dragAt ?? (place.x !== null && place.y !== null ? { x: place.x, y: place.y } : null);
  return (
    <div
      ref={box}
      role="dialog"
      aria-modal="false"
      aria-label="Bridge"
      data-testid="bridge-window"
      className="fixed z-50 w-[min(340px,calc(100vw-1rem))] overflow-hidden rounded-xl border bg-background/95 text-sm shadow-lg backdrop-blur"
      style={at ? { left: at.x, top: at.y } : { right: "1rem", bottom: "calc(var(--api-console-height, 2.25rem) + 1rem)" }}
    >
      <BridgePanel
        collapsed={place.collapsed}
        header={{ onPointerDown: start, onPointerMove: move, onPointerUp: end, onPointerCancel: end }}
        onNudge={nudge}
        onPopOut={documentPip() ? () => void popOut() : undefined}
        dragging={dragAt !== null}
      />
    </div>
  );
}

interface PanelProps {
  collapsed?: boolean;
  popped?: boolean;
  dragging?: boolean;
  header?: Pick<HTMLAttributes<HTMLDivElement>, "onPointerDown" | "onPointerMove" | "onPointerUp" | "onPointerCancel">;
  onNudge?: (event: KeyboardEvent<HTMLButtonElement>) => void;
  onPopOut?: () => void;
  onPopIn?: () => void;
}

/** The window's contents: in the page, or in the pop-out window. */
function BridgePanel({ collapsed = false, popped = false, dragging = false, header, onNudge, onPopOut, onPopIn }: PanelProps) {
  const [phase] = useDeepSubject($labBridge, "phase");
  const [agent] = useDeepSubject($labBridge, "agent");
  const [online] = useDeepSubject($labBridge, "online");
  const [code] = useDeepSubject($labBridge, "code");
  const [exam] = useDeepSubject($labBridge, "exam");
  // the run's few fields (not its cores' progress, twice a second) and the trainings (their generation)
  const run = useDeepSubjectSelector($lab, "run", runFields, sameRunFields);
  const [trainings] = useDeepSubject($lab, "trainings");
  const line = runLine(run, trainings);
  const bodyId = popped ? "bridge-window-body-popped" : "bridge-window-body";
  const status = phase === "paired" ? `${agent ?? "An agent"} · ${online ? "listening" : "reconnecting…"}` : phase === "waiting" ? "Waiting for an agent" : "Connecting…";

  return (
    <div className={cn("flex flex-col", popped && "h-dvh p-3")}>
      <div
        {...header}
        className={cn("flex items-center gap-2 border-b px-2 py-1.5", header && "cursor-grab touch-none select-none", dragging && "cursor-grabbing")}
      >
        {onNudge && (
          <button
            type="button"
            aria-label="Move the bridge window (arrow keys; Home puts it back in its corner)"
            onKeyDown={onNudge}
            className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
          >
            <GripHorizontal aria-hidden className="size-4" />
          </button>
        )}
        <span
          aria-hidden
          className={cn("size-2 shrink-0 rounded-full", phase === "paired" && online ? "bg-emerald-500" : "animate-pulse bg-amber-500")}
        />
        <span className="min-w-0 flex-1 truncate">
          <span className="font-medium">Bridge</span> <span className="text-muted-foreground">· {status}</span>
          {collapsed && line && <span className="text-muted-foreground"> · {line}</span>}
        </span>
        {onPopOut && (
          <Button variant="ghost" size="icon-sm" aria-label="Pop out into its own window" title="Pop out (stays on top, anywhere on the screen)" onClick={onPopOut}>
            <PictureInPicture2 aria-hidden />
          </Button>
        )}
        {onPopIn && (
          <Button variant="ghost" size="sm" onClick={onPopIn}>
            Back in the page
          </Button>
        )}
        {!popped && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-expanded={!collapsed}
            aria-controls={bodyId}
            aria-label={collapsed ? "Unfold the bridge window" : "Fold the bridge window"}
            onClick={() => foldBridgeWindow(!collapsed)}
          >
            {collapsed ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}
          </Button>
        )}
      </div>
      <div id={bodyId} hidden={collapsed} className={cn("flex min-h-0 flex-col gap-2 p-3", popped && "flex-1")}>
        {!collapsed && (
          <>
            {phase === "waiting" && code && (
              <p>
                Code <span className="select-all font-mono tracking-widest">{code}</span>
              </p>
            )}
            <p role="status" aria-live="polite" className="text-xs">
              {line ?? "No training in this tab"}
            </p>
            {exam && (
              <p className="text-xs">
                Testing “{exam.network}”: {exam.played} of {exam.games} played
              </p>
            )}
            <WindowLog grow={popped} />
            {phase === "paired" && <MessageForm id={popped ? "bridge-window-message-popped" : "bridge-window-message"} />}
          </>
        )}
      </div>
    </div>
  );
}

type RunFields = Pick<LabRunState, "trainingId" | "phase" | "workers" | "games" | "message">;
const runFields = (run: LabRunState | null): RunFields | null =>
  run ? { trainingId: run.trainingId, phase: run.phase, workers: run.workers, games: run.games, message: run.message } : null;
const sameRunFields = (a: RunFields | null, b: RunFields | null) =>
  a === b ||
  (a !== null && b !== null && a.trainingId === b.trainingId && a.phase === b.phase && a.workers === b.workers && a.games === b.games && a.message === b.message);

/** One line for the run: the training, its generation and game, its best exam, the cores. */
function runLine(run: RunFields | null, trainings: PublicTraining[]): string | null {
  if (!run || run.phase === "ended") return run?.message ? `Last: ${run.message}` : null;
  const training = trainings.find((item) => item.id === run.trainingId);
  const progress = training?.progress;
  const name = training ? `“${training.name}”` : "a training";
  if (run.phase === "starting") return `Starting ${name}…`;
  if (run.phase === "stopping") return `Stopping ${name}…`;
  const generation = progress ? `gen ${progress.gen}/${training!.config.generations}, game ${Math.min(progress.played + 1, progress.games)} of ${progress.games}` : `${run.games} games played`;
  const best = training?.best ? ` · best ${training.best.exam.wins}/${training.best.exam.games}` : "";
  return `Training ${name}: ${generation}${best} · ${run.workers} cores`;
}

function WindowLog({ grow }: { grow: boolean }): ReactNode {
  const [log] = useDeepSubject($labBridge, "log");
  const end = useRef<HTMLLIElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [log.length]);
  if (log.length === 0) return null;
  const lines = log.slice(-30);
  return (
    <ol aria-label="The bridge's latest steps" className={cn("flex flex-col gap-0.5 overflow-y-auto rounded-md bg-muted/40 p-2 text-xs", grow ? "min-h-0 flex-1" : "max-h-40")}>
      {lines.map((line, index) => (
        <li key={line.id} ref={index === lines.length - 1 ? end : undefined} className={cn("flex gap-1.5", line.failed && "text-destructive")}>
          <time dateTime={line.at} className="shrink-0 tabular-nums text-muted-foreground">
            {format(parseISO(line.at), "HH:mm")}
          </time>
          <span className="shrink-0 font-medium">{WHO[line.who]}</span>
          <span className="min-w-0 break-words">{line.text}</span>
        </li>
      ))}
    </ol>
  );
}
