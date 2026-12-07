"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import { useDeepSubject } from "subjecto/react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoginRequestSchema } from "@/schemas/api/auth";
import { signInErrorMessage } from "@/schemas/api/google-auth";
import { safeRedirectPath } from "@/schemas/validators/redirect";
import { withBasePath } from "@/lib/base-path";
import { $auth } from "@/store/subjects";
import { login } from "@/store/actions/auth";

export function LoginForm() {
  const searchParams = useSearchParams();
  const next = searchParams.get("next");
  const [submitting] = useDeepSubject($auth, "submitting");
  const [loginError] = useDeepSubject($auth, "error");
  // a failed Google sign-in comes back as /login?error=<code>; a password attempt replaces it
  const error = loginError ?? (submitting ? null : signInErrorMessage(searchParams.get("error")));
  // #430: a request waiting for the admin is news, not a failure
  const waiting = !loginError && searchParams.get("error") === "access_pending";
  // a full navigation (not fetch): the API redirects to Google and Google redirects back
  const googleHref = withBasePath(`/api/auth/google?next=${encodeURIComponent(safeRedirectPath(next))}`);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(LoginRequestSchema),
    defaultValues: { email: "", password: "" },
  });

  // a full load, not router.replace: while signed out, the header's links were prefetched and their redirect to
  // /login cached; a client navigation would reuse it and stay on /login (production builds prefetch, dev doesn't)
  const onSubmit = handleSubmit((values) => login(values, { navigate: (href) => window.location.replace(withBasePath(href)), next }));

  return (
    <div className="flex flex-col gap-4">
      <a href={googleHref} className={buttonVariants({ variant: "secondary", size: "lg", className: "w-full" })}>
        <GoogleIcon />
        Continue with Google
      </a>
      <div className="flex items-center gap-3 text-xs text-muted-foreground" aria-hidden>
        <span className="h-px flex-1 bg-border" />
        or
        <span className="h-px flex-1 bg-border" />
      </div>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            type="email"
            autoComplete="username"
            inputMode="email"
            aria-invalid={errors.email ? true : undefined}
            aria-describedby={errors.email ? "email-error" : undefined}
            {...register("email")}
          />
          {errors.email && (
            <p id="email-error" className="text-sm text-destructive">
              {errors.email.message}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="password">Password</Label>
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            aria-invalid={errors.password ? true : undefined}
            aria-describedby={errors.password ? "password-error" : undefined}
            {...register("password")}
          />
          {errors.password && (
            <p id="password-error" className="text-sm text-destructive">
              {errors.password.message}
            </p>
          )}
        </div>
        {error &&
          (waiting ? (
            <p role="status" className="rounded-md bg-muted px-3 py-2 text-sm">
              {error}
            </p>
          ) : (
            <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          ))}
        <Button type="submit" size="lg" disabled={submitting}>
          {submitting ? "Signing in…" : "Sign in"}
        </Button>
      </form>
    </div>
  );
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden focusable="false">
      <path
        fill="#4285F4"
        d="M23.52 12.27c0-.85-.08-1.67-.22-2.45H12v4.64h6.46a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.58-5.17 3.58-8.81z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.96-1.07 7.94-2.92l-3.88-3c-1.07.72-2.45 1.15-4.06 1.15-3.13 0-5.78-2.11-6.72-4.95H1.27v3.1A12 12 0 0 0 12 24z"
      />
      <path fill="#FBBC05" d="M5.28 14.28a7.2 7.2 0 0 1 0-4.56v-3.1H1.27a12 12 0 0 0 0 10.76l4.01-3.1z" />
      <path
        fill="#EA4335"
        d="M12 4.77c1.76 0 3.35.61 4.6 1.8l3.44-3.44A11.53 11.53 0 0 0 12 0 12 12 0 0 0 1.27 6.62l4.01 3.1C6.22 6.88 8.87 4.77 12 4.77z"
      />
    </svg>
  );
}
