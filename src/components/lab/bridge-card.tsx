"use client";

import { useEffect, useRef } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { useDeepSubject } from "subjecto/react";
import { format, parseISO } from "date-fns";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { $labBridge } from "@/store/subjects";
import { connectBridge, disconnectBridge, resumeBridge, sayToAgent } from "@/store/actions/lab-bridge";
import { BridgeMessageFormSchema, type BridgeMessageForm } from "@/schemas/entities/lab-bridge";

const WHO: Record<"agent" | "tab" | "you", string> = { agent: "Agent", tab: "This tab", you: "You" };

/**
 * The lab's bridge (#415): pair this tab with an agent (Connect shows a code to give it), which then runs trainings and
 * tests on this computer; every command shows in the log, and Disconnect ends it at once.
 */
export function BridgeCard() {
  const [phase] = useDeepSubject($labBridge, "phase");
  const [code] = useDeepSubject($labBridge, "code");
  const [codeExpiresAt] = useDeepSubject($labBridge, "codeExpiresAt");
  const [agent] = useDeepSubject($labBridge, "agent");
  const [online] = useDeepSubject($labBridge, "online");
  const [error] = useDeepSubject($labBridge, "error");
  const [exam] = useDeepSubject($labBridge, "exam");

  useEffect(() => {
    void resumeBridge();
  }, []);

  const newCode = async () => {
    await disconnectBridge();
    await connectBridge();
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Bridge</CardTitle>
        <CardDescription>
          Let an agent (Claude, on the server) run trainings and tests on this computer: it queues them, this tab plays them, and you
          see each of its steps below.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}

        {(phase === "off" || phase === "connecting") && (
          <div>
            <Button size="sm" disabled={phase === "connecting"} onClick={() => void connectBridge()}>
              {phase === "connecting" ? "Connecting…" : "Connect"}
            </Button>
          </div>
        )}

        {phase === "waiting" && (
          <div className="flex flex-col gap-2 rounded-lg border border-dashed p-3">
            {code ? (
              <>
                <p className="text-muted-foreground">Give the agent this code (once, within 10 minutes):</p>
                <p className="select-all font-mono text-2xl tracking-widest" data-testid="bridge-code">
                  {code}
                </p>
                <p className="text-xs text-muted-foreground">
                  {codeExpiresAt && `Until ${format(parseISO(codeExpiresAt), "HH:mm")}. `}On the server: <code>npm run bridge -- claim {code}</code>
                </p>
              </>
            ) : (
              <p className="text-muted-foreground">Waiting for the agent. The code was shown once: make a new one if it was lost.</p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => void newCode()}>
                New code
              </Button>
              <Button variant="ghost" size="sm" onClick={() => void disconnectBridge()}>
                Cancel
              </Button>
            </div>
          </div>
        )}

        {phase === "paired" && (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span
                aria-hidden="true"
                className={cn("size-2 rounded-full", online ? "bg-emerald-500" : "animate-pulse bg-amber-500")}
              />
              <span className="min-w-0 flex-1">
                Paired with <span className="font-medium">{agent}</span>
                <span className="text-muted-foreground">{online ? " · listening" : " · reconnecting…"}</span>
              </span>
              <Button variant="outline" size="sm" onClick={() => void disconnectBridge()}>
                Disconnect
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              While paired, this tab plays the trainings waiting for a browser (oldest first) and the tests the agent asks for, on
              the cores you chose. Keep it open; other pages of the app are fine.
            </p>
            {exam && (
              <p role="status" className="rounded-lg border border-emerald-500/40 p-2">
                Testing “{exam.network}”: {exam.played} of {exam.games} game{exam.games === 1 ? "" : "s"} played
              </p>
            )}
            <MessageForm />
          </div>
        )}

        <BridgeLog />
      </CardContent>
    </Card>
  );
}

export function MessageForm({ id = "bridge-message" }: { id?: string }) {
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<BridgeMessageForm>({ resolver: zodResolver(BridgeMessageFormSchema), defaultValues: { text: "" } });
  const onSubmit = handleSubmit(async ({ text }) => {
    if (await sayToAgent(text)) reset({ text: "" });
  });
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-1">
      <Label htmlFor={id} className="text-xs">
        Tell the agent
      </Label>
      <div className="flex gap-2">
        <Input
          id={id}
          autoComplete="off"
          placeholder="Try 8 hidden units against hard"
          aria-invalid={errors.text ? true : undefined}
          aria-describedby={errors.text ? `${id}-error` : undefined}
          className="h-8"
          {...register("text")}
        />
        <Button type="submit" size="sm" disabled={isSubmitting}>
          Send
        </Button>
      </div>
      {errors.text && (
        <p id={`${id}-error`} className="text-xs text-destructive">
          {errors.text.message}
        </p>
      )}
    </form>
  );
}

function BridgeLog() {
  const [log] = useDeepSubject($labBridge, "log");
  const end = useRef<HTMLLIElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [log.length]);
  if (log.length === 0) return null;
  return (
    <ol aria-label="What the agent and this tab did" aria-live="polite" className="flex max-h-64 flex-col gap-1 overflow-y-auto rounded-lg bg-muted/40 p-2 text-xs">
      {log.map((line, index) => (
        <li
          key={line.id}
          ref={index === log.length - 1 ? end : undefined}
          className={cn("flex gap-2", line.failed && "text-destructive")}
        >
          <time dateTime={line.at} className="shrink-0 tabular-nums text-muted-foreground">
            {format(parseISO(line.at), "HH:mm:ss")}
          </time>
          <span className="shrink-0 font-medium">{WHO[line.who]}</span>
          <span className="min-w-0 break-words">{line.text}</span>
        </li>
      ))}
    </ol>
  );
}
