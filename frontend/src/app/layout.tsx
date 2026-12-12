import { Suspense } from "react";
import type { Metadata } from "next";
import { Figtree, JetBrains_Mono, Outfit } from "next/font/google";
import { PlayerProvider } from "@/components/player/PlayerContext";
import YTMShell from "@/components/layout/YTMShell";
import "./globals.css";

const figtree = Figtree({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-sans",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

const outfit = Outfit({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-lyrics",
  display: "swap",
});

export const metadata: Metadata = {
  title: "moosik",
  description: "Local YouTube Music player and music telemetry console",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`dark ${figtree.variable} ${jetbrainsMono.variable} ${outfit.variable}`}>
      <body className="bg-[#030303] text-[#F1F1F1] font-sans min-h-screen antialiased">
        <Suspense fallback={<div className="min-h-screen bg-[#030303]" />}>
          <PlayerProvider>
            <YTMShell>{children}</YTMShell>
          </PlayerProvider>
        </Suspense>
      </body>
    </html>
  );
}
