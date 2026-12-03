import { Suspense } from "react";
import type { Metadata } from "next";
import { Plus_Jakarta_Sans, JetBrains_Mono } from "next/font/google";
import { PlayerProvider } from "@/components/player/PlayerContext";
import YTMShell from "@/components/layout/YTMShell";
import "./globals.css";

const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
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
    <html lang="en" className={`dark ${jakarta.variable} ${jetbrainsMono.variable}`}>
      <body className="bg-[#030303] text-[#F1F1F1] font-sans min-h-screen antialiased">
        <PlayerProvider>
          <Suspense fallback={<div className="min-h-screen bg-[#030303]" />}>
            <YTMShell>{children}</YTMShell>
          </Suspense>
        </PlayerProvider>
      </body>
    </html>
  );
}
