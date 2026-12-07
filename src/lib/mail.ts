import "server-only";
import nodemailer, { type Transporter } from "nodemailer";
import { env } from "@/lib/env";

/**
 * Outgoing email (#430: access requests to the admins), over the SMTP server in SMTP_URL. Unset, `mailer()` is null
 * and nothing is sent. The transport is made once, on first use.
 */

export interface OutgoingMail {
  to: string[];
  subject: string;
  text: string;
}

export type SendMail = (mail: OutgoingMail) => Promise<void>;

let transport: Transporter | null = null;

/** The sender: MAIL_FROM, else armata@ the public host (or localhost). */
export function mailFrom(): string {
  if (env.MAIL_FROM) return env.MAIL_FROM;
  const host = env.APP_URL ? new URL(env.APP_URL).hostname : "localhost";
  return `Armata <armata@${host}>`;
}

/** How to send email here, or null when no SMTP server is configured. */
export function mailer(): SendMail | null {
  if (!env.SMTP_URL) return null;
  return async ({ to, subject, text }) => {
    transport ??= nodemailer.createTransport(env.SMTP_URL);
    await transport.sendMail({ from: mailFrom(), to, subject, text });
  };
}
