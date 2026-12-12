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
}: {
  trackId: string;
  src: string | null;
  alt: string;
  className?: string;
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
    const timeout = window.setTimeout(() => setOutgoing(null), 340);
    return () => window.clearTimeout(timeout);
  }, [outgoing]);

  return (
    <div className={`isolate overflow-hidden ${className}`} aria-hidden="true">
      {outgoing?.src && (
        <img
          key={outgoing.token}
          src={outgoing.src}
          alt=""
          decoding="async"
          draggable={false}
          className="track-artwork-layer track-artwork-exit"
        />
      )}
      {current.src && (
        <img
          key={current.token}
          src={current.src}
          alt={alt}
          decoding="async"
          draggable={false}
          className={`track-artwork-layer ${current.token > 0 ? "track-artwork-enter" : ""}`}
        />
      )}
    </div>
  );
}
