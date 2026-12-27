import "server-only";
import { z } from "zod";

/**
 * The server environment, parsed once at boot (src/instrumentation.ts imports this module) and on
 * first use. The single place that reads process.env (plus src/lib/public-env.ts for the build-time
 * public subset): import `env` instead.
 */
export const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/, error: "DATABASE_URL must be a postgres:// URL" }),
  SESSION_TTL_HOURS: z.coerce.number().int().positive().max(24 * 90).default(168),
  CRON_SECRET: z.string().min(32, { error: "CRON_SECRET must be at least 32 characters" }).optional(),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  COOKIE_SECURE: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
  /**
   * Public origin the app is reached at ("https://example.com", no path): builds the OAuth redirect URI. On Railway,
   * unset means https://$RAILWAY_PUBLIC_DOMAIN (the service's domain).
   */
  APP_URL: z
    .url({ protocol: /^https?$/, error: "APP_URL must be an http(s) URL" })
    .transform((value) => new URL(value).origin)
    .optional(),
  /** Google sign-in (OAuth client of type "Web application"); the Google button is refused while unset. */
  AUTH_GOOGLE_ID: z.string().min(1).optional(),
  AUTH_GOOGLE_SECRET: z.string().min(1).optional(),
  /** Comma-separated emails that get the admin role when they sign in with Google. */
  SUPER_ADMIN_EMAILS: z
    .string()
    .default("")
    .transform((value) =>
      value
        .split(",")
        .map((email) => email.trim().toLowerCase())
        .filter(Boolean),
    )
    .pipe(z.array(z.email({ error: "SUPER_ADMIN_EMAILS must be a comma-separated list of emails" }))),
  // Armata (the game the agents play): its lobby, and the site the decoder comes from and /play links to
  ARMATA_LOBBY_URL: z.url({ protocol: /^https?$/ }).default("https://api.armata.game"),
  ARMATA_KEY: z.string().regex(/^ak_[a-f0-9]{48}$/i).optional(),
  ARMATA_OWNER_EMAIL: z.email().toLowerCase().optional(),
  ARMATA_SITE_URL: z.url({ protocol: /^https?$/ }).default("https://www.armata.game"),
  // the Claude Code CLI the agent worker asks for decisions (`claude -p`)
  CLAUDE_BIN: z.string().min(1).default("claude"),
  // the tiny nets' trainer (`npm run trainer`): Armata's simulation (`npm run armata:fetch -- --sim`), and
  // where it keeps the maps' starting states and each training's game files
  ARMATA_SIM_BIN: z.string().min(1).default("vendor/armata-sim/armata"),
  TNN_DIR: z.string().min(1).default(".tnn"),
  /**
   * Whether trainings may be played on this server, by `npm run trainer` (#456). Off: only in a person's browser
   * (/lab, on their computer), and a training that doesn't say where goes there. Default: off on Railway
   * (production runs no trainer: each game thread takes ~300 MB), on elsewhere.
   */
  SERVER_TRAINING: z.enum(["on", "off"]).default("on"),
  /**
   * The admins' web terminal (#428, /admin/terminal): a shell on this server in the browser, to log the Claude Code
   * CLI in where the app is deployed. Off unless "on": it runs anything an admin types, as the app's user.
   */
  ADMIN_TERMINAL: z.enum(["on", "off"]).default("off"),
  /**
   * Email (#430: each access request is mailed to the admins). An SMTP server as a URL,
   * "smtps://user:password@smtp.example.com:465" (or smtp:// with STARTTLS on 587); unset, nothing is sent.
   */
  SMTP_URL: z.url({ protocol: /^smtps?$/, error: "SMTP_URL must be an smtp:// or smtps:// URL" }).optional(),
  /** The sender, "Armata <armata@example.com>"; default armata@ the APP_URL's host. */
  MAIL_FROM: z.string().min(3).optional(),
  /** Who gets the access requests, comma-separated; default SUPER_ADMIN_EMAILS. */
  ACCESS_REQUEST_EMAILS: z
    .string()
    .optional()
    .transform((value) =>
      value === undefined
        ? undefined
        : value
            .split(",")
            .map((email) => email.trim().toLowerCase())
            .filter(Boolean),
    )
    .pipe(z.array(z.email({ error: "ACCESS_REQUEST_EMAILS must be a comma-separated list of emails" })).optional()),
});

export type Env = z.output<typeof EnvSchema>;

/** Parses an env-like record; empty strings count as unset. Throws a readable error on failure. */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const defined: Record<string, string | undefined> = Object.fromEntries(
    Object.entries(source).filter(([, value]) => value !== undefined && value !== ""),
  );
  // on Railway the public origin is the service's domain, unless APP_URL says otherwise (a custom domain)
  if (!defined.APP_URL && defined.RAILWAY_PUBLIC_DOMAIN) defined.APP_URL = `https://${defined.RAILWAY_PUBLIC_DOMAIN}`;
  // #456: production trains in people's browsers only, unless SERVER_TRAINING says otherwise
  const onRailway = Boolean(defined.RAILWAY_PROJECT_ID || defined.RAILWAY_ENVIRONMENT_ID || defined.RAILWAY_SERVICE_ID);
  if (!defined.SERVER_TRAINING && onRailway) defined.SERVER_TRAINING = "off";
  const result = EnvSchema.safeParse(defined);
  if (!result.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

/**
 * `next build` loads every route's module to collect its configuration, which parses this (#431). A build serves
 * nothing and queries nothing, and a Railway build may have no DATABASE_URL yet: there, a stand-in. The server
 * (another process, another phase) parses the real environment at boot and refuses to start without it.
 */
const BUILD_STAND_INS = {
  DATABASE_URL: "postgres://build@localhost:5432/build",
} as const;

/** The environment to parse: the process's own, with BUILD_STAND_INS filling the gaps while `next build` runs. */
export function environmentFor(source: Record<string, string | undefined>): Record<string, string | undefined> {
  if (source.NEXT_PHASE !== "phase-production-build") return source;
  const filled = { ...source };
  for (const [key, value] of Object.entries(BUILD_STAND_INS)) if (!filled[key]) filled[key] = value;
  return filled;
}

export const env: Env = parseEnv(environmentFor(process.env));

/** Child processes such as the terminal and commander have no use for the registration key. */
export function childEnvironment(): NodeJS.ProcessEnv {
  const child = { ...process.env };
  delete child.ARMATA_KEY;
  return child;
}

export function opsFlags(source: Record<string, string | undefined>) {
  return {
    ARMATA_KEY: Boolean(source.ARMATA_KEY) || source.OPS_KEY_PRESENT === "1",
    ARMATA_OWNER_EMAIL: Boolean(source.ARMATA_OWNER_EMAIL),
    ARMATA_LOBBY_URL: Boolean(source.ARMATA_LOBBY_URL),
    lobbyOverridden: Boolean(source.ARMATA_LOBBY_URL && source.ARMATA_LOBBY_URL !== "https://api.armata.game"),
    AGENT_WORKER: Boolean(source.AGENT_WORKER),
  };
}

export const deploymentFlags = opsFlags(process.env);
export const deployedCommit = process.env.RAILWAY_GIT_COMMIT_SHA || process.env.BUILD_COMMIT || null;
