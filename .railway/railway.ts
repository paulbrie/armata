/**
 * The app on Railway (Infrastructure as Code: `railway config plan`, then `railway config apply`). See
 * knowledge/railway.md: the first deploy's steps, the secrets to set once, the web terminal.
 *
 * - web: the Next.js standalone server and, beside it, the agent worker (scripts/railway-start.mjs). The build
 *   fetches Armata's decoder (bundled into the lab's game worker), its simulation (the server makes the lab's maps
 *   with it) and the Claude Code CLI (the worker's Claude commanders), and doesn't migrate (no database at build
 *   time); the migrations run before each deploy goes live. One replica: the lab bridge's hub, the rate limits
 *   and the admins' terminals are in the process's memory.
 * - data: the volume for what must outlive a deploy: Claude Code's login (made in the admins' web terminal,
 *   /admin/terminal) and the maps' cache.
 * - postgres: Railway's. The app reaches it over the private network.
 */
import { defineRailway, github, postgres, preserve, service, volume } from "railway/iac";

export default defineRailway((_ctx, project) => {
  const db = postgres("postgres");
  const data = volume("data");

  const web = service("web", {
    source: github("paulbrie/armata", { branch: "main" }),
    build: "npm run build:railway",
    preDeploy: "npm run migrate",
    // node itself, not `npm start` (which migrates again): Railway's SIGTERM reaches the server and the worker
    start: "node scripts/railway-start.mjs",
    healthcheck: "/api/health",
    healthcheckTimeout: 120,
    replicas: 1,
    domains: ["armata.paulbrie.com"],
    volumeMounts: { "/data": data },
    env: {
      DATABASE_URL: db.env.DATABASE_URL,
      // the standalone server listens on $HOSTNAME: every interface, not the container's name
      HOSTNAME: "0.0.0.0",
      APP_URL: "https://armata.paulbrie.com",
      // the admins' web terminal, to log Claude Code in; its login and settings on the volume
      ADMIN_TERMINAL: "on",
      CLAUDE_CONFIG_DIR: "/data/claude",
      // the build installs the CLI; a new deploy updates it (the volume isn't where it lives)
      DISABLE_AUTOUPDATER: "1",
      TNN_DIR: "/data/tnn",
      // secrets and settings set once in Railway (knowledge/railway.md), kept as they are by each apply
      CRON_SECRET: preserve(),
      AUTH_GOOGLE_ID: preserve(),
      AUTH_GOOGLE_SECRET: preserve(),
      SUPER_ADMIN_EMAILS: preserve(),
      // access requests by email (#430): the SMTP server, the sender, who gets them (default SUPER_ADMIN_EMAILS)
      SMTP_URL: preserve(),
      MAIL_FROM: preserve(),
      ACCESS_REQUEST_EMAILS: preserve(),
    },
  });

  return project("armata", { resources: [db, data, web] });
});
