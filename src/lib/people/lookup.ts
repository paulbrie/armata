import { z } from "zod";
import { ClaudeCliError, CliResultSchema, runClaudeCli } from "@/lib/armata/commanders/claude-cli";
import { emailDomain } from "@/lib/people/profile";
import { LookupLinkSchema, type SignInProfile } from "@/schemas/entities/admin-user";

/**
 * #908: an admin's "Look them up" on someone who asks to join: Claude Code in print mode with the web (WebSearch,
 * WebFetch) and nothing else (no shell, no files, no MCP servers, no settings, no session), told who asks; it answers
 * who they probably are, how sure it is and the public pages it rests on, as structured output.
 */

export const LOOKUP_TIMEOUT_MS = 4 * 60 * 1000;

/** Who to look up: what they gave when they asked. */
export interface LookupSubject {
  email: string;
  name: string | null;
  profile: SignInProfile | null;
}

/** What Claude answers (no z.tuple: the CLI's JSON Schema has no prefixItems). */
export const LookupAnswerSchema = z.object({
  summary: z.string().min(1).max(1500),
  confidence: z.enum(["low", "medium", "high"]),
  links: z.array(LookupLinkSchema).max(8),
});
export type LookupAnswer = z.output<typeof LookupAnswerSchema>;

export const LOOKUP_SYSTEM = [
  "You help the admin of Armata decide whether to let someone in. Armata is a small website, in alpha, where people",
  "train tiny neural networks and AI agents to command a side in Armata, a real-time wargame (armata.game).",
  "Someone signed in with Google and asked to join. Search the public web for who they probably are: their work or",
  "studies, their organisation, public profiles (LinkedIn, GitHub, a personal site, papers, talks) and anything that",
  "shows an interest in games, AI or machine learning.",
  "",
  "Rules:",
  "- Use only public pages, and cite every page you rely on in `links` (title and URL; at most 8).",
  "- Tie a page to this person by the email, its domain or the organisation, not by the name alone. When the name is",
  "  common or several people share it, say so and keep the confidence low.",
  "- Report what helps decide on access: role, organisation, field, public work. Leave out private details (home",
  "  address, family, health, politics, religion, finances), even when a page shows them.",
  "- If you find nothing reliable, say that plainly: an empty result is a valid answer.",
  "",
  "Answer with `summary` (two to five sentences, plain text, in English), `confidence` (low, medium or high: how sure",
  "you are that the pages are this person) and `links`.",
].join("\n");

/** The message: the person as they asked. */
export function lookupMessage(subject: LookupSubject): string {
  const profile = subject.profile;
  const domain = emailDomain(subject.email);
  return [
    "Who asks to join:",
    `- email: ${subject.email}`,
    `- name (from Google): ${subject.name ?? "not given"}`,
    profile?.givenName || profile?.familyName ? `- given and family name: ${[profile.givenName, profile.familyName].filter(Boolean).join(" / ")}` : null,
    profile?.hostedDomain
      ? `- their Google account belongs to the Google Workspace of ${profile.hostedDomain} (a work or school account)`
      : profile?.freeMail
        ? `- ${domain} is a public mailbox: the address says nothing of an organisation`
        : `- the address is at ${domain}`,
    profile?.locale ? `- their Google account's language: ${profile.locale}` : null,
  ]
    .filter(Boolean)
    .join("\n");
}

/** The answer's JSON Schema for the CLI (without `$schema`: the CLI's validator doesn't know draft 2020-12's URI). */
export function lookupJsonSchema(): string {
  const schema = z.toJSONSchema(LookupAnswerSchema, { io: "input" }) as Record<string, unknown>;
  delete schema.$schema;
  return JSON.stringify(schema);
}

export function lookupArgs(options: { model?: string | null } = {}): string[] {
  const args = [
    "-p",
    "--output-format",
    "json",
    "--json-schema",
    lookupJsonSchema(),
    "--system-prompt",
    LOOKUP_SYSTEM,
    // the web and nothing else
    "--tools",
    "WebSearch,WebFetch",
    "--allowedTools",
    "WebSearch,WebFetch",
    "--strict-mcp-config",
    "--setting-sources",
    "",
    "--no-session-persistence",
  ];
  if (options.model) args.push("--model", options.model);
  return args;
}

/** Reads the CLI's result: the answer, links that aren't http(s) dropped, texts cut to their limits. */
export function parseLookupOutput(stdout: string): LookupAnswer {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout.trim());
  } catch {
    throw new ClaudeCliError(`claude printed no JSON result: ${stdout.trim().slice(0, 200) || "(nothing)"}`);
  }
  const result = CliResultSchema.safeParse(raw);
  if (!result.success) throw new ClaudeCliError("claude's result has an unexpected shape");
  if (result.data.is_error) throw new ClaudeCliError(`claude failed: ${result.data.result ?? result.data.subtype ?? "error"}`);
  let output = result.data.structured_output;
  if (output === undefined && result.data.result) {
    try {
      output = JSON.parse(result.data.result);
    } catch {
      throw new ClaudeCliError("claude answered without a structured lookup");
    }
  }
  const loose = z
    .object({ summary: z.string(), confidence: z.enum(["low", "medium", "high"]), links: z.array(z.object({ title: z.string(), url: z.string() })) })
    .safeParse(output);
  if (!loose.success) throw new ClaudeCliError("claude's lookup has an unexpected shape");
  const links = loose.data.links
    .filter((link) => /^https?:\/\//i.test(link.url) && LookupLinkSchema.shape.url.safeParse(link.url).success)
    .slice(0, 8)
    .map((link) => ({ title: link.title.trim().slice(0, 200) || link.url.slice(0, 200), url: link.url }));
  return LookupAnswerSchema.parse({ summary: loose.data.summary.trim().slice(0, 1500) || "Nothing found.", confidence: loose.data.confidence, links });
}

/** Runs the lookup: Claude with the web, a few minutes at most. */
export async function lookUpPerson(
  subject: LookupSubject,
  options: { bin: string; model?: string | null; spawn?: Parameters<typeof runClaudeCli>[0]["spawn"]; timeoutMs?: number },
): Promise<LookupAnswer> {
  const stdout = await runClaudeCli({
    bin: options.bin,
    args: lookupArgs({ model: options.model }),
    stdin: lookupMessage(subject),
    timeoutMs: options.timeoutMs ?? LOOKUP_TIMEOUT_MS,
    spawn: options.spawn,
  });
  return parseLookupOutput(stdout);
}
