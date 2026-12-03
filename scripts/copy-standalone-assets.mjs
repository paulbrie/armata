/**
 * `output: "standalone"` leaves public/ and .next/static out of .next/standalone (they're meant for a CDN).
 * We serve them from the same server, so copy them in after `next build`.
 */
import { cpSync, existsSync } from "node:fs";

const standalone = ".next/standalone";
if (!existsSync(standalone)) {
  console.error(`[postbuild] ${standalone} is missing: is output: "standalone" still set in next.config.ts?`);
  process.exit(1);
}
cpSync(".next/static", `${standalone}/.next/static`, { recursive: true });
if (existsSync("public")) cpSync("public", `${standalone}/public`, { recursive: true });
console.log("[postbuild] copied .next/static and public/ into the standalone output");
