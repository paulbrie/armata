"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useDeepSubject } from "subjecto/react";
import { format, parseISO } from "date-fns";
import { Check, Copy, Download } from "lucide-react";
import { withBasePath } from "@/lib/base-path";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PopOut, PopOutButton, usePopOutWindow } from "@/components/layout/pop-out";
import { $auth, $networks } from "@/store/subjects";
import { loadExposedGroups, loadExposedNetworks, openNetworksPage, setGroupExposed, setNetworkExposed } from "@/store/actions/networks";
import { exposedLiteFilePath } from "@/services/client/lite-networks-api-client";
import { poolLabel } from "@/components/lite/pool-picker";
import { ModuleExplorerCard } from "@/components/networks/module-explorer";
import type { Exam } from "@/lib/armata/tnn/es";
import type { ExposedLiteNetwork } from "@/schemas/api/lite";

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
 * The public /networks page (#416): the battlegroups their owners show (/training's saves: a commander's network and
 * one per kind of unit, trained together) and, below, the single tiny nets of before, for Armata's developer (or anyone)
 * to download; signed in, your own to choose from. One layout for all screens.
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
        <h1 className="text-3xl font-semibold tracking-tight">Networks for Armata</h1>
        <p className="max-w-3xl text-muted-foreground">
          Small neural networks trained here to command a side in{" "}
          <a href="https://www.armata.game" className="underline underline-offset-4">
            Armata
          </a>
          , a real-time wargame, against its built-in AI. A battlegroup is nine of them, trained together: a commander that buys the
          army and sends each kind of unit to a zone with a stance, and one network per kind of unit that picks what each unit does.
          Each is one hidden layer of 16 neurons; about 7,500 weights in all, trained by evolution in players&apos; browsers.
        </p>
        <p className="max-w-3xl text-sm text-muted-foreground">
          Signed in, your own AIs can play any of them: pick one for an AI on the{" "}
          <PageLink href="/agents">Agents</PageLink> page.
        </p>
      </header>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <PopOut title="Battlegroups">
        <GroupsCard />
      </PopOut>
      {authStatus === "authenticated" && (
        <PopOut title="Your battlegroups">
          <MineGroupsCard />
        </PopOut>
      )}

      <h2 className="mt-4 text-xl font-semibold tracking-tight">Earlier: single tiny nets</h2>
      <p className="-mt-4 max-w-3xl text-sm text-muted-foreground">
        One network commanding the whole side, a few hundred weights each (#416), with a module that plays one in Armata&apos;s battle.
      </p>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <PopOut title="Networks">
          <ExposedList />
        </PopOut>
        <PopOut title="Run one">
          <RunCard />
        </PopOut>
      </div>
      <PopOut title="Inside armata-tnn.mjs">
        <ModuleExplorerCard />
      </PopOut>

      {authStatus === "authenticated" ? (
        <PopOut title="Your networks">
          <MineCard />
        </PopOut>
      ) : authStatus === "anonymous" ? (
        <p className="text-sm text-muted-foreground">
          Trained some yourself?{" "}
          <Link href="/login?next=%2Fnetworks" className="underline underline-offset-4">
            Sign in
          </Link>{" "}
          to choose which of yours to show here.
        </p>
      ) : null}
    </section>
  );
}

/**
 * A link to another page of the site. In a popped-out card (#866) the router is the opener's: a `<Link>` would take the
 * page away under it, and the window with it, so there it opens in a new tab instead.
 */
function PageLink({ href, children }: { href: string; children: ReactNode }) {
  const popped = usePopOutWindow();
  if (popped)
    return (
      <a href={withBasePath(href)} target="_blank" rel="noopener" className="underline underline-offset-4">
        {children}
      </a>
    );
  return (
    <Link href={href} className="underline underline-offset-4">
      {children}
    </Link>
  );
}

/**
 * #914: one of yours shown without your name (shown before #910 said ticking shows it, or by an admin): it says so, and
 * names you only when you ask.
 */
function ShowMyName({ name, busy, onShow }: { name: string; busy: boolean; onShow: () => void }) {
  return (
    <span className="flex items-center gap-2 text-xs text-muted-foreground">
      shown without your name
      <Button variant="outline" size="sm" disabled={busy} onClick={onShow} aria-label={`Show your name beside ${name}`}>
        Show my name
      </Button>
    </span>
  );
}

/** #910: who trained it, beside its name (their name as Google gave it; none known: a player). */
function TrainedBy({ name }: { name: string | null }) {
  return <span className="text-muted-foreground"> · trained by {name ?? "a player"}</span>;
}

/** "36 of 40 maps (generation 815): AI easy 10/10 · Sentinel 6/10", or that it was never judged. */
function evaluationLine(group: ExposedLiteNetwork): string {
  if (group.wins === null || group.maps === null) return "not judged yet";
  const each = Object.entries(group.against ?? {})
    .map(([entry, { wins, maps }]) => `${poolLabel(entry, null)} ${wins}/${maps}`)
    .join(" · ");
  return `last evaluation${group.judged !== null ? ` (generation ${group.judged})` : ""}: ${group.wins} of ${group.maps} maps won${each ? `, ${each}` : ""}`;
}

