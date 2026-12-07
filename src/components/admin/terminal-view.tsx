"use client";

import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { useDeepSubject } from "subjecto/react";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { $terminal } from "@/store/subjects";
import { checkTerminal, closeTerminal, leaveTerminal, openTerminal, resizeTerminal, sendTerminalInput } from "@/store/actions/terminal";
import { loadCurrentUser } from "@/store/actions/auth";
import type { Terminal } from "@xterm/xterm";
import type { FitAddon } from "@xterm/addon-fit";

const STATUS_TEXT: Record<string, string> = {
  idle: "Starting…",
  checking: "Asking the server…",
  ready: "Connecting…",
  opening: "Opening a shell…",
  open: "Connected",
  ended: "The shell ended",
  error: "Not connected",
};

/**
 * The admins' web terminal (#428): a shell on the server, drawn by xterm.js, to log the Claude Code CLI in where
 * the app is deployed (`claude`, then `/login`). The store holds the shell's state; its bytes go straight to the
 * terminal. One layout for all screens: the terminal fills the width, the keyboard types into it.
 */
export function TerminalView() {
  const [status] = useDeepSubject($terminal, "status");
  const [error] = useDeepSubject($terminal, "error");
  const [exitCode] = useDeepSubject($terminal, "exitCode");
  const box = useRef<HTMLDivElement>(null);
  const term = useRef<{ terminal: Terminal; fit: FitAddon } | null>(null);

  const router = useRouter();

  useEffect(() => {
    // the header's user (and its Terminal link)
    void loadCurrentUser({ navigate: (href) => router.replace(href), returnTo: "/admin/terminal" });
  }, [router]);

  useEffect(() => {
    void checkTerminal();
    return () => leaveTerminal();
  }, []);

  // the terminal itself, once the server says it has one to give
  useEffect(() => {
    if (status !== "ready" || !box.current || term.current) return;
    let cancelled = false;
    let observer: ResizeObserver | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void (async () => {
      const [{ Terminal }, { FitAddon }] = await Promise.all([import("@xterm/xterm"), import("@xterm/addon-fit")]);
      if (cancelled || !box.current) return;
      const terminal = new Terminal({
        cursorBlink: true,
        convertEol: false,
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
        fontSize: 13,
        scrollback: 5000,
        theme: { background: "#0a0a0a", foreground: "#e5e5e5" },
      });
      const fit = new FitAddon();
      terminal.loadAddon(fit);
      terminal.open(box.current);
      fit.fit();
      term.current = { terminal, fit };
      terminal.onData((data) => void sendTerminalInput(data));
      observer = new ResizeObserver(() => {
        fit.fit();
        clearTimeout(timer);
        timer = setTimeout(() => void resizeTerminal({ cols: terminal.cols, rows: terminal.rows }), 200);
      });
      observer.observe(box.current);
      terminal.focus();
      await openTerminal({ cols: terminal.cols, rows: terminal.rows }, (bytes) => terminal.write(bytes));
    })();
    return () => {
      cancelled = true;
    };
    // the terminal lives as long as the page: unmount disposes it below
  }, [status]);

  useEffect(
    () => () => {
      term.current?.terminal.dispose();
      term.current = null;
    },
    [],
  );

  const restart = async () => {
    const current = term.current;
    if (!current) return;
    await closeTerminal();
    current.terminal.reset();
    await openTerminal({ cols: current.terminal.cols, rows: current.terminal.rows }, (bytes) => current.terminal.write(bytes), { fresh: true });
    current.terminal.focus();
  };

  if (status === "off") {
    return (
      <section className="mx-auto w-full max-w-5xl p-4 md:p-6">
        <Card>
          <CardHeader>
            <CardTitle>Terminal</CardTitle>
            <CardDescription>
              This server has its terminal off. It runs whatever an admin types, as the app&apos;s user, so it is on only where
              ADMIN_TERMINAL=on (the Railway deployment).
            </CardDescription>
          </CardHeader>
        </Card>
      </section>
    );
  }

  return (
    <section className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-3 md:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-lg font-semibold">Terminal</h1>
        <span className="text-sm text-muted-foreground" role="status">
          {status === "ended" && exitCode !== null ? `${STATUS_TEXT.ended} (exit ${exitCode})` : STATUS_TEXT[status]}
        </span>
        <div className="ml-auto flex gap-2">
          <Button variant="outline" size="sm" onClick={() => void restart()} disabled={status === "opening" || status === "checking" || status === "idle"}>
            <Plus aria-hidden />
            New shell
          </Button>
          <Button variant="outline" size="sm" onClick={() => void closeTerminal()} disabled={status !== "open"}>
            <X aria-hidden />
            Close
          </Button>
        </div>
      </div>
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      <div
        ref={box}
        aria-label="A shell on the server"
        className="h-[70dvh] min-h-64 w-full overflow-hidden rounded-lg border bg-[#0a0a0a] p-2"
      />
      <p className="text-sm text-muted-foreground">
        To connect Claude Code here: run <code>claude</code>, then <code>/login</code> and follow the link (paste the code it
        gives back). Its login is kept on the server&apos;s volume, for the agents&apos; decisions. A shell idle for 30 minutes
        ends; a reload reconnects to the running one.
      </p>
    </section>
  );
}
