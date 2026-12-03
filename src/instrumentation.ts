/**
 * Runs once when the server starts. NEXT_RUNTIME is inlined by Next per runtime (the documented pattern,
 * and the one process.env read allowed outside src/lib/env.ts): the Node-only work lives in
 * instrumentation-node.ts so the edge compile never sees it.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { registerNode } = await import("./instrumentation-node");
    await registerNode();
  }
}
