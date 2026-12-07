/**
 * The app on Railway (Infrastructure as Code: `railway config plan`, then `railway config apply`). See
 * knowledge/railway.md: the first deploy's steps, the secrets to set once, the workers that aren't here.
 *
 * - web: the Next.js standalone server. The build fetches Armata's decoder (bundled into the lab's game worker)
 *   and its simulation (the server makes the lab's maps with it), and doesn't migrate (no database at build time);
 *   the migrations run before each deploy goes live. One replica: the lab bridge's hub and the rate limits are
 *   in the process's memory.
 * - postgres: Railway's. The app reaches it over the private network.
 */
import { defineRailway, github, postgres, preserve, service } from "railway/iac";

export default defineRailway((_ctx, project) => {
  const db = postgres("postgres");

  const web = service("web", {
    source: github("paulbrie/armata", { branch: "main" }),
    build: "npm run build:railway",
    preDeploy: "npm run migrate",
    // node itself, not `npm start` (which migrates again): Railway's SIGTERM reaches the server, which drains
    start: "node .next/standalone/server.js",
    healthcheck: "/api/health",
    healthcheckTimeout: 120,
    replicas: 1,
    env: {
      DATABASE_URL: db.env.DATABASE_URL,
      // the standalone server listens on $HOSTNAME: every interface, not the container's name
      HOSTNAME: "0.0.0.0",
      // secrets and settings set once in Railway (knowledge/railway.md), kept as they are by each apply
      JWT_SECRET: preserve(),
      CRON_SECRET: preserve(),
      AUTH_GOOGLE_ID: preserve(),
      AUTH_GOOGLE_SECRET: preserve(),
      SUPER_ADMIN_EMAILS: preserve(),
      // unset: https://$RAILWAY_PUBLIC_DOMAIN; set it for a custom domain
      APP_URL: preserve(),
    },
  });

  return project("armata", { resources: [db, web] });
});
