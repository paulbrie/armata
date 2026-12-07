"use client";

import { useSearchParams } from "next/navigation";
import { buttonVariants } from "@/components/ui/button";
import { signInErrorMessage } from "@/schemas/api/google-auth";
import { safeRedirectPath } from "@/schemas/validators/redirect";
import { withBasePath } from "@/lib/base-path";

/** Signing in is Google's alone (#434): one button, and what a failed or waiting sign-in came back with. */
export function LoginForm() {
  const searchParams = useSearchParams();
  const next = searchParams.get("next");
  // a failed Google sign-in comes back as /login?error=<code>
  const error = signInErrorMessage(searchParams.get("error"));
  // #430: a request waiting for the admin is news, not a failure
  const waiting = searchParams.get("error") === "access_pending";
  // a full navigation (not fetch): the API redirects to Google and Google redirects back (a full load again, so no
  // cached client-side redirect to /login is reused)
  const googleHref = withBasePath(`/api/auth/google?next=${encodeURIComponent(safeRedirectPath(next))}`);

  return (
    <div className="flex flex-col gap-4">
      <a href={googleHref} className={buttonVariants({ size: "lg", className: "w-full" })}>
        <GoogleIcon />
        Continue with Google
      </a>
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
