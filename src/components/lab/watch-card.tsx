"use client";

import { useEffect } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm, useWatch } from "react-hook-form";
import { useDeepSubject, useSubject } from "subjecto/react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { BattleReplay } from "@/components/lab/battle-replay";
import { DIFFICULTY_TEXT } from "@/components/lab/difficulty";
import {
  AI_DIFFICULTIES,
  NEW_TRAINING_DIFFICULTY,
  WHOLE_GAME_S,
  WatchGameFormSchema,
  type AiDifficulty,
  type PublicNetwork,
  type PublicTraining,
} from "@/schemas/entities/tnn";
import { $lab, $watch } from "@/store/subjects";
import { closeWatch, stopWatching, watchGame } from "@/store/actions/lab-watch";

const selectClass = "h-8 w-full rounded-lg border bg-background px-2 text-sm";

/**
 * How a network's games were played: its training's settings, else the defaults (a whole battle, a decision every
 * 20 s, the game's default AI).
 */
export function gameSettingsOf(network: PublicNetwork, trainings: PublicTraining[]) {
  const config = trainings.find((training) => training.id === network.trainingId)?.config;
  return {
    decideEveryS: config?.decideEveryS ?? 20,
    maxS: config?.maxS ?? WHOLE_GAME_S,
    examSeed: config?.examMaps[0] ?? "101",
    difficulty: config?.difficulty ?? NEW_TRAINING_DIFFICULTY,
  };
}

/**
 * /lab's battle movie (#411): a kept network plays one game against the built-in AI in this browser, on
 * Armata's engine, as its training played them; both sides' units are drawn from above as it plays.
 */
export function WatchCard() {
  const [networks] = useDeepSubject($lab, "networks");
  const [trainings] = useDeepSubject($lab, "trainings");
  const [watch] = useSubject($watch);
  const {
    register,
    handleSubmit,
    setValue,
    getFieldState,
    control,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(WatchGameFormSchema),
    defaultValues: { networkId: "", seed: "101", difficulty: NEW_TRAINING_DIFFICULTY as AiDifficulty },
  });
  const networkId = useWatch({ control, name: "networkId" });
  const network = networks.find((item) => item.id === networkId) ?? null;
  const settings = network ? gameSettingsOf(network, trainings) : null;

  // the newest network by default; its training's first exam map and AI unless picked by hand
  useEffect(() => {
    if (!networkId && networks[0]) setValue("networkId", networks[0].id);
  }, [networkId, networks, setValue]);
  useEffect(() => {
    if (settings && !getFieldState("seed").isDirty) setValue("seed", settings.examSeed);
  }, [settings?.examSeed, setValue, getFieldState]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (settings && !getFieldState("difficulty").isDirty) setValue("difficulty", settings.difficulty);
  }, [settings?.difficulty, setValue, getFieldState]); // eslint-disable-line react-hooks/exhaustive-deps

  const onSubmit = handleSubmit((values) => {
    const picked = networks.find((item) => item.id === values.networkId);
    if (!picked) return;
    const { decideEveryS, maxS } = gameSettingsOf(picked, trainings);
    // a plain copy: the store's arrays are proxies, which a worker can't be sent
    void watchGame({
      title: `${picked.name} · map ${values.seed} · ${values.difficulty} AI`,
      seed: values.seed,
      weights: Array.from(picked.weights),
      hidden: picked.hidden,
      version: picked.inputVersion,
      decideEveryS,
      maxS,
      difficulty: values.difficulty,
    });
  });

  const busy = watch.phase === "starting" || watch.phase === "playing";
  return (
    <Card>
      <CardHeader>
        <CardTitle>Watch a game</CardTitle>
        <CardDescription>
          A kept network plays one game against the built-in AI in this browser, on Armata&apos;s engine, exactly as its training
          played them. Both sides&apos; units are drawn from above, a frame a second, while it plays.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {networks.length === 0 ? (
          <p className="text-sm text-muted-foreground">Keep a network from a training first: its best one, with Keep.</p>
        ) : (
          <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <Label htmlFor="watch-network">Network</Label>
              <select id="watch-network" className={selectClass} {...register("networkId")}>
                {networks.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1.5 sm:w-36">
              <Label htmlFor="watch-difficulty">Red&apos;s difficulty</Label>
              <select id="watch-difficulty" className={selectClass} {...register("difficulty")}>
                {AI_DIFFICULTIES.map((level) => (
                  <option key={level} value={level} title={DIFFICULTY_TEXT[level]}>
                    {level[0]!.toUpperCase() + level.slice(1)}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1.5 sm:w-32">
              <Label htmlFor="watch-seed">Map (seed)</Label>
              <Input
                id="watch-seed"
                inputMode="numeric"
                aria-invalid={errors.seed ? true : undefined}
                aria-describedby={errors.seed ? "watch-seed-error" : undefined}
                {...register("seed")}
              />
            </div>
            <div className="flex gap-2">
              <Button type="submit" disabled={busy}>
                {busy ? "Playing…" : "Watch"}
              </Button>
              {busy && (
                <Button type="button" variant="outline" onClick={() => stopWatching()}>
                  Stop
                </Button>
              )}
              {!busy && watch.phase !== "idle" && (
                <Button type="button" variant="ghost" onClick={() => closeWatch()}>
                  Close
                </Button>
              )}
            </div>
          </form>
        )}
        {errors.seed && (
          <p id="watch-seed-error" className="text-xs text-destructive">
            {errors.seed.message}
          </p>
        )}
        {settings && watch.phase === "idle" && (
          <p className="text-xs text-muted-foreground">
            Deciding every {settings.decideEveryS} s, games of up to {Math.round(settings.maxS / 60)} min (its training&apos;s settings;
            it trained against the {settings.difficulty} AI).
          </p>
        )}
        {watch.phase !== "idle" && (
          <div className="flex flex-col gap-3" data-testid="battle-watch">
            <p className="text-sm" role="status">
              <span className="font-medium">{watch.title}</span>{" "}
              <span className="text-muted-foreground">
                {watch.phase === "starting" && "· loading Armata's engine and the map…"}
                {watch.phase === "playing" && "· playing the game…"}
                {watch.phase === "done" &&
                  (watch.result
                    ? `· ${watch.result.finished ? (watch.result.result ?? "over") : "cut"} at ${Math.round(watch.result.timeS)} s, ${watch.result.scores.us}–${watch.result.scores.them}, played in ${Math.round(watch.result.ms / 100) / 10} s`
                    : `· ${watch.message ?? "stopped"}`)}
              </span>
            </p>
            {watch.phase === "failed" && (
              <p role="alert" className="text-sm text-destructive">
                {watch.message}
              </p>
            )}
            {watch.scene && <BattleReplay scene={watch.scene} frames={watch.frames} kills={watch.kills} live={watch.phase === "playing"} />}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