function GroupsCard() {
  const [groups] = useDeepSubject($networks, "groups");
  const [status] = useDeepSubject($networks, "groupsStatus");

  return (
    <Card data-testid="battlegroups">
      <CardHeader>
        <CardTitle>Battlegroups</CardTitle>
        <CardAction>
          <PopOutButton />
        </CardAction>
        <CardDescription>
          Each file holds the nine networks and the settings they were trained with: Import it in{" "}
          <PageLink href="/training">
            Training
          </PageLink>{" "}
          to watch it fight or train it further. Evaluations are on maps it never trained on.
        </CardDescription>
      </CardHeader>
      <CardContent className="text-sm">
        {status === "loading" && groups.length === 0 && <p className="text-muted-foreground">Loading…</p>}
        {status === "error" && (
          <Button variant="outline" size="sm" onClick={() => void loadExposedGroups()}>
            Try again
          </Button>
        )}
        {status === "ready" && groups.length === 0 && <p className="text-muted-foreground">None shown yet.</p>}
        <ul className="flex flex-col divide-y">
          {groups.map((group) => (
            <li key={group.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
              <span className="min-w-0 flex-1">
                <span className="font-medium">{group.name}</span>
                <TrainedBy name={group.trainedBy} />
                <span className="block text-muted-foreground">
                  generation {group.generation} · {group.networks} networks · {group.weights.toLocaleString("en-US")} weights · {group.hidden} hidden
                  each · shown since {format(parseISO(group.exposedAt), "d MMM yyyy")}
                </span>
                <span className="block text-muted-foreground">{evaluationLine(group)}</span>
              </span>
              <a
                href={withBasePath(exposedLiteFilePath(group.id))}
                download={`${group.name}.json`}
                className={buttonVariants({ variant: "secondary", size: "sm" })}
                aria-label={`Download ${group.name}`}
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

function MineGroupsCard() {
  const [mine] = useDeepSubject($networks, "mineGroups");
  const [mineStatus] = useDeepSubject($networks, "mineGroupsStatus");
  const [busyIds] = useDeepSubject($networks, "busyIds");

  return (
    <Card data-testid="my-battlegroups">
      <CardHeader>
        <CardTitle>Your battlegroups</CardTitle>
        <CardAction>
          <PopOutButton />
        </CardAction>
        <CardDescription>
          Your saves from Training: tick the ones to show above, with your name, where anyone can download them and play them with their AIs.
          Untick to take one off (the AIs that picked it keep it).
        </CardDescription>
      </CardHeader>
      <CardContent className="text-sm">
        {mineStatus === "ready" && mine.length === 0 && (
          <p className="text-muted-foreground">
            You haven&apos;t saved any yet: train one in{" "}
            <PageLink href="/training">
              Training
            </PageLink>{" "}
            and save it to the server.
          </p>
        )}
        <ul className="flex flex-col divide-y">
          {mine.map((save) => {
            const id = `show-${save.id}`;
            return (
              <li key={save.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <input
                  id={id}
                  type="checkbox"
                  className="size-4 accent-primary"
                  checked={save.exposed}
                  disabled={busyIds.includes(save.id)}
                  onChange={(event) => void setGroupExposed(save.id, event.target.checked)}
                />
                <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer">
                  <span className="font-medium">{save.name}</span>{" "}
                  <span className="text-muted-foreground">
                    · generation {save.generation}
                    {save.wins !== null && save.maps !== null ? ` · ${save.wins}/${save.maps} maps won` : ""} · saved{" "}
                    {format(parseISO(save.createdAt), "d MMM yyyy")}
                  </span>
                </label>
                {save.exposed && !save.named && (
                  <ShowMyName name={save.name} busy={busyIds.includes(save.id)} onShow={() => void setGroupExposed(save.id, true)} />
                )}
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}

function ExposedList() {
  const [exposed] = useDeepSubject($networks, "exposed");
  const [status] = useDeepSubject($networks, "status");

  return (
    <Card data-testid="exposed-networks">
      <CardHeader>
        <CardTitle>Networks</CardTitle>
        <CardAction>
          <PopOutButton />
        </CardAction>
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
                <TrainedBy name={network.trainedBy} />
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
  // popped out, the clipboard is that window's (the page's isn't focused)
  const popped = usePopOutWindow();

  return (
    <Card>
      <CardHeader>
        <CardTitle>Run one</CardTitle>
        <CardAction>
          <PopOutButton />
        </CardAction>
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
            onClick={() => void (popped ?? window).navigator.clipboard.writeText(SNIPPET).then(() => setCopied(true))}
          >
            {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
          </Button>
        </div>
        <p className="text-muted-foreground">
          It plays as the games it trained on: the same inputs, the same orders, and <code>ready</code> in the preparation phase. A network
          of another version than the module knows is refused. Its source, file by file, is below.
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
        <CardAction>
          <PopOutButton />
        </CardAction>
        <CardDescription>
          Tick the ones to show on this page, with your name: anyone can then download them and play them with their AIs. Untick to take one
          off (the AIs that picked it keep it).
        </CardDescription>
      </CardHeader>
      <CardContent className="text-sm">
        {mineStatus === "ready" && mine.length === 0 && (
          <p className="text-muted-foreground">
            You haven&apos;t kept any yet: train one in the{" "}
            <PageLink href="/lab">
              Lab
            </PageLink>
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
                {network.exposedAt !== null && !network.named && (
                  <ShowMyName name={network.name} busy={busy} onShow={() => void setNetworkExposed(network.id, true)} />
                )}
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
