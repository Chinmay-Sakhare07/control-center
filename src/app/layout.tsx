import type { Metadata } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import "./globals.css";

// Plex Sans is variable in weight and width: the width axis gives the condensed label cut
// (font-stretch: 85%) without loading a second family.
const plexSans = IBM_Plex_Sans({ variable: "--font-plex-sans", subsets: ["latin"], axes: ["wdth"] });
const plexMono = IBM_Plex_Mono({ variable: "--font-plex-mono", subsets: ["latin"], weight: ["400", "500"] });

export const metadata: Metadata = {
  title: "Command Center",
  description: "Uptime, databases, CI and seed activity for my projects",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${plexSans.variable} ${plexMono.variable}`}>
      <body className="min-h-dvh font-sans">{children}</body>
    </html>
  );
}
