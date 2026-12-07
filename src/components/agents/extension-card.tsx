"use client";

import { useEffect, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { useDeepSubject } from "subjecto/react";
import { formatDistanceToNow, parseISO } from "date-fns";
import { Check, Copy, Download } from "lucide-react";
import { withBasePath } from "@/lib/base-path";
import { EXTENSION_ZIP_PATH } from "@/lib/extension";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CreateApiTokenRequestSchema } from "@/schemas/api/tokens";
import { $tokens } from "@/store/subjects";
import { createToken, dismissTokenSecret, loadTokens, revokeToken } from "@/store/actions/tokens";

/**
 * The browser extension: the chat over the game (instructions to your AI, its answers) on armata.game.
 * How to install it, and the tokens it signs in with (created here, shown once, revocable).
 */
export function ExtensionCard() {
  const [list] = useDeepSubject($tokens, "list");
  const [status] = useDeepSubject($tokens, "status");
  const [error] = useDeepSubject($tokens, "error");
  const [busyIds] = useDeepSubject($tokens, "busyIds");

  useEffect(() => {
    void loadTokens();
  }, []);

  return (
    <Card data-testid="extension-card">
      <CardHeader>
        <CardTitle>Browser extension: command your AI over the game</CardTitle>
        <CardDescription>
          A chat panel on armata.game: tell your AI what to do (&ldquo;in 2v2, focus red-2&rdquo;, &ldquo;hold the bridge&rdquo;). It reads
          your instruction within seconds, carries it out and answers.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6 text-sm lg:grid-cols-2">
        <ol className="flex list-decimal flex-col gap-2 pl-5">
          <li>
            <a href={withBasePath(EXTENSION_ZIP_PATH)} download className={buttonVariants({ variant: "secondary", size: "sm" })}>
              <Download aria-hidden />
              Download the extension
            </a>{" "}
            and unzip it.
          </li>
          <li>
            In Chrome, open <code>chrome://extensions</code>, turn on <b>Developer mode</b>, click <b>Load unpacked</b> and pick the
            unzipped folder.
          </li>
          <li>Create a token here, open the game on armata.game, and paste the token in the Commander panel.</li>
          <li>Click the extension&apos;s toolbar icon to show or hide the panel.</li>
          <li className="text-muted-foreground">
            The extension downloaded here works with this server only: its name and its panel&apos;s footer say which (&ldquo;Armata
            Commander (host)&rdquo;). One from another server shows that server&apos;s AIs: remove it in <code>chrome://extensions</code>.
          </li>
        </ol>

        <div className="flex flex-col gap-3">
          <CreateTokenForm />
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          <CreatedSecret />
          <div>
            <h3 className="font-medium">Your tokens</h3>
            {status === "ready" && list.length === 0 && <p className="text-muted-foreground">None yet.</p>}
            <ul className="mt-1 flex flex-col divide-y" data-testid="token-list">
              {list.map((token) => (
                <li key={token.id} className="flex items-center gap-2 py-2">
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">{token.name}</span>{" "}
                    <span className="text-muted-foreground">
                      ••••{token.hint} · {token.lastUsedAt ? `used ${formatDistanceToNow(parseISO(token.lastUsedAt), { addSuffix: true })}` : "never used"}
                    </span>
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busyIds.includes(token.id)}
                    onClick={() => {
                      if (window.confirm(`Revoke "${token.name}"? The extension using it is signed out.`)) void revokeToken(token.id);
                    }}
                  >
                    Revoke
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function CreateTokenForm() {
  const [creating] = useDeepSubject($tokens, "creating");
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm({ resolver: zodResolver(CreateApiTokenRequestSchema), defaultValues: { name: "Chrome" } });

  const onSubmit = handleSubmit(async (values) => {
    if (await createToken(values)) reset();
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-1.5">
      <Label htmlFor="token-name">New token</Label>
      <div className="flex gap-2">
        <Input
          id="token-name"
          autoComplete="off"
          placeholder="Which browser it's for"
          {...(errors.name ? { "aria-invalid": true, "aria-describedby": "token-name-error" } : {})}
          {...register("name")}
        />
        <Button type="submit" disabled={creating}>
          {creating ? "Creating…" : "Create token"}
        </Button>
      </div>
      {errors.name && (
        <p id="token-name-error" className="text-destructive">
          {errors.name.message}
        </p>
      )}
    </form>
  );
}

function CreatedSecret() {
  const [created] = useDeepSubject($tokens, "created");
  const [copied, setCopied] = useState(false);
  if (!created) return null;
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-emerald-600/40 bg-emerald-50 p-3 dark:bg-emerald-950/30" data-testid="token-secret">
      <Label htmlFor="token-secret">Your token: copy it now, it isn&apos;t shown again</Label>
      <div className="flex gap-2">
        <Input id="token-secret" readOnly value={created.secret} onFocus={(event) => event.target.select()} className="font-mono text-xs" />
        <Button
          variant="secondary"
          onClick={() => {
            void navigator.clipboard.writeText(created.secret).then(() => setCopied(true));
          }}
        >
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      <Button variant="ghost" size="sm" className="self-start" onClick={() => dismissTokenSecret()}>
        Done
      </Button>
    </div>
  );
}
