"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { format, formatDistanceToNow, parseISO } from "date-fns";
import { useDeepSubject } from "subjecto/react";
import { Boxes, Check, Copy, Download, Eye, Loader2, Mail, RefreshCw, Search, Trash2, Upload, UserMinus, UserPlus, X } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { $adminUsers, $auth, $networksTransfer } from "@/store/subjects";
import { importNetworksFile } from "@/store/actions/networks-transfer";
import {
  authorizeEmail,
  deleteUser,
  loadAdminUsers,
  lookUpUser,
  setUserAccess,
  setUserSeesAllNetworks,
  stopWatchingLookups,
  viewAs,
  watchLookupsIfRunning,
} from "@/store/actions/admin-users";
import { profileLine } from "@/lib/people/profile";
import { alphaInterestMail, alphaInterestMailto } from "@/lib/people/alpha-mail";
import { withBasePath } from "@/lib/base-path";
import { cn } from "@/lib/utils";
import { loadCurrentUser } from "@/store/actions/auth";
import { AuthorizeEmailRequestSchema } from "@/schemas/api/admin-users";
import type { AdminUser, PersonLookup } from "@/schemas/entities/admin-user";

/**
 * The admins' Users page (#430): who may sign in. A new Google account waits here until an admin accepts or declines
 * it; an admin can also authorise an email beforehand, take access away and give it back, and delete an account that
 * isn't authorised. One layout for all screens: each account is a row that wraps.
 */
export function UsersView() {
  const router = useRouter();
  const [list] = useDeepSubject($adminUsers, "list");
  const [status] = useDeepSubject($adminUsers, "status");
  const [error] = useDeepSubject($adminUsers, "error");
  const [me] = useDeepSubject($auth, "user");
  const [superAdmin] = useDeepSubject($auth, "superAdmin");

  useEffect(() => {
    // the header's user (its admin links)
    void loadCurrentUser({ navigate: (href) => router.replace(href), returnTo: "/admin/users" });
    // #908: a lookup started earlier (or by another admin) is read again until it ends
    void loadAdminUsers().then(watchLookupsIfRunning);
    return stopWatchingLookups;
  }, [router]);

  const waiting = list.filter((user) => user.status === "pending");
  const authorised = list.filter((user) => user.status === "approved");
  const refused = list.filter((user) => user.status === "denied");

  return (
    <section className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">Users</h1>
          <p className="text-sm text-muted-foreground">
            Who may sign in. A new Google account waits here until you accept it; the others never get past the sign-in page.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void loadAdminUsers()} disabled={status === "loading"}>
          <RefreshCw aria-hidden className={status === "loading" ? "animate-spin" : undefined} />
          Refresh
        </Button>
      </div>

      {error && (
        <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}

      {status === "loading" && list.length === 0 ? (
        <div className="h-40 animate-pulse rounded-xl bg-muted" aria-label="Loading" />
      ) : (
        <>
          <Card data-testid="users-waiting">
            <CardHeader>
              <CardTitle>
                Waiting for you{waiting.length > 0 && <span className="text-muted-foreground"> · {waiting.length}</span>}
              </CardTitle>
              <CardDescription>People who signed in with Google and aren&apos;t authorised yet.</CardDescription>
            </CardHeader>
            <CardContent>
              {waiting.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nobody is waiting.</p>
              ) : (
                <UserList users={waiting} me={me?.id ?? null} />
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Authorised</CardTitle>
              <CardDescription>
                They can sign in. Removing someone&apos;s access signs them out at once, stops their extension tokens and lab
                pairings, and their AIs stop being played.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-5">
              <AuthorizeEmailForm />
              {authorised.length > 0 && <UserList users={authorised} me={me?.id ?? null} />}
            </CardContent>
          </Card>

          {refused.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Declined or removed</CardTitle>
                <CardDescription>
                  They can&apos;t sign in. If they try again they stay here (the date shows their last try); deleting one lets
                  them ask again.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <UserList users={refused} me={me?.id ?? null} />
              </CardContent>
            </Card>
          )}
        </>
      )}

      {superAdmin && <NetworksTransferCard />}
    </section>
  );
}

