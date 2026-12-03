import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const src = fileURLToPath(new URL("./src", import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@": src,
      // Next resolves it per layer; under vitest every module is "server", so stub it out
      "server-only": fileURLToPath(new URL("./src/test/server-only.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "extension/**/*.test.ts"],
    restoreMocks: true,
    unstubGlobals: true,
    // what src/lib/env.ts needs; services' database is an in-memory PGlite (src/test/pglite.ts), never this URL
    env: {
      NODE_ENV: "test",
      DATABASE_URL: "postgres://test:test@127.0.0.1:1/unused",
      JWT_SECRET: "test-secret-test-secret-test-secret-0123",
      LOG_LEVEL: "silent",
      APP_BASE_PATH: "",
    },
    testTimeout: 20_000,
  },
});
