import { publicEnv } from "@/lib/public-env";

/**
 * Prefixes the base path for things Next doesn't prefix itself: fetch() URLs, plain <a href>, window.location.
 * (<Link href> and router.push/replace add it already: pass them "/dashboard", not this.)
 */
export function withBasePath(path: string, basePath: string = publicEnv.basePath): string {
  if (!path.startsWith("/")) throw new Error(`withBasePath expects an absolute path, got "${path}"`);
  return `${basePath}${path}`;
}
