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

/** PUBLIC_HOST may be a comma-separated list, with or without a scheme. */
function devOrigins(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((host) => host.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, ""))
    .filter(Boolean);
}

const basePath = normalizeBasePath(process.env.NEXT_BASE_PATH);

const nextConfig: NextConfig = {
  output: "standalone",
  basePath,
  // inlined into server and client bundles; read through src/lib/public-env.ts
  env: { APP_BASE_PATH: basePath },
  // the public hosts the dev server is reached through (behind nginx), so HMR and /_next/* work
  allowedDevOrigins: devOrigins(process.env.PUBLIC_HOST),
  poweredByHeader: false,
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
