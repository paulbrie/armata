import "server-only";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { mailer, type SendMail } from "@/lib/mail";
import { publicEnv } from "@/lib/public-env";
import { profileLine } from "@/lib/people/profile";
import type { SignInProfile } from "@/schemas/entities/admin-user";

const log = logger.child({ module: "notifications" });

/** Someone who signed in with Google and waits to be let in (#430). */
export interface AccessRequest {
  email: string;
  name: string | null;
  /** an earlier request of theirs was already mailed (they tried again a day later or more) */
  again: boolean;
  /** #908: who they are, as their Google sign-in tells */
  profile?: SignInProfile | null;
}

/** Where the admins answer: the Users page on the public origin (APP_URL), or the path alone without one. */
export function usersPageUrl(): string {
  return `${env.APP_URL ?? ""}${publicEnv.basePath}/admin/users`;
}

export function accessRequestMail(request: AccessRequest): { subject: string; text: string } {
  const who = request.name ? `${request.name} <${request.email}>` : request.email;
  return {
    subject: `Armata: ${request.name ?? request.email} asks to join${request.again ? " (again)" : ""}`,
    text: [
      `${who} signed in to Armata with Google and waits for your answer${request.again ? " (they asked before)" : ""}.`,
      ...(request.profile ? [`${profileLine(request.email, request.profile)}.`] : []),
      "",
      `Accept or decline: ${usersPageUrl()}`,
      "There you can also look them up on the web, or write to them to ask what they'd like to do during the alpha.",
      "",
      "You get this because your address is in ACCESS_REQUEST_EMAILS (or SUPER_ADMIN_EMAILS).",
    ].join("\n"),
  };
}

/**
 * Mails an access request to the admins (ACCESS_REQUEST_EMAILS, else SUPER_ADMIN_EMAILS). Never throws: a mail that
 * can't go out is logged, and the request still waits on the Users page (the header's badge counts it).
 */
export async function notifyAccessRequest(request: AccessRequest, send: SendMail | null = mailer()): Promise<boolean> {
  const to = env.ACCESS_REQUEST_EMAILS ?? env.SUPER_ADMIN_EMAILS;
  if (!send || to.length === 0) {
    log.info({ reason: send ? "no recipients" : "SMTP_URL unset" }, "access request not mailed");
    return false;
  }
  try {
    await send({ to, ...accessRequestMail(request) });
    log.info({ recipients: to.length }, "access request mailed");
    return true;
  } catch (error) {
    log.warn({ err: error instanceof Error ? error.message : String(error) }, "access request mail failed");
    return false;
  }
}
