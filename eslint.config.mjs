import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // test output
    "coverage/**",
    "test-results/**",
    "playwright-report/**",
    // Armata's reference decoder (npm run armata:fetch), not ours
    "vendor/**",
    // the browser extension's bundles (npm run extension:build)
    "extension/dist/**",
    "extension/dist-test/**",
    // the lab's built game worker (npm run lab:build)
    "public/lab/**",
    "public/tnn/**",
  ]),
]);

export default eslintConfig;
