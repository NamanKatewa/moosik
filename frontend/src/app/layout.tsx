import { Suspense } from "react";
import type { Metadata } from "next";
import {
  Anton,
  Archivo_Black,
  Bodoni_Moda,
  Figtree,
  Instrument_Serif,
  JetBrains_Mono,
  Outfit,
  Space_Grotesk,
  Syne,
  Unbounded,
} from "next/font/google";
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

const anton = Anton({
  subsets: ["latin"],
  weight: ["400"],
  variable: "--font-poster-anton",
  display: "swap",
});

const syne = Syne({
  subsets: ["latin"],
  weight: ["700", "800"],
  variable: "--font-poster-syne",
  display: "swap",
});

const archivoBlack = Archivo_Black({
  subsets: ["latin"],
  weight: ["400"],
  variable: "--font-poster-archivo",
  display: "swap",
});

const unbounded = Unbounded({
  subsets: ["latin"],
  weight: ["600", "800"],
  variable: "--font-poster-unbounded",
  display: "swap",
});

const spaceGrotesk = Space_Grotesk({
  subsets: ["latin"],
  weight: ["600", "700"],
  variable: "--font-poster-space",
  display: "swap",
});

const instrumentSerif = Instrument_Serif({
  subsets: ["latin"],
  weight: ["400"],
  style: ["normal", "italic"],
  variable: "--font-poster-serif",
  display: "swap",
});

const bodoniModa = Bodoni_Moda({
  subsets: ["latin"],
  weight: ["600", "700"],
  style: ["normal", "italic"],
  variable: "--font-poster-bodoni",
  display: "swap",
});

export const metadata: Metadata = {
  title: "moosik",
  description:
    "Bring taste back into your life. Experience music and art the way they were meant to be experienced.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`dark ${figtree.variable} ${jetbrainsMono.variable} ${outfit.variable} ${anton.variable} ${syne.variable} ${archivoBlack.variable} ${unbounded.variable} ${spaceGrotesk.variable} ${instrumentSerif.variable} ${bodoniModa.variable}`}
    >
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
