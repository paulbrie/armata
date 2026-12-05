"use client";

import { useEffect, useId } from "react";
import { format } from "date-fns";
import { ChevronDown, ChevronUp, SquareTerminal, Trash2 } from "lucide-react";
import { useSubject } from "subjecto/react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { $console } from "@/store/subjects";
import {
  apiCallPath,
  clearApiConsole,
  filterApiConsole,
  selectApiCall,
  startApiConsole,
  toggleApiConsole,
  visibleApiCalls,
} from "@/store/actions/console";
import type { ApiCallEntry } from "@/store/types";

export type ConsoleVariant = "desktop" | "mobile";

/**
 * The API console: a bar fixed to the bottom of every page, opening into the list of the browser's API calls.
 * Both layouts render the same console; CSS shows the one that fits. The page keeps room for the closed bar
 * through --api-console-height (globals.css).
 */
export function ApiConsole() {
  useEffect(() => startApiConsole(), []);
  return (
    <>
      <ConsoleBar variant="desktop" className="hidden md:flex" />
      <ConsoleBar variant="mobile" className="flex md:hidden" />
    </>
  );
}

export function ConsoleBar({ variant, className }: { variant: ConsoleVariant; className?: string }) {
  const [{ open, summary }] = useSubject($console);
  const panelId = useId();
  const compact = variant === "mobile";
  // the bar shows the summary the handlers keep (the whole list is read only while the panel is open, #416)
  const { count, errors, pending, last } = summary;

  return (
    <section
      aria-label="API console"
      data-testid={`api-console-${variant}`}
      className={cn(
        "fixed inset-x-0 bottom-0 z-40 flex-col border-t bg-background pb-[env(safe-area-inset-bottom)] font-mono text-xs shadow-[0_-1px_8px_rgb(0_0_0/0.04)]",
        className,
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => toggleApiConsole()}
        className="flex h-9 w-full shrink-0 items-center gap-2 px-3 text-left hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        <SquareTerminal aria-hidden className="size-4 shrink-0" />
        <span className="font-sans font-medium">Console</span>
        <span className="rounded bg-muted px-1.5 py-0.5 tabular-nums" title="API calls">
          {count}
          <span className="sr-only"> calls</span>
        </span>
        {errors > 0 && (
          <span className="rounded bg-destructive/10 px-1.5 py-0.5 text-destructive tabular-nums">
            {errors} {errors === 1 ? "error" : "errors"}
          </span>
        )}
        {pending > 0 && !compact && <span className="text-muted-foreground">{pending} pending</span>}
        {last && (
          <span className="ml-auto flex min-w-0 items-center gap-2 text-muted-foreground">
            <span className="truncate">
              {last.method} {apiCallPath(last.url)}
            </span>
            <StatusText entry={last} />
            {!compact && <Duration entry={last} />}
          </span>
        )}
        {open ? (
          <ChevronDown aria-hidden className={cn("size-4 shrink-0", !last && "ml-auto")} />
        ) : (
          <ChevronUp aria-hidden className={cn("size-4 shrink-0", !last && "ml-auto")} />
        )}
      </button>

      <div id={panelId} hidden={!open} className="border-t">
        {open && <ConsoleList compact={compact} />}
      </div>
    </section>
  );
}

/** The open console: the filter, Clear, and the calls (newest first). */
function ConsoleList({ compact }: { compact: boolean }) {
  const [{ entries, filter }] = useSubject($console);
  const visible = visibleApiCalls(entries, filter);
  return (
    <>
      <div className="flex items-center gap-2 px-3 py-2">
        <Input
          type="search"
          aria-label="Filter API calls"
          placeholder={compact ? "Filter" : "Filter by method, path or status"}
          value={filter}
          onChange={(event) => filterApiConsole(event.target.value)}
          className="h-7 max-w-xs font-sans text-xs"
        />
        <Button
          variant="ghost"
          size={compact ? "icon-sm" : "sm"}
          aria-label={compact ? "Clear the console" : undefined}
          onClick={() => clearApiConsole()}
          disabled={entries.length === 0}
          className="ml-auto font-sans"
        >
          <Trash2 aria-hidden />
          {!compact && "Clear"}
        </Button>
      </div>
      <div className={cn("overflow-y-auto overscroll-contain border-t", compact ? "h-[55dvh]" : "h-[40dvh]")}>
        {visible.length === 0 ? (
          <p className="px-3 py-6 text-center font-sans text-muted-foreground">
            {entries.length === 0 ? "No API calls yet." : "No call matches the filter."}
          </p>
        ) : (
          <ol aria-label="API calls, newest first">
            {visible.map((entry) => (
              <CallRow key={entry.id} entry={entry} compact={compact} />
            ))}
          </ol>
        )}
      </div>
    </>
  );
}

const ROW_GRID = {
  desktop: "grid-cols-[6.5rem_4rem_minmax(0,1fr)_3.5rem_4.5rem]",
  mobile: "grid-cols-[3.5rem_minmax(0,1fr)_3rem_3.5rem]",
};

function CallRow({ entry, compact }: { entry: ApiCallEntry; compact: boolean }) {
  const [{ selectedId }] = useSubject($console);
  const detailsId = useId();
  const expanded = selectedId === entry.id;

  return (
    <li className={cn("border-b last:border-b-0", entry.state === "error" && "bg-destructive/5")}>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={detailsId}
        onClick={() => selectApiCall(entry.id)}
        className={cn(
          "grid w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
          compact ? ROW_GRID.mobile : ROW_GRID.desktop,
        )}
      >
        {!compact && <time className="text-muted-foreground tabular-nums">{format(entry.startedAt, "HH:mm:ss.SSS")}</time>}
        <span className="font-semibold">{entry.method}</span>
        <span className="truncate" title={entry.url}>
          {apiCallPath(entry.url)}
        </span>
        <StatusText entry={entry} />
        <Duration entry={entry} className="text-right" />
      </button>
      <div id={detailsId} hidden={!expanded} className="space-y-2 bg-muted/40 px-3 py-2">
        <p className="text-muted-foreground">
          {format(entry.startedAt, "yyyy-MM-dd HH:mm:ss.SSS")} · {entry.method} {entry.url}
        </p>
        {entry.errorMessage && (
          <p className="text-destructive">
            {entry.errorCode}: {entry.errorMessage}
          </p>
        )}
        <Body label="Request" text={entry.requestBody} />
        <Body label="Response" text={entry.state === "pending" ? "(waiting…)" : entry.responseBody} />
      </div>
    </li>
  );
}

function Body({ label, text }: { label: string; text: string | null }) {
  return (
    <div>
      <p className="font-sans font-medium">{label}</p>
      <pre className="mt-1 max-h-60 overflow-auto rounded border bg-background p-2 whitespace-pre-wrap break-all">
        {text ?? "(no body)"}
      </pre>
    </div>
  );
}

function StatusText({ entry }: { entry: ApiCallEntry }) {
  if (entry.state === "pending") {
    return (
      <span className="text-muted-foreground">
        …<span className="sr-only">pending</span>
      </span>
    );
  }
  const label = entry.status === 0 ? "failed" : String(entry.status);
  return (
    <span className={cn("tabular-nums", entry.state === "error" ? "text-destructive" : "text-emerald-600 dark:text-emerald-400")}>
      {label}
    </span>
  );
}

function Duration({ entry, className }: { entry: ApiCallEntry; className?: string }) {
  return (
    <span className={cn("text-muted-foreground tabular-nums", className)}>
      {entry.durationMs === null ? "" : `${entry.durationMs} ms`}
    </span>
  );
}
