/** Observe the host's existing request, never probe the game from a diagnostics route. */
export let lastBuild: { value: string; at: string } | null = null;

export function observeBuild(build: unknown) {
  const value = typeof build === "string" ? build : JSON.stringify(build);
  if (value) lastBuild = { value: value.slice(0, 1024), at: new Date().toISOString() };
}
