import { z } from "zod";
import { EmailSchema, IsoDateTimeSchema, UuidSchema } from "@/schemas/common/primitives";
import { RoleSchema, UserStatusSchema } from "@/schemas/common/roles";

/**
 * #908: who asks, from their Google sign-in alone (kept at each request): what helps an admin decide without looking
 * anywhere else. Every field may be missing (Google leaves out what the account doesn't have).
 */
export const SignInProfileSchema = z.object({
  /** Google's profile photo (a URL on Google's servers) */
  picture: z.string().max(2048).nullable(),
  givenName: z.string().max(200).nullable(),
  familyName: z.string().max(200).nullable(),
  /** the Google Workspace domain the account belongs to (a work or school account), null for a personal one */
  hostedDomain: z.string().max(255).nullable(),
  /** the account's language (a BCP 47 tag, "en", "fr-FR") */
  locale: z.string().max(35).nullable(),
  /** "Chrome on macOS", from the request's user agent */
  device: z.string().max(80).nullable(),
  /** the email's domain is a public mailbox's (gmail.com, outlook.com…), not an organisation's */
  freeMail: z.boolean(),
  /** when they last asked (the profile is that sign-in's) */
  at: IsoDateTimeSchema,
});
export type SignInProfile = z.output<typeof SignInProfileSchema>;

/** One public page a lookup relied on. */
export const LookupLinkSchema = z.object({ title: z.string().max(200), url: z.url().max(2048) });

/**
 * #908: an admin's "Look them up": Claude searched the web for who this person probably is. Kept with the account;
 * `running` until the search ends (a running one older than LOOKUP_STALE_MS counts as failed).
 */
export const PersonLookupSchema = z.object({
  status: z.enum(["running", "done", "failed"]),
  startedAt: IsoDateTimeSchema,
  finishedAt: IsoDateTimeSchema.nullable(),
  /** a few sentences: who they probably are, what they do, and what it rests on */
  summary: z.string().max(1500).nullable(),
  /** how sure the match is: low when the name is common or nothing ties the pages to this email */
  confidence: z.enum(["low", "medium", "high"]).nullable(),
  links: z.array(LookupLinkSchema).max(8),
  /** why it failed */
  error: z.string().max(600).nullable(),
});
export type PersonLookup = z.output<typeof PersonLookupSchema>;

/** An account as the admins' Users page sees it (#430): who it is, whether it may sign in, how it signs in. */
export const AdminUserSchema = z.object({
  id: UuidSchema,
  email: z.email(),
  /** the name Google gave, when the account signed in with Google */
  name: z.string().nullable(),
  role: RoleSchema,
  status: UserStatusSchema,
  /** listed in SUPER_ADMIN_EMAILS: always authorised, an admin, and nobody can take that away here */
  superAdmin: z.boolean(),
  googleLinked: z.boolean(),
  /** the last time it tried to sign in while not authorised */
  accessRequestedAt: IsoDateTimeSchema.nullable(),
  createdAt: IsoDateTimeSchema,
  /** #908: from their last request's Google sign-in (null for an account that never asked since) */
  profile: SignInProfileSchema.nullable(),
  /** #908: the last web lookup an admin asked for */
  lookup: PersonLookupSchema.nullable(),
  /** #925: its agents may play any user's network (an admin's switch; admins always may) */
  seesAllNetworks: z.boolean(),
});

export type AdminUser = z.output<typeof AdminUserSchema>;

/** What an admin can decide about an account: let it in, or keep it out. */
export const AccessDecisionSchema = z.enum(["approved", "denied"]);
export type AccessDecision = z.output<typeof AccessDecisionSchema>;

/** Authorise an email before its owner ever signs in (with Google). */
export const AuthorizeEmailInputSchema = z.object({ email: EmailSchema });
export type AuthorizeEmailInput = z.input<typeof AuthorizeEmailInputSchema>;
