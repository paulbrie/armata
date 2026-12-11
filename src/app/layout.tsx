import type { Metadata } from "next";
import { Barlow_Condensed, Geist, Geist_Mono } from "next/font/google";
import { AppHeader } from "@/components/layout/app-header";
import { ApiConsole } from "@/components/layout/api-console";
import { BridgeWindow } from "@/components/lab/bridge-window";
import { SiteFooter } from "@/components/layout/site-footer";
import { Analytics } from "@/components/layout/analytics";
import { env } from "@/lib/env";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-sans",
  subsets: ["latin"],
});

// armata.game's display face (#429): tall condensed capitals, for titles
const display = Barlow_Condensed({ variable: "--font-display", subsets: ["latin"], weight: ["500", "600"] });

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: { default: "Armata", template: "%s · Armata" },
  description: "Armata web app",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // always dark: the app wears armata.game's look (globals.css, .dark)
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} ${display.variable} dark h-full antialiased`}>
      <body className="flex min-h-full flex-col bg-background text-foreground">
        <AppHeader />
        <main className="flex flex-1 flex-col">{children}</main>
        <SiteFooter />
        <BridgeWindow />
        <ApiConsole />
        {/* #922: Google Tag Manager, in production builds only */}
        {env.NODE_ENV === "production" && <Analytics />}
      </body>
    </html>
  );
}
