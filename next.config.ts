import { spawnSync } from "node:child_process";
import type { NextConfig } from "next";

// Build-time config. Like drizzle.config.ts and playwright.config.ts it reads process.env directly
// (the app itself only reads it through src/lib/env.ts and src/lib/public-env.ts).

/** "/projects/armata" or "" (served at the root). Changing it needs a rebuild / dev restart. */
function normalizeBasePath(raw: string | undefined): string {
  const value = (raw ?? "").trim().replace(/\/+$/, "");
  if (value === "") return "";
  if (!/^\/[A-Za-z0-9._~\-/]*$/.test(value)) {
    throw new Error(`NEXT_BASE_PATH must look like /projects/<slug>, got "${raw}"`);
  }
  return value;
}

/**
 * The hosts the dev server is reached through: PUBLIC_HOST (a comma-separated list, with or without a scheme, which
 * the box's admin passes), and APP_URL's host (.env: the app's public address). Without its host there, the dev
 * server refuses its own pages' scripts from that host: the pages never hydrate, and sign-in seems to do nothing
 * (#455: a dev server started without PUBLIC_HOST).
 */
function devOrigins(publicHost: string | undefined, appUrl: string | undefined): string[] {
  const hosts = (publicHost ?? "").split(",").map((host) => host.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, ""));
  try {
    if (appUrl) hosts.push(new URL(appUrl).host);
  } catch {
    // not a URL: src/lib/env.ts says so when the app starts
  }
  return [...new Set(hosts.filter(Boolean))];
}

const basePath = normalizeBasePath(process.env.NEXT_BASE_PATH);

function buildCommit() {
  return process.env.RAILWAY_GIT_COMMIT_SHA || spawnSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).stdout?.trim() || "";
}

const nextConfig: NextConfig = {
  output: "standalone",
  basePath,
  // inlined into server and client bundles; read through src/lib/public-env.ts
  env: { APP_BASE_PATH: basePath, BUILD_COMMIT: buildCommit() },
  // the public hosts the dev server is reached through (behind nginx), so HMR and /_next/* work
  allowedDevOrigins: devOrigins(process.env.PUBLIC_HOST, process.env.APP_URL),
  poweredByHeader: false,
  // Armata's unit icons (the site's artwork, fetched): drawings only, never a document that runs anything here
  async headers() {
    return [
      {
        source: "/armata-icons/:path*",
        headers: [
          { key: "Content-Security-Policy", value: "default-src 'none'; style-src 'unsafe-inline'; sandbox" },
          { key: "X-Content-Type-Options", value: "nosniff" },
        ],
      },
    ];
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
