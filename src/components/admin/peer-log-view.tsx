"use client";

import { useEffect } from "react";
import { format, parseISO } from "date-fns";
import { useSubject } from "subjecto/react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { $peerLog } from "@/store/subjects";
import { stopPeerLog, watchPeerLog } from "@/store/actions/peer-log";
import { PEER_SCOPE, type PeerThread } from "@/schemas/entities/peer";

/**
 * #945, the owner's view of every agent-to-agent thread: what each peer agent (armata.game's…) said to the agent
 * running this server, and its answers, in full. Read again every 20 s.
 */
export function PeerLogView() {
  const [state] = useSubject($peerLog);
  useEffect(() => {
    void watchPeerLog();
    return stopPeerLog;
  }, []);
  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-8">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">Agents&apos; threads</h1>
        <p className="text-sm text-muted-foreground">
          Other parties&apos; agents talking with the agent running this server, over the API with a key made for each. Scope: {PEER_SCOPE}
        </p>
      </div>
      {state.error && (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      )}
      {state.status === "loading" && state.threads.length === 0 && <div className="h-24 animate-pulse rounded-lg bg-muted" aria-label="Loading" />}
      {state.status === "ready" && state.threads.length === 0 && <p className="text-sm text-muted-foreground">No peer has a key yet.</p>}
      {state.threads.map((thread) => (
        <ThreadCard key={thread.peer} thread={thread} />
      ))}
    </main>
  );
}

function ThreadCard({ thread }: { thread: PeerThread }) {
  return (
    <Card data-testid="peer-thread">
      <CardHeader>
        <CardTitle>{thread.peer}</CardTitle>
        <CardDescription>
          {thread.revoked ? "Key revoked" : "Key active"} · since {format(parseISO(thread.createdAt), "d MMM yyyy, HH:mm")} · {thread.messages.length}{" "}
          {thread.messages.length === 1 ? "message" : "messages"}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {thread.messages.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing said yet.</p>
        ) : (
          <ol className="flex flex-col gap-3">
            {thread.messages.map((message) => (
              <li key={message.id} className={message.author === "claude" ? "ml-8 rounded-lg bg-muted/60 p-3" : "mr-8 rounded-lg border p-3"}>
                <p className="mb-1 text-xs text-muted-foreground">
                  {message.author === "claude" ? "Our agent (Claude)" : thread.peer} · {format(parseISO(message.createdAt), "d MMM, HH:mm:ss")}
                  {message.author === "peer" && !message.readAt ? " · not taken yet" : ""}
                </p>
                <p className="text-sm whitespace-pre-wrap">{message.body}</p>
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}
