/**
 * #908: the email an admin sends someone who asked to join, during the alpha: what they'd like to do with Armata. A
 * `mailto:` link (the admin's own mail client sends it, from their address) and the same text to copy.
 */

export interface AlphaMailInput {
  email: string;
  /** their first name, when Google gave one */
  firstName: string | null;
  /** the admin who writes (signs the mail); null leaves the signature out */
  from: string | null;
}

export function alphaInterestMail({ firstName, from }: AlphaMailInput): { subject: string; body: string } {
  return {
    subject: "Armata alpha: what brings you here?",
    body: [
      `Hi${firstName ? ` ${firstName}` : ""},`,
      "",
      "Thanks for asking to join Armata. We're in ALPHA: a small group of people, and things change every day (some of them break).",
      "",
      "Before I let you in, could you tell me a little about what you'd like to do with it during the alpha? For example:",
      "- train tiny neural networks in the Lab and see how far they get against Armata's AI,",
      "- pit a language model or an AI of your own against it,",
      "- watch the AIs play, or play Armata yourself,",
      "- or something else entirely.",
      "",
      "A line about you (your work, research, the games you play) helps me set things up for you.",
      "",
      "Thanks,",
      from ?? "The Armata team",
    ].join("\n"),
  };
}

/** The `mailto:` link that opens the admin's mail client on that email. */
export function alphaInterestMailto(input: AlphaMailInput): string {
  const { subject, body } = alphaInterestMail(input);
  return `mailto:${encodeURIComponent(input.email).replace("%40", "@")}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
