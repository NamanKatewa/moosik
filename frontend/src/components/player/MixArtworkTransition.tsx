"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { Music2 } from "lucide-react";
import { getArtworkSrc } from "@/lib/api";
import type { MixArtworkPair } from "./PlayerContext";

export type MixArtPhase = "split" | "finish";

const EASE = "cubic-bezier(0.32, 0.72, 0, 1)";

/**
 * The artwork stage during a mix. It picks up from the normal, full-size cover,
 * slides it a little left while the next cover slides in from the right, holds
 * both there, then slides the old one out and the new one into its place.
 */
export default function MixArtworkTransition({
  pair,
  phase,
}: {
  pair: MixArtworkPair;
  phase: MixArtPhase;
}) {
  const [spread, setSpread] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => setSpread(true), 32);
    return () => window.clearTimeout(t);
  }, []);

  const outgoingSrc = pair.outgoing.artwork_url
    ? getArtworkSrc(pair.outgoing.artwork_url, { maxRes: true }) ?? null
    : null;
  const incomingSrc = pair.incoming.artwork_url
    ? getArtworkSrc(pair.incoming.artwork_url, { maxRes: true }) ?? null
    : null;

  const layerStyle = (side: "outgoing" | "incoming"): CSSProperties => {
    const base: CSSProperties = {
      position: "absolute",
      aspectRatio: "1 / 1",
      overflow: "hidden",
      borderRadius: 8,
      boxShadow: "0 18px 50px rgba(0, 0, 0, 0.5)",
      transitionProperty: "left, top, width, transform, opacity",
      transitionTimingFunction: EASE,
      willChange: "left, top, width, transform, opacity",
    };

    if (phase === "finish") {
      return side === "outgoing"
        ? {
            ...base,
            width: "46%",
            left: "-146%",
            top: "27%",
            transform: "scale(0.9)",
            opacity: 0,
            transitionDuration: "840ms",
          }
        : {
            ...base,
            width: "100%",
            left: "0%",
            top: "0%",
            transform: "scale(1)",
            opacity: 1,
            transitionDuration: "840ms",
          };
    }

    if (!spread) {
      // Starting frame: the old cover is still where the normal stage had it.
      return side === "outgoing"
        ? {
            ...base,
            width: "100%",
            left: "0%",
            top: "0%",
            transform: "scale(1)",
            opacity: 1,
            transitionDuration: "760ms",
          }
        : {
            ...base,
            width: "46%",
            left: "146%",
            top: "27%",
            transform: "scale(0.9)",
            opacity: 0,
            transitionDuration: "760ms",
          };
    }

    // Held frame: both covers sitting side by side for the rest of the mix.
    return {
      ...base,
      width: "46%",
      left: side === "outgoing" ? "1%" : "53%",
      top: "27%",
      transform: "scale(1)",
      opacity: 1,
      transitionDuration: "760ms",
    };
  };

  const renderLayer = (side: "outgoing" | "incoming", src: string | null, alt: string) => (
    <div key={side} style={layerStyle(side)}>
      {src ? (
        <img
          src={src}
          alt={alt}
          decoding="async"
          draggable={false}
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center bg-white/5 text-white/30">
          <Music2 className="h-10 w-10" />
        </div>
      )}
    </div>
  );

  return (
    <div className="absolute inset-0 isolate overflow-visible" aria-hidden="true">
      {renderLayer("outgoing", outgoingSrc, pair.outgoing.title)}
      {renderLayer("incoming", incomingSrc, pair.incoming.title)}
    </div>
  );
}
