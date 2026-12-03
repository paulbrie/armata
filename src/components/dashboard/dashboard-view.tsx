"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { format, formatDistanceToNow, parseISO } from "date-fns";
import { useDeepSubject } from "subjecto/react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { $auth } from "@/store/subjects";
import { loadCurrentUser } from "@/store/actions/auth";
import type { PublicUser } from "@/schemas/entities/user";

export function DashboardView() {
  const router = useRouter();
  const [user] = useDeepSubject($auth, "user");
  const [status] = useDeepSubject($auth, "status");
  const [error] = useDeepSubject($auth, "error");

  useEffect(() => {
    void loadCurrentUser({ navigate: (href) => router.replace(href), returnTo: "/dashboard" });
  }, [router]);

  return (
    <section className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-8 sm:px-6">
      <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
      {user ? (
        <CurrentUserCard user={user} />
      ) : error && status !== "loading" ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-destructive">
          {error}
          <Button variant="outline" size="sm" onClick={() => void loadCurrentUser()}>
            Retry
          </Button>
        </div>
      ) : (
        <div className="h-40 animate-pulse rounded-xl bg-muted" aria-label="Loading" />
      )}
    </section>
  );
}

function CurrentUserCard({ user }: { user: PublicUser }) {
  const createdAt = parseISO(user.createdAt);
  return (
    <Card className="max-w-xl">
      <CardHeader>
        <CardTitle>Signed in as {user.email}</CardTitle>
        <CardDescription>Your account</CardDescription>
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
          <dt className="text-muted-foreground">Email</dt>
          <dd data-testid="current-user-email">{user.email}</dd>
          <dt className="text-muted-foreground">Role</dt>
          <dd className="capitalize">{user.role}</dd>
          <dt className="text-muted-foreground">Member since</dt>
          <dd>
            <time dateTime={user.createdAt} title={format(createdAt, "PPpp")}>
              {format(createdAt, "PPP")} ({formatDistanceToNow(createdAt, { addSuffix: true })})
            </time>
          </dd>
        </dl>
      </CardContent>
    </Card>
  );
}
