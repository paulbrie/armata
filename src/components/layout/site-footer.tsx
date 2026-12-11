import type { ReactNode } from "react";

/** #584: where to reach the person behind Armata Arena. */
const CONTACTS: { name: string; handle: string; href: string; icon: ReactNode }[] = [
  {
    name: "X",
    handle: "@aelythe",
    href: "https://x.com/aelythe",
    icon: (
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    ),
  },
  {
    name: "LinkedIn",
    handle: "paul-brie",
    href: "https://www.linkedin.com/in/paul-brie",
    icon: (
      <path d="M20.45 20.45h-3.56v-5.57c0-1.33-.03-3.04-1.85-3.04-1.86 0-2.14 1.45-2.14 2.94v5.67H9.34V9h3.42v1.56h.05c.48-.9 1.64-1.85 3.37-1.85 3.6 0 4.27 2.37 4.27 5.46zM5.34 7.43a2.06 2.06 0 1 1 0-4.13 2.06 2.06 0 0 1 0 4.13M7.12 20.45H3.56V9h3.56zM22.22 0H1.77C.79 0 0 .77 0 1.73v20.54C0 23.23.79 24 1.77 24h20.45c.98 0 1.78-.77 1.78-1.73V1.73C24 .77 23.2 0 22.22 0" />
    ),
  },
];

/**
 * Every page's footer (#584): a contact section, X and LinkedIn (each opens in a new tab). One layout for every screen:
 * side by side, wrapping under each other on a narrow one.
 */
export function SiteFooter() {
  return (
    <footer className="border-t border-[#73dbff]/15 bg-[#050f17] font-mono text-[#a9b0bb]" data-testid="site-footer">
      <section aria-labelledby="contact-me" className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-x-8 gap-y-4 px-5 py-8 sm:px-8">
        <div className="flex max-w-xl flex-col gap-1.5">
          <h2 id="contact-me" className="text-xs font-semibold tracking-[0.22em] text-[#73dbff] uppercase">
            Contact me
          </h2>
          <p className="text-sm leading-relaxed">Questions, ideas, a network to pit against the giants? Write to me on X or LinkedIn.</p>
        </div>
        <ul className="flex flex-wrap gap-3">
          {CONTACTS.map((contact) => (
            <li key={contact.name}>
              <a
                href={contact.href}
                target="_blank"
                rel="me noopener noreferrer"
                className="flex items-center gap-2.5 border border-[#73dbff]/40 px-4 py-2.5 text-sm text-[#e6f5ff] transition-colors hover:border-[#73dbff] hover:bg-[#73dbff]/10 focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-4 focus-visible:outline-[#73dbff]"
              >
                <svg aria-hidden viewBox="0 0 24 24" className="size-4 fill-current text-[#73dbff]">
                  {contact.icon}
                </svg>
                <span>
                  {contact.name} <span className="text-[#a9b0bb]">· {contact.handle}</span>
                </span>
                <span className="sr-only">(opens in a new tab)</span>
              </a>
            </li>
          ))}
        </ul>
      </section>
    </footer>
  );
}
