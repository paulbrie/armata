import { execFileSync } from "node:child_process";
import { e2eUser } from "./user";

/** Makes sure the smoke user exists with the known password (creates it, or resets its password). */
export default function globalSetup(): void {
  execFileSync(
    "npm",
    ["run", "-s", "user:create", "--", "--email", e2eUser.email, "--password", e2eUser.password, "--reset"],
    { stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, LOG_LEVEL: "warn" } },
  );
}
