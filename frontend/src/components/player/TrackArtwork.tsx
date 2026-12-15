"use client";

import { useEffect, useLayoutEffect, useState } from "react";

type ArtworkLayer = {
  trackId: string;
  src: string;
  token: number;
};

export default function TrackArtwork({
  trackId,
  src,
  alt,
  className = "",
  clipOverflow = true,
  stageMode = false,
  direction = "next",
}: {
  trackId: string;
  src: string | null;
  alt: string;
  className?: string;
  clipOverflow?: boolean;
  stageMode?: boolean;
  direction?: "next" | "prev";
}) {
  const [current, setCurrent] = useState<ArtworkLayer>(() => ({ trackId, src: src || "", token: 0 }));
  const [outgoing, setOutgoing] = useState<ArtworkLayer | null>(null);

  useLayoutEffect(() => {
    if (current.trackId !== trackId) {
      setOutgoing(current);
      setCurrent({ trackId, src: src || "", token: current.token + 1 });
    } else if (current.src !== (src || "")) {
      setCurrent({ ...current, src: src || "" });
    }
  }, [current, trackId, src]);

  useEffect(() => {
    if (!outgoing) return;
    const timeout = window.setTimeout(() => setOutgoing(null), 860);
    return () => window.clearTimeout(timeout);
  }, [outgoing]);

  return (
    <div
      data-direction={direction}
      className={`isolate ${clipOverflow ? "overflow-hidden" : "overflow-visible"} ${
        stageMode ? "track-artwork-stage" : ""
      } ${className}`}
      aria-hidden="true"
    >
      {outgoing?.src && (
        <img
          key={outgoing.token}
          src={outgoing.src}
          alt=""
          decoding="async"
          draggable={false}
          className={`track-artwork-layer track-artwork-exit ${stageMode ? "rounded-lg shadow-2xl" : ""}`}
        />
      )}
      {current.src && (
        <img
          key={current.token}
          src={current.src}
          alt={alt}
          decoding="async"
          draggable={false}
          className={`track-artwork-layer ${current.token > 0 ? "track-artwork-enter" : ""} ${
            stageMode ? "rounded-lg shadow-2xl" : ""
          }`}
        />
      )}
    </div>
  );
}