/**
 * #441, super admins: every kept network as one file, and such a file from another server back in (this box's to
 * production). Owners go by email; the ones without an account here become the importer's.
 */
function NetworksTransferCard() {
  const [importing] = useDeepSubject($networksTransfer, "importing");
  const [result] = useDeepSubject($networksTransfer, "result");
  const [error] = useDeepSubject($networksTransfer, "error");
  return (
    <Card data-testid="networks-transfer">
      <CardHeader>
        <CardTitle>Networks between servers</CardTitle>
        <CardDescription>
          Every kept network as one file, the tiny nets and Training&apos;s, to import on another server (this one&apos;s to
          production): each goes to the account with its owner&apos;s email there, else to you. Networks already there are
          skipped, so importing twice is harmless.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          <a href={withBasePath("/api/admin/networks")} download className={buttonVariants({ variant: "outline", size: "sm" })}>
            <Download aria-hidden />
            Download every network
          </a>
          <label className={cn(buttonVariants({ variant: "outline", size: "sm" }), importing ? "pointer-events-none opacity-50" : "cursor-pointer")}>
            <Upload aria-hidden />
            {importing ? "Importing…" : "Import a file"}
            <input
              type="file"
              accept="application/json,.json"
              className="sr-only"
              disabled={importing}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void file.text().then(importNetworksFile);
              }}
            />
          </label>
        </div>
        {result && (
          <p className="text-sm" role="status">
            {result.imported} imported{result.toImporter > 0 && ` (${result.toImporter} of them yours: no account with their owner's email here)`}, {result.skipped}{" "}
            already here{result.full > 0 && `, ${result.full} of Training's not imported (their owner here keeps as many as an account may)`}.
          </p>
        )}
        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function AuthorizeEmailForm() {
  const [authorizing] = useDeepSubject($adminUsers, "authorizing");
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm({ resolver: zodResolver(AuthorizeEmailRequestSchema), defaultValues: { email: "" } });

  const onSubmit = handleSubmit(async ({ email }) => {
    if (await authorizeEmail(email)) reset();
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-2">
      <Label htmlFor="authorize-email">Authorise an email</Label>
      <div className="flex flex-wrap gap-2">
        <Input
          id="authorize-email"
          type="email"
          inputMode="email"
          autoComplete="off"
          placeholder="someone@example.com"
          className="min-w-0 flex-1 basis-56"
          aria-invalid={errors.email ? true : undefined}
          aria-describedby={errors.email ? "authorize-email-error" : "authorize-email-hint"}
          {...register("email")}
        />
        <Button type="submit" disabled={authorizing}>
          <UserPlus aria-hidden />
          {authorizing ? "Authorising…" : "Authorise"}
        </Button>
      </div>
      {errors.email ? (
        <p id="authorize-email-error" className="text-sm text-destructive">
          {errors.email.message}
        </p>
      ) : (
        <p id="authorize-email-hint" className="text-xs text-muted-foreground">
          Their first Google sign-in with this address lets them straight in.
        </p>
      )}
    </form>
  );
}

function UserList({ users, me }: { users: AdminUser[]; me: string | null }) {
  return (
    <ul className="flex flex-col divide-y">
      {users.map((user) => (
        <UserRow key={user.id} user={user} isMe={user.id === me} />
      ))}
    </ul>
  );
}

function When({ iso, prefix }: { iso: string; prefix: string }) {
  const date = parseISO(iso);
  return (
    <time dateTime={iso} title={format(date, "PPpp")}>
      {prefix} {formatDistanceToNow(date, { addSuffix: true })}
    </time>
  );
}

/** #441: a full page load (every store holds the super admin's things until then). */
const loadAfresh = (href: string) => window.location.assign(withBasePath(href));

function UserRow({ user, isMe }: { user: AdminUser; isMe: boolean }) {
  const [busyIds] = useDeepSubject($adminUsers, "busyIds");
  const [superAdmin] = useDeepSubject($auth, "superAdmin");
  // a two-step confirmation for what locks someone out or deletes their things
  const [confirming, setConfirming] = useState<"remove" | "delete" | null>(null);
  const busy = busyIds.includes(user.id);
  const locked = isMe || user.superAdmin;
  const how = user.googleLinked ? "Google" : "hasn't signed in yet";

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3" data-testid="user-row">
      {user.profile?.picture && (
        // Google's photo, as their sign-in gave it (#908); no referrer: Google's servers refuse some
        // eslint-disable-next-line @next/next/no-img-element
        <img src={user.profile.picture} alt="" referrerPolicy="no-referrer" className="size-9 shrink-0 rounded-full bg-muted" />
      )}
      <div className="min-w-0 flex-1 basis-60">
        <p className="truncate font-medium" title={user.email}>
          {user.email}
          {isMe && <span className="ml-2 text-xs font-normal text-muted-foreground">(you)</span>}
        </p>
        <p className="text-xs text-muted-foreground">
          {[user.name, user.role === "admin" ? (user.superAdmin ? "super admin" : "admin") : null, how].filter(Boolean).join(" · ")}
          {" · "}
          {user.accessRequestedAt && user.status !== "approved" ? (
            <When iso={user.accessRequestedAt} prefix="tried" />
          ) : (
            <When iso={user.createdAt} prefix="added" />
          )}
        </p>
        {user.profile && user.status !== "approved" && <p className="text-xs text-muted-foreground">{profileLine(user.email, user.profile)}</p>}
      </div>

      {confirming ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm">{confirming === "remove" ? "Remove their access?" : "Delete the account and everything it owns?"}</span>
          <Button
            variant="destructive"
            size="sm"
            disabled={busy}
            onClick={() => {
              setConfirming(null);
              void (confirming === "remove" ? setUserAccess(user.id, "denied") : deleteUser(user.id));
            }}
          >
            {confirming === "remove" ? "Remove" : "Delete"}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setConfirming(null)}>
            Cancel
          </Button>
        </div>
      ) : locked ? (
        <span className="text-xs text-muted-foreground">{isMe ? "Your own account" : "Always authorised (SUPER_ADMIN_EMAILS)"}</span>
      ) : (
        <div className="flex flex-wrap gap-2">
          {user.status !== "approved" && <AskingTools user={user} busy={busy} />}
          {user.status === "pending" && (
            <>
              <Button size="sm" disabled={busy} onClick={() => void setUserAccess(user.id, "approved")} aria-label={`Accept ${user.email}`}>
                <Check aria-hidden />
                Accept
              </Button>
              <Button variant="outline" size="sm" disabled={busy} onClick={() => void setUserAccess(user.id, "denied")} aria-label={`Decline ${user.email}`}>
                <X aria-hidden />
                Decline
              </Button>
            </>
          )}
          {user.status === "approved" && user.role !== "admin" && (
            <Button
              variant={user.seesAllNetworks ? "secondary" : "outline"}
              size="sm"
              disabled={busy}
              aria-pressed={user.seesAllNetworks}
              onClick={() => void setUserSeesAllNetworks(user.id, !user.seesAllNetworks)}
              aria-label={`${user.seesAllNetworks ? "Stop letting" : "Let"} ${user.email}'s AIs play any player's network`}
              title="Their AIs may play any player's network (tiny nets and Training networks), not only theirs and those shown on /networks. Owners' names aren't shown to them."
            >
              <Boxes aria-hidden />
              {user.seesAllNetworks ? "Sees every network ✓" : "Sees every network"}
            </Button>
          )}
          {user.status === "approved" && superAdmin && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void viewAs(user.id, { navigate: loadAfresh })}
              aria-label={`View the app as ${user.email}`}
              title="Use the app as this account sees it, until you stop (super admins)"
            >
              <Eye aria-hidden />
              View as
            </Button>
          )}
          {user.status === "approved" && (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => setConfirming("remove")} aria-label={`Remove access for ${user.email}`}>
              <UserMinus aria-hidden />
              Remove access
            </Button>
          )}
          {user.status === "denied" && (
            <>
              <Button variant="outline" size="sm" disabled={busy} onClick={() => void setUserAccess(user.id, "approved")} aria-label={`Give access to ${user.email}`}>
                <Check aria-hidden />
                Give access
              </Button>
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => setConfirming("delete")} aria-label={`Delete ${user.email}`}>
                <Trash2 aria-hidden />
                Delete
              </Button>
            </>
          )}
        </div>
      )}
      {user.lookup && user.status !== "approved" && <LookupResult lookup={user.lookup} name={user.name} />}
    </li>
  );
}

