"use client";

import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { useDeepSubject } from "subjecto/react";
import { GripHorizontal, PanelTopClose, PictureInPicture2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { $lite } from "@/store/subjects";
import { dockLitePanel, floatLitePanel, moveLitePanel, raiseLitePanel, resizeLitePanel } from "@/store/actions/lite-layout";
import type { LitePanelId } from "@/store/types";

/**
 * #469, one /lite card, docked in the page's columns or floating: a window over the page, dragged by its title bar,
 * resized by its bottom-right corner, brought on top when touched. Floating is for large screens (lg and up): below,
 * every card stays in the column, whatever the layout says (one surface: the CSS picks).
 */

/** floating windows stack from here, under the bridge's window (z-50) */
const Z_BASE = 30;
const LARGE = "(min-width: 64rem)";

export function LitePanel({ id, title, className, children }: { id: LitePanelId; title: string; className?: string; children: ReactNode }) {
  const [layout] = useDeepSubject($lite, "layout");
  const place = layout[id];
  const box = useRef<HTMLElement>(null);
  const drag = useRef<{ dx: number; dy: number } | null>(null);

  // the corner's resize, kept (only on a large screen, where it floats)
  useEffect(() => {
    const element = box.current;
    if (!place || !element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (!window.matchMedia(LARGE).matches) return;
      const rect = element.getBoundingClientRect();
      resizeLitePanel(id, rect.width, rect.height);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [id, place]);

  if (!place) {
    return (
      <section ref={box} className={cn("relative", className)} aria-label={title}>
        {children}
        <button
          type="button"
          title="Float this card: drag it anywhere"
          aria-label={`Float “${title}”`}
          className="absolute top-2 right-2 hidden size-7 items-center justify-center rounded-md text-muted-foreground opacity-70 hover:bg-muted hover:opacity-100 focus-visible:opacity-100 lg:inline-flex"
          onClick={() => {
            const rect = box.current?.getBoundingClientRect();
            floatLitePanel(id, rect ? { x: rect.left, y: rect.top, width: rect.width, height: Math.min(rect.height, window.innerHeight - 40) } : { x: 80, y: 80, width: 480, height: 360 });
          }}
        >
          <PictureInPicture2 aria-hidden className="size-4" />
        </button>
      </section>
    );
  }

  // stacked in the order they were touched (not by the ever-growing z itself)
  const rank = Object.values(layout).filter((other) => other && other.z < place.z).length;
  const style = { "--x": `${place.x}px`, "--y": `${place.y}px`, "--w": `${place.w}px`, "--h": `${place.h}px`, "--z": Z_BASE + rank } as CSSProperties;

  return (
    <section
      ref={box}
      aria-label={title}
      style={style}
      className={cn(
        className,
        "lg:fixed lg:top-(--y) lg:left-(--x) lg:z-(--z) lg:flex lg:h-(--h) lg:w-(--w) lg:resize lg:flex-col lg:overflow-hidden lg:rounded-xl lg:border lg:bg-background lg:shadow-2xl",
      )}
      onPointerDownCapture={() => raiseLitePanel(id)}
    >
      <div
        className="hidden cursor-move touch-none items-center gap-2 border-b bg-muted/60 px-3 py-1.5 text-xs font-medium select-none lg:flex"
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { dx: event.clientX - place.x, dy: event.clientY - place.y };
        }}
        onPointerMove={(event) => {
          if (drag.current) moveLitePanel(id, event.clientX - drag.current.dx, event.clientY - drag.current.dy);
        }}
        onPointerUp={(event) => {
          if (!drag.current) return;
          moveLitePanel(id, event.clientX - drag.current.dx, event.clientY - drag.current.dy, true);
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
      >
        <GripHorizontal aria-hidden className="size-4 text-muted-foreground" />
        <span className="flex-1 truncate">{title}</span>
        <button
          type="button"
          title="Back in the columns"
          aria-label={`Dock “${title}”`}
          className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-background hover:text-foreground"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => dockLitePanel(id)}
        >
          <PanelTopClose aria-hidden className="size-4" />
        </button>
      </div>
      <div className="lg:min-h-0 lg:flex-1 lg:overflow-auto">{children}</div>
    </section>
  );
}
