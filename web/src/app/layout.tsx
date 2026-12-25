import type { Metadata } from "next";
import { Atkinson_Hyperlegible, JetBrains_Mono, Noto_Sans_Devanagari } from "next/font/google";
import { SrAnnouncerProvider } from "@/components/SrAnnouncer";
import "./globals.css";

const atkinson = Atkinson_Hyperlegible({
  subsets: ["latin"],
  weight: ["400", "700"],
  variable: "--font-sans",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["500", "700"],
  variable: "--font-mono",
  display: "swap",
});

const notoDevanagari = Noto_Sans_Devanagari({
  subsets: ["devanagari"],
  weight: ["400", "700"],
  variable: "--font-devanagari",
  display: "swap",
});

export const metadata: Metadata = {
  title: "STEMSense — Interactive Textbook Reader & Diagram Explorer",
  description:
    "Flowing accessible textbook reader with synchronized neural speech, word-by-word highlighting, keyboard-operated diagram explanation nodes, and verified English/Hindi STEM math.",
  manifest: "/manifest.json",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      data-theme="paper"
      className={`${atkinson.variable} ${jetbrainsMono.variable} ${notoDevanagari.variable}`}
    >
      <body className="antialiased min-h-screen">
        <a href="#reader-main" className="skip-link">
          Skip to Textbook Reader
        </a>
        <SrAnnouncerProvider>{children}</SrAnnouncerProvider>
      </body>
    </html>
  );
}
