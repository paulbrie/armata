"use client";

import { useEffect, useId, useState } from "react";
import { useDeepSubject } from "subjecto/react";
import { formatDistanceToNowStrict } from "date-fns";
import { CloudUpload, Download, House, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { $auth, $lite } from "@/store/subjects";
import { deleteLiteServerSave, loadLiteFromServer, refreshLiteServerSaves, saveLiteToServer, setLiteServerSaveHome } from "@/store/actions/lite";

/**
 * #474, /lite's networks saved on the server: the networks as they are, with the settings and the chart, kept under a
 * name for any computer this person signs in on (the M1, the M5…). Load puts one in place of the page's, as Import does.
 * #667: an admin shows theirs on the home page (#669: its battle picks two of those shown to fight each other).
 */
export function SavedCard() {
  const [saves] = useDeepSubject($lite, "serverSaves");
  const [busy] = useDeepSubject($lite, "serverBusy");
  const [generation] = useDeepSubject($lite, "generation");
  const [user] = useDeepSubject($auth, "user");
  const admin = user?.role === "admin";
  const [name, setName] = useState("");
  const [confirming, setConfirming] = useState<string | null>(null);
  const id = useId();

  useEffect(() => {
    if ($lite.getValue().serverSaves === null) void refreshLiteServerSaves();
  }, []);

  const placeholder = `Generation ${generation}`;
  const save = async () => {
    if (await saveLiteToServer(name.trim() || placeholder)) setName("");
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Saved on the server</CardTitle>
        <CardDescription>
          The networks as they are now, with the settings and the chart, kept under a name: load them on any computer you sign
          in on. Loading replaces this page&apos;s networks (save these first if you want to keep them).
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <form
          className="flex flex-col gap-2 sm:flex-row sm:items-end"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <div className="flex flex-1 flex-col gap-1">
            <Label htmlFor={`${id}-name`}>Name</Label>
            <input id={`${id}-name`} className="h-8 w-full rounded-lg border bg-background px-2 text-sm" value={name} maxLength={80} placeholder={placeholder} onChange={(event) => setName(event.target.value)} />
          </div>
          <Button type="submit" disabled={busy !== null}>
            <CloudUpload aria-hidden />
            {busy === "save" ? "Saving…" : "Save on the server"}
          </Button>
        </form>

        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-medium">Your saves{saves ? ` (${saves.length})` : ""}</span>
          <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => void refreshLiteServerSaves()}>
            <RefreshCw aria-hidden />
            Refresh
          </Button>
        </div>
        {saves === null ? (
          <p className="text-sm text-muted-foreground">{busy === "list" ? "Reading…" : "Not read yet."}</p>
        ) : saves.length === 0 ? (
          <p className="text-sm text-muted-foreground">None yet.</p>
        ) : (
          <ul className="flex max-h-96 flex-col overflow-y-auto rounded-lg border" aria-label="Your saved networks">
            {saves.map((network) => (
              <li key={network.id} className="flex flex-col gap-2 border-b px-3 py-2 last:border-b-0 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{network.name}</div>
                  <div className="text-xs text-muted-foreground tabular-nums">
                    generation {network.generation} · hidden {network.hidden} · {network.units} units
                    {network.wins !== null && network.maps !== null ? ` · won ${network.wins}/${network.maps} last` : ""} ·{" "}
                    {formatDistanceToNowStrict(new Date(network.createdAt), { addSuffix: true })}
                    {network.home ? " · on the home page" : ""}
                  </div>
                </div>
                <div className="flex gap-2">
                  {admin && (
                    <Button
                      variant={network.home ? "secondary" : "ghost"}
                      size="sm"
                      aria-pressed={network.home}
                      title={network.home ? "On the home page: its battle may pick these networks. Take them off" : "Offer these networks to the home page's battle (it picks two of those shown)"}
                      disabled={busy !== null}
                      onClick={() => void setLiteServerSaveHome(network.id, !network.home)}
                    >
                      <House aria-hidden />
                      {network.home ? "On home" : "Show on home"}
                    </Button>
                  )}
                  <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => void loadLiteFromServer(network.id)}>
                    <Download aria-hidden />
                    Load
                  </Button>
                  {confirming === network.id ? (
                    <Button
                      variant="destructive"
                      size="sm"
                      disabled={busy !== null}
                      onClick={() => {
                        setConfirming(null);
                        void deleteLiteServerSave(network.id);
                      }}
                    >
                      Delete “{network.name.length > 16 ? `${network.name.slice(0, 16)}…` : network.name}”?
                    </Button>
                  ) : (
                    <Button variant="ghost" size="sm" aria-label={`Delete ${network.name}`} disabled={busy !== null} onClick={() => setConfirming(network.id)}>
                      <Trash2 aria-hidden />
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
