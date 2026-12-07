import type { Metadata } from "next";
import { Suspense } from "react";
import { LoginForm } from "@/components/auth/login-form";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
  return (
    <section className="flex flex-1 items-start justify-center px-4 py-10 sm:items-center">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>
            <h1 className="text-xl font-semibold">Sign in</h1>
          </CardTitle>
          <CardDescription>With your Google account. A new account waits until an admin lets it in.</CardDescription>
        </CardHeader>
        <CardContent>
          {/* LoginForm reads ?next= (useSearchParams), so it renders at request time behind the boundary */}
          <Suspense fallback={<div className="h-10" aria-hidden />}>
            <LoginForm />
          </Suspense>
        </CardContent>
      </Card>
    </section>
  );
}
