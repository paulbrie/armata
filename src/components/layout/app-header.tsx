"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bot, Boxes, BrainCircuit, Crosshair, Eye, FlaskConical, Gamepad2, LayoutDashboard, LogIn, LogOut, Newspaper, MessagesSquare, SquareTerminal, Swords, Users } from "lucide-react";
import { useDeepSubject } from "subjecto/react";
import { cn } from "@/lib/utils";
import { Button, buttonVariants } from "@/components/ui/button";
import { $adminUsers, $auth } from "@/store/subjects";
import { logout, stopViewingAs } from "@/store/actions/auth";
import { withBasePath } from "@/lib/base-path";
import { loadPendingCount } from "@/store/actions/admin-users";

export type HeaderVariant = "desktop" | "mobile";

/** How often an admin's open tab asks whether someone waits to be let in (#430). */
const PENDING_POLL_MS = 60_000;

/** Both layouts render the same bar; CSS shows the one that fits. */
export function AppHeader() {
  const [status] = useDeepSubject($auth, "status");
  const [user] = useDeepSubject($auth, "user");
  const admin = status === "authenticated" && user?.role === "admin";

  // #430: an admin's tab keeps the Users badge current (while it is visible, and as soon as it is again)
  useEffect(() => {
    if (!admin) return;
    const poll = () => {
      if (document.visibilityState === "visible") void loadPendingCount();
    };
    poll();
    const timer = setInterval(poll, PENDING_POLL_MS);
    document.addEventListener("visibilitychange", poll);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [admin]);

  return (
    <header className="border-b">
      <ImpersonationBanner />
      <HeaderBar variant="desktop" className="hidden md:flex" />
      <HeaderBar variant="mobile" className="flex md:hidden" />
    </header>
  );
}

/** One component, two variants: the same items (home, dashboard, who is signed in, sign in/out), sized for the screen. */
export function HeaderBar({ variant, className }: { variant: HeaderVariant; className?: string }) {
  const router = useRouter();
  const [status] = useDeepSubject($auth, "status");
  const [user] = useDeepSubject($auth, "user");
  const [superAdmin] = useDeepSubject($auth, "superAdmin");
  const compact = variant === "mobile";
  const signedIn = status === "authenticated" && user !== null;

  return (
    <div className={cn("mx-auto w-full max-w-5xl items-center gap-3", compact ? "h-12 gap-2 px-3" : "h-14 px-6", className)}>
      <Link href="/" className={cn("shrink-0 font-display font-semibold text-primary uppercase", compact ? "text-base tracking-[0.1em]" : "text-xl tracking-[0.2em]")}>
        Armata
      </Link>
      <nav aria-label="Main" className="ml-auto flex min-w-0 items-center gap-2">
        <Link
          href="/play"
          aria-label={compact ? "Play" : undefined}
          className={buttonVariants({ variant: "ghost", size: compact ? "icon" : "default" })}
        >
          <Gamepad2 aria-hidden />
          {!compact && "Play"}
        </Link>
        <Link
          href="/agents"
          aria-label={compact ? "Agents" : undefined}
          className={buttonVariants({ variant: "ghost", size: compact ? "icon" : "default" })}
        >
          <Bot aria-hidden />
          {!compact && "Agents"}
        </Link>
        {signedIn && (
          <Link
            href="/battles"
            aria-label={compact ? "Battles" : undefined}
            title="Your AIs' battles, each decision to inspect"
            className={buttonVariants({ variant: "ghost", size: compact ? "icon" : "default" })}
          >
            <Swords aria-hidden />
            {!compact && "Battles"}
          </Link>
        )}
        <Link
          href="/lab"
          aria-label={compact ? "Lab" : undefined}
          className={buttonVariants({ variant: "ghost", size: compact ? "icon" : "default" })}
        >
          <FlaskConical aria-hidden />
          {!compact && "Lab"}
        </Link>
        {signedIn && (
          <Link
            href="/training"
            aria-label={compact ? "Training" : undefined}
            title="West's networks trained in this browser, on Armata's engine"
            className={buttonVariants({ variant: "ghost", size: compact ? "icon" : "default" })}
          >
            <BrainCircuit aria-hidden />
            {!compact && "Training"}
          </Link>
        )}
        {signedIn && (
          <Link
            href="/armory"
            aria-label={compact ? "Armory" : undefined}
            title="Every unit Armata sells, with its figures and weapons"
            className={buttonVariants({ variant: "ghost", size: compact ? "icon" : "default" })}
          >
            <Crosshair aria-hidden />
            {!compact && "Armory"}
          </Link>
        )}
        <Link
          href="/networks"
          aria-label={compact ? "Networks" : undefined}
          className={buttonVariants({ variant: "ghost", size: compact ? "icon" : "default" })}
        >
          <Boxes aria-hidden />
          {!compact && "Networks"}
        </Link>
        {/* #919: progress notes, for anyone */}
        <Link
          href="/blog"
          aria-label={compact ? "Blog" : undefined}
          className={buttonVariants({ variant: "ghost", size: compact ? "icon" : "default" })}
        >
          <Newspaper aria-hidden />
          {!compact && "Blog"}
        </Link>
        {signedIn && user.role === "admin" && <UsersLink compact={compact} />}
        {signedIn && superAdmin && (
          <Link
            href="/admin/terminal"
            aria-label={compact ? "Terminal" : undefined}
            title="A shell on the server (super admins)"
            className={buttonVariants({ variant: "ghost", size: compact ? "icon" : "default" })}
          >
            <SquareTerminal aria-hidden />
            {!compact && "Terminal"}
          </Link>
        )}
        {signedIn && superAdmin && (
          <Link
            href="/admin/peer"
            aria-label={compact ? "Agents' threads" : undefined}
            title="Other parties' agents talking with ours (super admins)"
            className={buttonVariants({ variant: "ghost", size: compact ? "icon" : "default" })}
          >
            <MessagesSquare aria-hidden />
            {!compact && "Agents"}
          </Link>
        )}
        <Link
          href="/dashboard"
          aria-label={compact ? "Dashboard" : undefined}
          className={buttonVariants({ variant: "ghost", size: compact ? "icon" : "default" })}
        >
          <LayoutDashboard aria-hidden />
          {!compact && "Dashboard"}
        </Link>
        {signedIn ? (
          <>
            <span className={cn("min-w-0 truncate text-muted-foreground", compact ? "max-w-[9rem] text-xs" : "text-sm")} title={user.email}>
              {user.email}
            </span>
            <Button
              variant="outline"
              size={compact ? "icon" : "default"}
              aria-label={compact ? "Sign out" : undefined}
              onClick={() => logout({ navigate: (href) => router.replace(href) })}
            >
              <LogOut aria-hidden />
              {!compact && "Sign out"}
            </Button>
          </>
        ) : (
          <Link
            href="/login"
            aria-label={compact ? "Sign in" : undefined}
            className={buttonVariants({ variant: "outline", size: compact ? "icon" : "default" })}
          >
            <LogIn aria-hidden />
            {!compact && "Sign in"}
          </Link>
        )}
      </nav>
    </div>
  );
}

/**
 * #441: while a super admin views the app as someone else, a strip above the bar says so on every page (one strip
 * for both layouts: it wraps), with the way back.
 */
function ImpersonationBanner() {
  const [user] = useDeepSubject($auth, "user");
  const [impersonator] = useDeepSubject($auth, "impersonator");
  const [leaving] = useDeepSubject($auth, "leaving");
  const [error] = useDeepSubject($auth, "error");
  if (!user || !impersonator) return null;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-primary px-3 py-1.5 text-center text-sm text-primary-foreground"
      data-testid="impersonation-banner"
    >
      <Eye aria-hidden className="size-4 shrink-0" />
      <span className="min-w-0 break-all">
        Viewing the app as <strong>{user.email}</strong>
        <span className="hidden sm:inline"> (you are {impersonator.email})</span>
      </span>
      {error && <span className="font-medium">{error}</span>}
      {/* a plain button: the outline variant's dark-theme fill would win over these colours */}
      <button
        type="button"
        className="h-7 rounded-md bg-primary-foreground px-2.5 text-xs font-medium text-primary outline-none hover:bg-primary-foreground/85 focus-visible:ring-2 focus-visible:ring-primary-foreground/50 disabled:opacity-50"
        disabled={leaving}
        onClick={() => void stopViewingAs({ navigate: (href) => window.location.assign(withBasePath(href)) })}
      >
        Stop viewing as
      </button>
    </div>
  );
}

/** The admins' Users page, with how many people wait to be let in (#430). */
function UsersLink({ compact }: { compact: boolean }) {
  const [pending] = useDeepSubject($adminUsers, "pending");
  const waiting = pending ?? 0;
  const label = waiting > 0 ? `Users: ${waiting} waiting to be let in` : "Users";
  return (
    <Link
      href="/admin/users"
      aria-label={compact || waiting > 0 ? label : undefined}
      title={waiting > 0 ? label : "Who may sign in (admins)"}
      className={cn(buttonVariants({ variant: "ghost", size: compact ? "icon" : "default" }), "relative")}
      data-testid="users-link"
    >
      <Users aria-hidden />
      {!compact && "Users"}
      {waiting > 0 && (
        <span
          aria-hidden
          className="absolute -top-0.5 -right-0.5 grid min-w-4 place-items-center rounded-full bg-destructive px-1 text-[0.625rem] leading-4 font-semibold text-white tabular-nums"
        >
          {waiting > 99 ? "99+" : waiting}
        </span>
      )}
    </Link>
  );
}
