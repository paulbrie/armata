/**
 * Where to go after login (`?next=`): only same-app paths ("/dashboard?tab=1"), never another origin
 * ("//evil.com", "/\\evil.com", "https://…") or a loop back to /login. Paths are relative to the base path.
 */
export function safeRedirectPath(candidate: string | null | undefined, fallback = "/dashboard"): string {
  if (!candidate || !candidate.startsWith("/") || candidate.startsWith("//") || candidate.includes("\\")) {
    return fallback;
  }
  const origin = "http://app.invalid";
  let url: URL;
  try {
    url = new URL(candidate, origin);
  } catch {
    return fallback;
  }
  if (url.origin !== origin || url.pathname === "/login") return fallback;
  return `${url.pathname}${url.search}${url.hash}`;
}
