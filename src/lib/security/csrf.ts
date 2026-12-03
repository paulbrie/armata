/**
 * Double-submit CSRF: src/proxy.ts hands every visitor a random token in a readable cookie; mutating
 * requests must echo it in the x-csrf-token header (BaseApiClient does). Another site can make the
 * browser send the cookie but can't read it to set the header.
 */

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function isMutatingMethod(method: string): boolean {
  return MUTATING_METHODS.has(method.toUpperCase());
}

export function generateCsrfToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Constant-time comparison of the cookie and header values; both must be present. */
export function csrfTokensMatch(cookieValue: string | undefined, headerValue: string | null | undefined): boolean {
  if (!cookieValue || !headerValue || cookieValue.length !== headerValue.length) return false;
  let diff = 0;
  for (let i = 0; i < cookieValue.length; i++) {
    diff |= cookieValue.charCodeAt(i) ^ headerValue.charCodeAt(i);
  }
  return diff === 0;
}
