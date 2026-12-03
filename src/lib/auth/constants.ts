// Client-safe. Cookie names are prefixed (other apps share the host under other base paths) and every
// cookie is scoped to the base path.

export const SESSION_COOKIE = "armata_session";
export const CSRF_COOKIE = "armata_csrf";
export const CSRF_HEADER = "x-csrf-token";

export const JWT_ISSUER = "armata";
export const JWT_AUDIENCE = "armata";

/** Short-lived, signed record of an OAuth sign-in in progress (state, nonce, PKCE verifier, return path). */
export const OAUTH_FLOW_COOKIE = "armata_oauth";
