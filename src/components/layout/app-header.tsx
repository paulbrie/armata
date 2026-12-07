"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bot, Boxes, FlaskConical, Gamepad2, LayoutDashboard, LogIn, LogOut, SquareTerminal } from "lucide-react";
import { useDeepSubject } from "subjecto/react";
import { cn } from "@/lib/utils";
import { Button, buttonVariants } from "@/components/ui/button";
import { $auth } from "@/store/subjects";
import { logout } from "@/store/actions/auth";

export type HeaderVariant = "desktop" | "mobile";

/** Both layouts render the same bar; CSS shows the one that fits. */
export function AppHeader() {
  return (
    <header className="border-b">
      <HeaderBar variant="desktop" className="hidden md:flex" />
      <HeaderBar variant="mobile" className="md:hidden" />
    </header>
  );
}

/** One component, two variants: the same items (home, dashboard, who is signed in, sign in/out), sized for the screen. */
export function HeaderBar({ variant, className }: { variant: HeaderVariant; className?: string }) {
  const router = useRouter();
  const [status] = useDeepSubject($auth, "status");
  const [user] = useDeepSubject($auth, "user");
  const compact = variant === "mobile";
  const signedIn = status === "authenticated" && user !== null;

  return (
    <div className={cn("mx-auto w-full max-w-5xl items-center gap-3", compact ? "h-12 px-3" : "h-14 px-6", className)}>
      <Link href="/" className={cn("font-semibold tracking-tight", compact ? "text-base" : "text-lg")}>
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
        <Link
          href="/lab"
          aria-label={compact ? "Lab" : undefined}
          className={buttonVariants({ variant: "ghost", size: compact ? "icon" : "default" })}
        >
          <FlaskConical aria-hidden />
          {!compact && "Lab"}
        </Link>
        <Link
          href="/networks"
          aria-label={compact ? "Networks" : undefined}
          className={buttonVariants({ variant: "ghost", size: compact ? "icon" : "default" })}
        >
          <Boxes aria-hidden />
          {!compact && "Networks"}
        </Link>
        {signedIn && user.role === "admin" && (
          <Link
            href="/admin/terminal"
            aria-label={compact ? "Terminal" : undefined}
            title="A shell on the server (admins)"
            className={buttonVariants({ variant: "ghost", size: compact ? "icon" : "default" })}
          >
            <SquareTerminal aria-hidden />
            {!compact && "Terminal"}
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
            <span className={cn("truncate text-muted-foreground", compact ? "max-w-[9rem] text-xs" : "text-sm")} title={user.email}>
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
