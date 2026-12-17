"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Compass, Loader2, Play, Radio, Sparkles } from "lucide-react";
import {
  ConstellationNode,
  ConstellationResponse,
  getArtworkSrc,
  getConstellation,
} from "@/lib/api";
import { usePlayer } from "@/components/player/PlayerContext";

interface ListeningConstellationProps {
  onStartRabbitHole?: (seed: { track: string; artist: string; video_id?: string | null }) => void;
}

export default function ListeningConstellation({
  onStartRabbitHole,
}: ListeningConstellationProps) {
  const { playTrackByQuery } = usePlayer();
  const [data, setData] = useState<ConstellationResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [focusedGenre, setFocusedGenre] = useState<string | null>(null);
  const [selectedNode, setSelectedNode] = useState<ConstellationNode | null>(null);
  const [canvasTick, setCanvasTick] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);
    getConstellation(34)
      .then((res) => {
        if (!cancelled) {
          setData(res);
          setSelectedNode(res.nodes[0] || null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : "Could not load constellation.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ro = new ResizeObserver(() => setCanvasTick((t) => t + 1));
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [data]);

  const nodeMap = useMemo(() => {
    const m = new Map<string, ConstellationNode>();
    for (const n of data?.nodes || []) m.set(n.id, n);
    return m;
  }, [data]);

  const activeFocusId = hoveredId || selectedNode?.id || null;

  const connectedEdges = useMemo(() => {
    if (!data || !activeFocusId) return [];
    return data.edges.filter(
      (e) => e.source === activeFocusId || e.target === activeFocusId
    );
  }, [data, activeFocusId]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !data) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = canvas.clientWidth || 720;
    const h = canvas.clientHeight || 420;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.scale(dpr, dpr);

    ctx.fillStyle = "#08090D";
    ctx.fillRect(0, 0, w, h);

    // Subtle cosmic dust dots
    ctx.fillStyle = "rgba(255,255,255,0.08)";
    for (let i = 0; i < 60; i++) {
      ctx.fillRect(((i * 173) % w), ((i * 251) % h), 1.2, 1.2);
    }

    const neighborIds = new Set<string>();
    if (activeFocusId) {
      neighborIds.add(activeFocusId);
      for (const e of connectedEdges) {
        neighborIds.add(e.source);
        neighborIds.add(e.target);
      }
    }

    // Draw edges
    for (const e of data.edges) {
      const a = nodeMap.get(e.source);
      const b = nodeMap.get(e.target);
      if (!a || !b) continue;
      const isHighlighted =
        activeFocusId && (e.source === activeFocusId || e.target === activeFocusId);
      ctx.beginPath();
      ctx.moveTo(a.x * w, a.y * h);
      ctx.lineTo(b.x * w, b.y * h);
      ctx.strokeStyle = isHighlighted
        ? "rgba(251, 191, 36, 0.65)"
        : activeFocusId
        ? "rgba(255, 255, 255, 0.04)"
        : "rgba(255, 255, 255, 0.12)";
      ctx.lineWidth = isHighlighted ? 1.8 : 1;
      ctx.stroke();
    }

    // Draw star nodes
    const maxHours = Math.max(...data.nodes.map((n) => n.hours), 1);
    for (const n of data.nodes) {
      const nx = n.x * w;
      const ny = n.y * h;
      const r = 4.5 + Math.sqrt(n.hours / maxHours) * 11;
      const focused =
        (!activeFocusId || neighborIds.has(n.id)) &&
        (!focusedGenre || n.primary_genre === focusedGenre || n.genres.includes(focusedGenre));
      const isSelected = selectedNode?.id === n.id;

      ctx.beginPath();
      ctx.arc(nx, ny, r + (isSelected ? 5 : 2), 0, Math.PI * 2);
      ctx.fillStyle = `hsla(${n.hue}, 82%, 62%, ${focused ? 0.18 : 0.04})`;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(nx, ny, r, 0, Math.PI * 2);
      ctx.fillStyle = `hsla(${n.hue}, 82%, 64%, ${focused ? 0.92 : 0.25})`;
      ctx.fill();

      if (isSelected || hoveredId === n.id) {
        ctx.strokeStyle = "#FFFFFF";
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }

      if (focused) {
        ctx.font = isSelected ? "bold 11px sans-serif" : "10px sans-serif";
        ctx.fillStyle = isSelected ? "#FFFFFF" : "rgba(255,255,255,0.78)";
        if (nx > w * 0.72) {
          ctx.textAlign = "right";
          ctx.fillText(n.artist, nx - r - 6, ny + 3);
        } else {
          ctx.textAlign = "left";
          ctx.fillText(n.artist, nx + r + 5, ny + 3);
        }
      }
    }
  }, [data, nodeMap, activeFocusId, connectedEdges, selectedNode, hoveredId, focusedGenre, canvasTick]);

  const hitTestNode = (clientX: number, clientY: number): ConstellationNode | null => {
    const canvas = canvasRef.current;
    if (!canvas || !data) return null;
    const rect = canvas.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    let best: ConstellationNode | null = null;
    let bestDist = 24;
    for (const n of data.nodes) {
      const dist = Math.hypot(n.x * rect.width - px, n.y * rect.height - py);
      if (dist < bestDist) {
        bestDist = dist;
        best = n;
      }
    }
    return best;
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-white tracking-tight">
            Listening Constellations
          </h2>
          <p className="text-xs text-[#AAAAAA]">
            Stars cluster by genre and connect through back-to-back listening sessions. Click any star to play or wander.
          </p>
        </div>
        {data && data.genres.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {data.genres.slice(0, 6).map((g) => {
              const active = focusedGenre === g.genre;
              return (
                <button
                  key={g.genre}
                  type="button"
                  onClick={() => setFocusedGenre(active ? null : g.genre)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-mono transition-colors ${
                    active
                      ? "border-white bg-white/15 text-white"
                      : "border-white/10 bg-[#121212] text-white/75 hover:border-white/25"
                  }`}
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: `hsl(${g.hue}, 82%, 62%)` }}
                  />
                  {g.genre}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {loading ? (
        <div className="h-[420px] rounded-2xl border border-white/10 bg-[#08090D] flex items-center justify-center text-xs font-mono text-[#AAAAAA] gap-2">
          <Loader2 className="h-4 w-4 animate-spin" />
          Mapping star connections...
        </div>
      ) : errorMsg ? (
        <div className="h-64 rounded-2xl border border-rose-500/25 bg-[#0F0F0F] flex flex-col items-center justify-center gap-3 text-xs font-mono text-rose-300">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setReloadKey((k) => k + 1)}
            className="rounded-full border border-white/15 bg-white/10 px-3.5 py-1.5 text-white hover:bg-white/15"
          >
            Retry
          </button>
        </div>
      ) : !data || data.nodes.length === 0 ? (
        <div className="h-64 rounded-2xl border border-white/10 bg-[#0F0F0F] flex items-center justify-center text-xs font-mono text-[#717171]">
          Play or import music to map your listening constellation.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="relative lg:col-span-8 rounded-2xl border border-white/10 overflow-hidden bg-[#08090D]">
            <canvas
              ref={canvasRef}
              onMouseMove={(e) => {
                const hit = hitTestNode(e.clientX, e.clientY);
                setHoveredId(hit?.id || null);
              }}
              onMouseLeave={() => setHoveredId(null)}
              onClick={(e) => {
                const hit = hitTestNode(e.clientX, e.clientY);
                if (hit) setSelectedNode(hit);
              }}
              className="w-full h-[420px] cursor-pointer block"
            />
            {hoveredId && nodeMap.get(hoveredId) && (
              <div className="pointer-events-none absolute bottom-3 left-3 rounded-lg border border-white/15 bg-black/80 px-3 py-1.5 text-xs text-white">
                <span className="font-semibold">{nodeMap.get(hoveredId)!.artist}</span>
                <span className="ml-2 font-mono text-[10px] text-[#AAAAAA]">
                  {nodeMap.get(hoveredId)!.primary_genre} · {nodeMap.get(hoveredId)!.hours}h
                </span>
              </div>
            )}
          </div>

          <div className="lg:col-span-4 rounded-2xl border border-white/10 bg-[#0F0F0F] p-5 flex flex-col justify-between gap-4">
            {selectedNode ? (
              <>
                <div className="space-y-4">
                  <div className="flex items-center gap-3">
                    {selectedNode.artwork_url ? (
                      <img
                        src={getArtworkSrc(selectedNode.artwork_url, { size: 120 })}
                        alt={selectedNode.artist}
                        className="h-14 w-14 rounded-xl object-cover shrink-0"
                      />
                    ) : (
                      <div
                        className="h-14 w-14 rounded-xl flex items-center justify-center shrink-0"
                        style={{ backgroundColor: `hsla(${selectedNode.hue}, 70%, 35%, 0.4)` }}
                      >
                        <Sparkles className="h-6 w-6 text-white" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-base font-bold text-white truncate">{selectedNode.artist}</p>
                      <p className="text-xs font-mono text-[#AAAAAA]">
                        {selectedNode.hours}h · {selectedNode.plays} plays · {selectedNode.primary_genre}
                      </p>
                    </div>
                  </div>

                  {selectedNode.top_track && (
                    <div className="rounded-xl border border-white/10 bg-[#161616] p-3 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-mono text-[10px] uppercase text-[#717171]">
                          Signature Track
                        </p>
                        <p className="text-xs font-medium text-white truncate">
                          {selectedNode.top_track}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          void playTrackByQuery(
                            selectedNode.artist,
                            selectedNode.top_track!,
                            selectedNode.artwork_url
                          )
                        }
                        className="shrink-0 rounded-full bg-white text-black p-2 hover:bg-white/90"
                        aria-label={`Play ${selectedNode.top_track}`}
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                      </button>
                    </div>
                  )}

                  <div className="space-y-2">
                    <p className="font-mono text-[10px] uppercase tracking-wider text-[#717171]">
                      Connected Stars ({connectedEdges.length})
                    </p>
                    <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                      {connectedEdges.slice(0, 6).map((e, i) => {
                        const other = e.source === selectedNode.id ? e.target : e.source;
                        return (
                          <button
                            key={`${other}-${i}`}
                            type="button"
                            onClick={() => {
                              const targetNode = nodeMap.get(other);
                              if (targetNode) setSelectedNode(targetNode);
                            }}
                            className="w-full rounded-lg border border-white/5 bg-white/[0.03] hover:bg-white/[0.08] px-3 py-2 text-left transition-colors"
                          >
                            <div className="text-xs font-medium text-white">{other}</div>
                            <div className="text-[10px] font-mono text-[#AAAAAA]">{e.reason}</div>
                          </button>
                        );
                      })}
                      {connectedEdges.length === 0 && (
                        <p className="text-xs text-[#717171]">
                          Standalone star in your taste cluster.
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 pt-2 border-t border-white/10">
                  {selectedNode.top_track && (
                    <button
                      type="button"
                      onClick={() =>
                        void playTrackByQuery(
                          selectedNode.artist,
                          selectedNode.top_track!,
                          selectedNode.artwork_url
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-full bg-white text-black px-3.5 py-1.5 text-xs font-semibold hover:bg-white/90"
                    >
                      <Radio className="h-3.5 w-3.5" />
                      Play Star
                    </button>
                  )}
                  {onStartRabbitHole && (
                    <button
                      type="button"
                      onClick={() =>
                        onStartRabbitHole({
                          track: selectedNode.top_track || "",
                          artist: selectedNode.artist,
                          video_id: selectedNode.video_id,
                        })
                      }
                      className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-white/15"
                    >
                      <Compass className="h-3.5 w-3.5" />
                      Wander from Star
                    </button>
                  )}
                </div>
              </>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
