"use client";

import { useEffect, useRef } from "react";
import { PanelRightClose, PanelRightOpen, X } from "lucide-react";
import { useDeepSubject } from "subjecto/react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { $play } from "@/store/subjects";
import { setDrawerOpen } from "@/store/actions/play";
import { DecisionFeed } from "@/components/play/decision-feed";

export type DrawerVariant = "desktop" | "mobile";

/**
 * The decisions beside the game. Desktop: a side panel that collapses to a rail, never modal, so the game stays
 * playable while the feed updates. Mobile: the same feed in a modal sheet (a <dialog>: Esc, back gesture and a
 * tap outside close it). Both read `$play.drawerOpen`.
 */
export function DecisionDrawer({ variant, className }: { variant: DrawerVariant; className?: string }) {
  return variant === "desktop" ? <SidePanel className={className} /> : <Sheet className={className} />;
}

function SidePanel({ className }: { className?: string }) {
  const [open] = useDeepSubject($play, "drawerOpen");
  const [count] = useDeepSubject($play, "decisions");
  if (!open) {
    return (
      <aside aria-label="Decisions" className={cn("w-11 shrink-0 flex-col items-center gap-2 border-l py-2", className)}>
        <Button variant="ghost" size="icon" aria-label="Show decisions" aria-expanded={false} onClick={() => setDrawerOpen(true)}>
          <PanelRightOpen aria-hidden />
        </Button>
        <span className="text-xs text-muted-foreground [writing-mode:vertical-rl]">{count.length} decisions</span>
      </aside>
    );
  }
  return (
    <aside aria-label="Decisions" className={cn("w-[24rem] shrink-0 flex-col border-l bg-background", className)}>
      <div className="flex h-10 items-center justify-between border-b px-3">
        <h2 className="text-sm font-semibold">Decisions</h2>
        <Button variant="ghost" size="icon-sm" aria-label="Hide decisions" aria-expanded onClick={() => setDrawerOpen(false)}>
          <PanelRightClose aria-hidden />
        </Button>
      </div>
      <DecisionFeed />
    </aside>
  );
}

function Sheet({ className }: { className?: string }) {
  const [open] = useDeepSubject($play, "drawerOpen");
  const [decisions] = useDeepSubject($play, "decisions");
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    // the sheet is only for small screens: the desktop variant owns `drawerOpen` there
    const small = window.matchMedia("(max-width: 767px)").matches;
    if (open && small && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const onClose = () => setDrawerOpen(false);
    element.addEventListener("close", onClose);
    // light dismiss where <dialog closedby> isn't supported yet: a click on the backdrop targets the dialog itself
    const supported = "closedBy" in HTMLDialogElement.prototype;
    const onClick = (event: MouseEvent) => {
      if (supported || event.target !== element) return;
      const rect = element.getBoundingClientRect();
      const inside = rect.top <= event.clientY && event.clientY <= rect.bottom && rect.left <= event.clientX && event.clientX <= rect.right;
      if (!inside) element.close();
    };
    element.addEventListener("click", onClick);
    return () => {
      element.removeEventListener("close", onClose);
      element.removeEventListener("click", onClick);
    };
  }, []);

  const latest = decisions.at(-1);
  return (
    <div className={className}>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls="decisions-sheet"
        onClick={() => setDrawerOpen(true)}
        className="flex w-full items-center gap-2 border-t bg-background px-3 py-2 text-left text-sm"
      >
        <span className="font-semibold">Decisions ({decisions.length})</span>
        <span className="min-w-0 flex-1 truncate text-muted-foreground">{latest?.rationale ?? "Open the feed"}</span>
        <PanelRightOpen aria-hidden className="size-4 shrink-0" />
      </button>
      <dialog
        ref={dialog}
        id="decisions-sheet"
        aria-labelledby="decisions-sheet-title"
        {...({ closedby: "any" } as Record<string, string>)}
        className="m-0 ml-auto h-dvh max-h-none w-[min(26rem,90vw)] max-w-none bg-background p-0 text-foreground backdrop:bg-black/50"
      >
        <div className="flex h-full flex-col">
          <div className="flex h-12 items-center justify-between border-b px-3">
            <h2 id="decisions-sheet-title" className="text-sm font-semibold">
              Decisions
            </h2>
            <Button variant="ghost" size="icon-sm" aria-label="Close decisions" autoFocus onClick={() => dialog.current?.close()}>
              <X aria-hidden />
            </Button>
          </div>
          <DecisionFeed compact />
        </div>
      </dialog>
    </div>
  );
}
