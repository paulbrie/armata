"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useDeepSubject } from "subjecto/react";
import { format, parseISO } from "date-fns";
import { Check, Copy, Download } from "lucide-react";
import { withBasePath } from "@/lib/base-path";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { $auth, $networks } from "@/store/subjects";
import { loadExposedNetworks, openNetworksPage, setNetworkExposed } from "@/store/actions/networks";
import type { Exam } from "@/lib/armata/tnn/es";

/** Where `npm run lab:build` puts the player module (public/, served to anyone). */
export const PLAYER_MODULE_PATH = "/tnn/armata-tnn.mjs";
/** An exposed network's file (GET, anyone). */
export const networkFilePath = (id: string) => `/api/public/networks/${encodeURIComponent(id)}`;

const SNIPPET = `import { createTnnPlayer } from "./armata-tnn.mjs";

// a network's file from this page, and our player's briefing (GET /briefing, or battle_briefing)
const player = createTnnPlayer({ network, briefing });

// every player.decideEveryS seconds of battle (20), and once at the start:
const view = toPlain(/* our side's publication, decoded by observation.ts */);
for (const order of player.decide(view)) {
  battle.accept_order(side, playerId, JSON.stringify(order), false);
}`;

const examLine = (exam: Exam | null) =>
  exam ? `its exam: ${exam.wins} won, ${exam.losses} lost of ${exam.games} (average lead ${Math.round(exam.lead)})` : "no exam recorded";

/**
 * The public /networks page (#416): tiny nets their owners expose, for Armata's developer (or anyone) to download
 * and run with the player module; signed in, your own kept networks to choose from. One layout for all screens.
 */
export function NetworksView() {
  const [authStatus] = useDeepSubject($auth, "status");
  const [error] = useDeepSubject($networks, "error");

  useEffect(() => {
    void openNetworksPage();
  }, []);

  return (
    <section className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-8 sm:px-6">
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">Tiny nets for Armata</h1>
        <p className="max-w-3xl text-muted-foreground">
          Small neural networks trained here to command a side in{" "}
          <a href="https://www.armata.game" className="underline underline-offset-4">
            Armata
          </a>{" "}
          against its built-in AI. Each one is a few hundred numbers; the module below turns Armata&apos;s own briefing and views into
          Armata&apos;s own orders, with no server and nothing else to install.
        </p>
      </header>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <ExposedList />
        <RunCard />
      </div>

      {authStatus === "authenticated" ? (
        <MineCard />
      ) : authStatus === "anonymous" ? (
        <p className="text-sm text-muted-foreground">
          Trained some yourself?{" "}
          <Link href="/login?next=%2Fnetworks" className="underline underline-offset-4">
            Sign in
          </Link>{" "}
          to choose which to show here.
        </p>
      ) : null}
    </section>
  );
}

function ExposedList() {
  const [exposed] = useDeepSubject($networks, "exposed");
  const [status] = useDeepSubject($networks, "status");

  return (
    <Card data-testid="exposed-networks">
      <CardHeader>
        <CardTitle>Networks</CardTitle>
        <CardDescription>Each file holds the weights and says what the network reads and does.</CardDescription>
      </CardHeader>
      <CardContent className="text-sm">
        {status === "loading" && exposed.length === 0 && <p className="text-muted-foreground">Loading…</p>}
        {status === "error" && (
          <Button variant="outline" size="sm" onClick={() => void loadExposedNetworks()}>
            Try again
          </Button>
        )}
        {status === "ready" && exposed.length === 0 && <p className="text-muted-foreground">None shown yet.</p>}
        <ul className="flex flex-col divide-y">
          {exposed.map((network) => (
            <li key={network.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
              <span className="min-w-0 flex-1">
                <span className="font-medium">{network.name}</span>
                <span className="block text-muted-foreground">
                  version {network.inputVersion} · {network.hidden ? `${network.hidden} hidden` : "no hidden layer"} · {network.weightCount}{" "}
                  weights{network.generation !== null ? ` · generation ${network.generation}` : ""}
                </span>
                <span className="block text-muted-foreground">{examLine(network.exam)}</span>
              </span>
              <a
                href={withBasePath(networkFilePath(network.id))}
                download
                className={buttonVariants({ variant: "secondary", size: "sm" })}
                aria-label={`Download ${network.name}`}
              >
                <Download aria-hidden />
                JSON
              </a>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function RunCard() {
  const [copied, setCopied] = useState(false);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Run one</CardTitle>
        <CardDescription>In the worker that runs Armata&apos;s battle (a browser or Node), beside the built-in AI.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        <div>
          <a href={withBasePath(PLAYER_MODULE_PATH)} download className={buttonVariants({ variant: "secondary", size: "sm" })}>
            <Download aria-hidden />
            armata-tnn.mjs
          </a>
        </div>
        <div className="relative">
          <pre className="overflow-x-auto rounded-md border bg-muted p-3 text-xs leading-relaxed">
            <code>{SNIPPET}</code>
          </pre>
          <Button
            variant="ghost"
            size="icon"
            className="absolute top-1 right-1"
            aria-label={copied ? "Copied" : "Copy the example"}
            onClick={() => void navigator.clipboard.writeText(SNIPPET).then(() => setCopied(true))}
          >
            {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
          </Button>
        </div>
        <p className="text-muted-foreground">
          It plays as the games it trained on: the same inputs, the same orders, and <code>ready</code> in the preparation phase. A network
          of another version than the module knows is refused.
        </p>
      </CardContent>
    </Card>
  );
}

function MineCard() {
  const [mine] = useDeepSubject($networks, "mine");
  const [mineStatus] = useDeepSubject($networks, "mineStatus");
  const [busyIds] = useDeepSubject($networks, "busyIds");

  return (
    <Card data-testid="my-networks">
      <CardHeader>
        <CardTitle>Yours</CardTitle>
        <CardDescription>Tick the ones to show on this page: anyone can then download them. Untick to take one off.</CardDescription>
      </CardHeader>
      <CardContent className="text-sm">
        {mineStatus === "ready" && mine.length === 0 && (
          <p className="text-muted-foreground">
            You haven&apos;t kept any yet: train one in the{" "}
            <Link href="/lab" className="underline underline-offset-4">
              Lab
            </Link>
            .
          </p>
        )}
        <ul className="flex flex-col divide-y">
          {mine.map((network) => {
            const busy = busyIds.includes(network.id);
            const id = `expose-${network.id}`;
            return (
              <li key={network.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <input
                  id={id}
                  type="checkbox"
                  className="size-4 accent-primary"
                  checked={network.exposedAt !== null}
                  disabled={busy}
                  onChange={(event) => void setNetworkExposed(network.id, event.target.checked)}
                />
                <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer">
                  <span className="font-medium">{network.name}</span>{" "}
                  <span className="text-muted-foreground">
                    · version {network.inputVersion}
                    {network.exam ? ` · ${network.exam.wins}/${network.exam.games} won` : ""}
                    {network.exposedAt ? ` · shown since ${format(parseISO(network.exposedAt), "d MMM yyyy")}` : ""}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
