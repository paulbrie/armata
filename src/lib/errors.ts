/**
 * Errors services throw; src/lib/api/route.ts turns them into JSON responses `{ error: { code, message } }`.
 * Client-safe (no server imports).
 */
export class AppError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class ValidationError extends AppError {
  constructor(
    message = "Invalid input",
    readonly issues: { path: string; message: string }[] = [],
  ) {
    super(message, 400, "validation_error");
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "Not signed in") {
    super(message, 401, "unauthorized");
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "Forbidden") {
    super(message, 403, "forbidden");
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Not found") {
    super(message, 404, "not_found");
  }
}

export class ConflictError extends AppError {
  constructor(message = "Already exists") {
    super(message, 409, "conflict");
  }
}

/** Something we asked didn't answer in time (a browser tab on the lab's bridge): 504. */
export class TimeoutError extends AppError {
  constructor(message = "No answer in time") {
    super(message, 504, "timeout");
  }
}

/** Something the server needs is missing or failing (a tool it runs): 503, try again later. */
export class UnavailableError extends AppError {
  constructor(message = "Unavailable") {
    super(message, 503, "unavailable");
  }
}

/** Too many of something in a while (a service's own limit, beside the proxy's per-route one): 429. */
export class RateLimitedError extends AppError {
  constructor(message = "Too many requests, try again later") {
    super(message, 429, "rate_limited");
  }
}

/**
 * A browser-facing sign-in redirect (OAuth) that failed: the callback sends the user to `/login?error=<code>`
 * (codes and their messages: SIGN_IN_ERRORS in src/schemas/api/google-auth.ts).
 */
export class SignInFlowError extends AppError {
  constructor(
    readonly reason:
      | "google_unavailable"
      | "google_cancelled"
      | "google_expired"
      | "google_unverified"
      | "google_failed"
      | "access_pending"
      | "access_denied",
    message: string,
  ) {
    super(message, reason === "google_unavailable" ? 503 : reason.startsWith("access_") ? 403 : 400, reason);
  }
}