/**
 * #908, for someone who asks (or was declined): look them up on the web, and write to them, during the alpha, to ask
 * what they'd like to do (their own mail client opens on the text; or copy it).
 */
function AskingTools({ user, busy }: { user: AdminUser; busy: boolean }) {
  const [copied, setCopied] = useState(false);
  const running = user.lookup?.status === "running";
  const mail = { email: user.email, firstName: user.profile?.givenName ?? user.name?.split(/\s+/)[0] ?? null, from: null };
  const copy = async () => {
    const { subject, body } = alphaInterestMail(mail);
    try {
      await navigator.clipboard.writeText(`Subject: ${subject}\n\n${body}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // no clipboard (an insecure page): the mail link still works
    }
  };
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        disabled={busy || running}
        onClick={() => void lookUpUser(user.id)}
        aria-label={`Look up ${user.email} on the web`}
        title="Claude searches the public web for who they probably are (a minute or two)"
      >
        {running ? <Loader2 aria-hidden className="animate-spin" /> : <Search aria-hidden />}
        {running ? "Looking…" : user.lookup ? "Look again" : "Look them up"}
      </Button>
      <a
        href={alphaInterestMailto(mail)}
        className={buttonVariants({ variant: "outline", size: "sm" })}
        aria-label={`Email ${user.email} to ask what they'd like to do during the alpha`}
        title="Your mail client opens on an email asking what they'd like to do during the alpha"
      >
        <Mail aria-hidden />
        Email them
      </a>
      <Button variant="ghost" size="icon-sm" onClick={() => void copy()} aria-label="Copy the alpha email's text" title="Copy the email's text">
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      </Button>
    </>
  );
}

const CONFIDENCE = { low: "low confidence", medium: "medium confidence", high: "high confidence" } as const;

/**
 * #908: what the web lookup found: who they probably are, how sure, and the pages it rests on. #911: it is Claude's
 * reading of the web from what they typed into Google (the name is theirs to set, words in it may steer it): unverified,
 * shown beside that name, as they set it.
 */
function LookupResult({ lookup, name }: { lookup: PersonLookup; name: string | null }) {
  if (lookup.status === "running")
    return (
      <p className="basis-full text-xs text-muted-foreground" role="status">
        Looking them up on the web… (a minute or two)
      </p>
    );
  if (lookup.status === "failed")
    return (
      <p className="basis-full text-xs text-destructive" role="alert">
        The lookup failed: {lookup.error ?? "no reason given"}
      </p>
    );
  return (
    <div className="basis-full rounded-md border bg-muted/30 px-3 py-2 text-sm" data-testid="user-lookup">
      <p className="text-xs text-muted-foreground">
        On the web{lookup.confidence && <> · {CONFIDENCE[lookup.confidence]}</>}
        {lookup.finishedAt && (
          <>
            {" · "}
            <When iso={lookup.finishedAt} prefix="looked up" />
          </>
        )}
      </p>
      <p className="mt-1 text-xs text-muted-foreground">
        Looked up from the name they set on Google:{" "}
        <q className="break-all text-foreground" data-testid="user-lookup-name">
          {name?.trim() || "none"}
        </q>
      </p>
      <p className="mt-1 whitespace-pre-line">{lookup.summary}</p>
      {lookup.links.length > 0 && (
        <ul className="mt-1 flex flex-col gap-0.5 text-xs">
          {lookup.links.map((link) => (
            <li key={link.url} className="truncate">
              <a href={link.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4" title={link.url}>
                {link.title}
              </a>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-1 text-xs text-muted-foreground">
        Written by Claude from search results, unverified: open the pages before you decide.
      </p>
    </div>
  );
}
