"use client";

import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { useDeepSubject } from "subjecto/react";
import { Button } from "@/components/ui/button";
import { $play } from "@/store/subjects";
import { closeDecisionPayload } from "@/store/actions/play";

/**
 * #454: exactly what a decision's commander was sent (Claude's system prompt and the decision's message), opened from
 * a decision in the feed. One dialog for the page (the feed is rendered twice: the desktop panel and the mobile sheet).
 */
export function PayloadDialog() {
  const [payload] = useDeepSubject($play, "payload");
  const dialog = useRef<HTMLDialogElement>(null);
  const open = payload !== null;

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const onClose = () => closeDecisionPayload();
    element.addEventListener("close", onClose);
    return () => element.removeEventListener("close", onClose);
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby="payload-title"
      {...({ closedby: "any" } as Record<string, string>)}
      className="m-auto h-[min(48rem,90dvh)] w-[min(56rem,94vw)] max-w-none rounded-lg border bg-background p-0 text-foreground backdrop:bg-black/60"
      data-testid="payload-dialog"
    >
      <div className="flex h-full flex-col">
        <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b px-4">
          <h2 id="payload-title" className="truncate text-sm font-semibold">
            What the commander was sent
            {payload?.data && <span className="font-normal text-muted-foreground"> · model {payload.data.model ?? "the CLI's default"}</span>}
          </h2>
          <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={() => dialog.current?.close()}>
            <X aria-hidden />
          </Button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4 text-sm">
          {payload?.status === "loading" && <p className="text-muted-foreground">Loading…</p>}
          {payload?.status === "error" && (
            <p role="alert" className="text-destructive">
              {payload.error}
            </p>
          )}
          {payload?.status === "ready" && !payload.data && <p className="text-muted-foreground">Nothing was kept for this decision.</p>}
          {payload?.data && (
            <>
              <section className="flex flex-col gap-1">
                <h3 className="font-medium">
                  The decision&apos;s message <span className="font-normal text-muted-foreground">({payload.data.message.length.toLocaleString()} characters, on stdin)</span>
                </h3>
                <pre className="max-h-[50dvh] overflow-auto rounded-md border bg-muted/40 p-2 text-xs whitespace-pre-wrap break-words">{payload.data.message}</pre>
              </section>
              <details className="flex flex-col gap-1">
                <summary className="cursor-pointer font-medium">
                  The system prompt <span className="font-normal text-muted-foreground">({payload.data.system.length.toLocaleString()} characters: the battle&apos;s brief, the rules and the doctrine)</span>
                </summary>
                <pre className="mt-1 max-h-[50dvh] overflow-auto rounded-md border bg-muted/40 p-2 text-xs whitespace-pre-wrap break-words">{payload.data.system}</pre>
              </details>
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}
