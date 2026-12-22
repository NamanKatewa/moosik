"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Minus, Plus, RotateCcw, Search } from "lucide-react";
import {
  ConstellationNode,
  ConstellationResponse,
  getConstellation,
} from "@/lib/api";
import { usePlayer } from "@/components/player/PlayerContext";
import { createAudioBandsScratch, sampleAudioBands } from "@/lib/audioAnalyser";

interface ListeningConstellationProps {
  onStartRabbitHole?: (seed: { track: string; artist: string; video_id?: string | null }) => void;
}

interface ViewState {
  scale: number;
  tx: number;
  ty: number;
}

interface ConstellationFigure {
  genre: string;
  hue: number;
  cx: number;
  cy: number;
}

const DEFAULT_VIEW: ViewState = { scale: 1, tx: 0, ty: 0 };

function getProjection(slot: { left: number; top: number; width: number; height: number }) {
  const baseSize = Math.min(slot.width, slot.height * 1.24);
  const originX = slot.left + (slot.width - baseSize) * 0.5;
  const originY = slot.top + (slot.height - baseSize) * 0.5;
  return { baseSize, originX, originY };
}

function buildGenreFigures(nodes: ConstellationNode[], clusters: ConstellationResponse["clusters"]): ConstellationFigure[] {
  const byGenre = new Map<string, ConstellationNode[]>();
  for (const n of nodes) {
    const list = byGenre.get(n.primary_genre) || [];
    list.push(n);
    byGenre.set(n.primary_genre, list);
  }

  const figures: ConstellationFigure[] = [];
  const sourceGenres = clusters && clusters.length > 0
    ? clusters
    : Array.from(byGenre.entries()).map(([genre, list]) => ({
        genre,
        hue: list[0]?.hue ?? 42,
        x: 0.5,
        y: 0.5,
        count: list.length,
      }));

  for (const cl of sourceGenres) {
    const members = byGenre.get(cl.genre);
    if (!members || members.length === 0) continue;

    // Real centroid of this genre's stars
    let sx = 0;
    let sy = 0;
    let wSum = 0;
    for (const m of members) {
      const w = 1 + Math.sqrt(m.hours);
      sx += m.x * w;
      sy += m.y * w;
      wSum += w;
    }
    const cx = wSum > 0 ? sx / wSum : cl.x;
    const cy = wSum > 0 ? sy / wSum : cl.y;

    figures.push({
      genre: cl.genre,
      hue: cl.hue,
      cx,
      cy,
    });
  }

  return figures;
}

function getGlowSprite(cache: Map<number, HTMLCanvasElement>, hue: number): HTMLCanvasElement {
  const bucket = Math.round(hue / 10) * 10;
  const cached = cache.get(bucket);
  if (cached) return cached;

  const size = 64;
  const off = document.createElement("canvas");
  off.width = size;
  off.height = size;
  const octx = off.getContext("2d");
  if (octx) {
    const grad = octx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, `hsla(${bucket}, 58%, 76%, 0.56)`);
    grad.addColorStop(0.4, `hsla(${bucket}, 48%, 62%, 0.16)`);
    grad.addColorStop(1, `hsla(${bucket}, 48%, 55%, 0)`);
    octx.fillStyle = grad;
    octx.fillRect(0, 0, size, size);
  }
  cache.set(bucket, off);
  return off;
}

export default function ListeningConstellation(_props: ListeningConstellationProps) {
  const router = useRouter();
  const { audioElement, isPlaying, currentTrack } = usePlayer();
  const [data, setData] = useState<ConstellationResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [focusedGenre, setFocusedGenre] = useState<string | null>(null);
  const [selectedNode, setSelectedNode] = useState<ConstellationNode | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const slotRef = useRef<HTMLDivElement | null>(null);
  const sizeRef = useRef<{ w: number; h: number; dpr: number }>({ w: 1280, h: 720, dpr: 1 });
  const slotRectRef = useRef<{ left: number; top: number; width: number; height: number }>({
    left: 260,
    top: 200,
    width: 720,
    height: 540,
  });
  const viewRef = useRef<ViewState>(DEFAULT_VIEW);
  const rafRef = useRef<number | null>(null);
  const audioLoopRef = useRef<number | null>(null);
  const bandsScratchRef = useRef(createAudioBandsScratch());
  const audioStateRef = useRef({ bass: 0, mid: 0, high: 0, beat: 0 });
  const playingArtistKeyRef = useRef<string | null>(null);
  const glowCacheRef = useRef<Map<number, HTMLCanvasElement>>(new Map());
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    origTx: number;
    origTy: number;
    moved: boolean;
  }>({
    active: false,
    startX: 0,
    startY: 0,
    origTx: 0,
    origTy: 0,
    moved: false,
  });

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);
    getConstellation(0)
      .then((res) => {
        if (!cancelled) {
          setData(res);
          setSelectedNode(null);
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

  const nodeMap = useMemo(() => {
    const m = new Map<string, ConstellationNode>();
    for (const n of data?.nodes || []) m.set(n.id, n);
    return m;
  }, [data]);

  const genreFigures = useMemo(() => {
    if (!data) return [];
    return buildGenreFigures(data.nodes, data.clusters);
  }, [data]);

  const maxHours = useMemo(() => {
    if (!data || data.nodes.length === 0) return 1;
    return Math.max(...data.nodes.map((n) => n.hours), 1);
  }, [data]);

  const topAnchorIds = useMemo(() => {
    if (!data) return new Set<string>();
    return new Set(data.nodes.slice(0, 14).map((n) => n.id));
  }, [data]);

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q || !data) return [];
    return data.nodes
      .filter((n) => n.artist.toLowerCase().includes(q) || n.genres.some((g) => g.toLowerCase().includes(q)))
      .slice(0, 6);
  }, [data, searchQuery]);

  const activeFocusId = hoveredId || selectedNode?.id || null;

  const focusedEdges = useMemo(() => {
    if (!data || !activeFocusId) return [];
    return data.edges.filter(
      (e) => e.source === activeFocusId || e.target === activeFocusId
    );
  }, [data, activeFocusId]);

  // Keep latest render deps in a ref so the rAF draw callback never recreates or triggers React re-renders
  const stateRef = useRef({
    data,
    nodeMap,
    genreFigures,
    maxHours,
    topAnchorIds,
    activeFocusId,
    focusedEdges,
    selectedNode,
    hoveredId,
    focusedGenre,
  });
  stateRef.current = {
    data,
    nodeMap,
    genreFigures,
    maxHours,
    topAnchorIds,
    activeFocusId,
    focusedEdges,
    selectedNode,
    hoveredId,
    focusedGenre,
  };

  const drawNow = useCallback(() => {
    const canvas = canvasRef.current;
    const {
      data: d,
      nodeMap: nMap,
      genreFigures: figures,
      maxHours: mHours,
      topAnchorIds: anchors,
      activeFocusId: focusId,
      focusedEdges: fEdges,
      selectedNode: selNode,
      hoveredId: hovId,
      focusedGenre: fGenre,
    } = stateRef.current;
    if (!canvas || !d) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const { w, h, dpr } = sizeRef.current;
    const slot = slotRectRef.current;
    const v = viewRef.current;
    const { baseSize, originX, originY } = getProjection(slot);
    const { bass, high, beat } = audioStateRef.current;
    const playingKey = playingArtistKeyRef.current;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const toScreenX = (nx: number) => originX + nx * baseSize * v.scale + v.tx;
    const toScreenY = (ny: number) => originY + ny * baseSize * v.scale + v.ty;

    // 1. Subtle ambient genre nebula washes driven gently by bass
    ctx.save();
    for (const fig of figures) {
      const dimmed = fGenre && fGenre !== fig.genre;
      const sprite = getGlowSprite(glowCacheRef.current, fig.hue);
      const rad = 128 * Math.sqrt(v.scale) * (1 + bass * 0.36 + beat * 0.1);
      ctx.globalAlpha = dimmed ? 0.03 : Math.min(0.42, 0.12 + bass * 0.22 + beat * 0.08);
      ctx.drawImage(sprite, toScreenX(fig.cx) - rad, toScreenY(fig.cy) - rad, rad * 2, rad * 2);
    }
    ctx.restore();

    const neighborIds = new Set<string>();
    if (focusId) {
      neighborIds.add(focusId);
      for (const e of fEdges) {
        neighborIds.add(e.source);
        neighborIds.add(e.target);
      }
    }

    // 3. Highlighted relationship filaments for the focused star
    if (focusId && fEdges.length > 0) {
      ctx.save();
      ctx.lineCap = "round";
      for (const e of fEdges) {
        const a = nMap.get(e.source);
        const b = nMap.get(e.target);
        if (!a || !b) continue;
        const ax = toScreenX(a.x);
        const ay = toScreenY(a.y);
        const bx = toScreenX(b.x);
        const by = toScreenY(b.y);
        const isCollab = e.reason.toLowerCase().includes("collaborated");

        ctx.beginPath();
        ctx.setLineDash(isCollab ? [] : [3, 4]);
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.strokeStyle = isCollab
          ? `hsla(${a.hue}, 82%, 78%, 0.88)`
          : "rgba(255, 255, 255, 0.45)";
        ctx.lineWidth = isCollab ? Math.min(2, 1.15 + e.weight * 0.045) : 0.95;
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.restore();
    }

    // 4. Star nodes using cached glow sprites (dramatically faster than radial gradients)
    const drawOrder = [...d.nodes].reverse();
    const scaleFactor = Math.min(1.42, 0.88 + v.scale * 0.18);
    const cache = glowCacheRef.current;

    for (const n of drawOrder) {
      const nx = toScreenX(n.x);
      const ny = toScreenY(n.y);
      if (nx < -24 || nx > w + 24 || ny < -24 || ny > h + 24) continue;
      const weight = Math.sqrt(n.hours / mHours);
      const r = (1.7 + weight * 5.6) * scaleFactor;
      const matchesGenre = !fGenre || n.genres.includes(fGenre);
      const isSelected = selNode?.id === n.id;
      const isHovered = hovId === n.id;
      const isNeighbor = neighborIds.has(n.id);
      const isAnchor = anchors.has(n.id);
      const isNowPlaying = Boolean(playingKey && playingKey.includes(n.artist.toLowerCase()));
      const lit = matchesGenre && (!focusId || isNeighbor || isSelected || isHovered || isNowPlaying);
      const beatBoost = isNowPlaying ? beat * 0.95 + bass * 0.45 : isAnchor ? beat * 0.6 + bass * 0.25 : beat * 0.22;

      // Soft mushy sprite glow for lit / focused stars
      if (lit || isSelected || isHovered || isNowPlaying) {
        const sprite = getGlowSprite(cache, n.hue);
        const baseGlow = isSelected || isHovered || isNowPlaying ? r * 4.8 : isNeighbor ? r * 3.1 : isAnchor ? r * 3.0 : r * 2.25;
        const glowR = baseGlow * (1 + beatBoost);
        ctx.globalAlpha = Math.min(
          1,
          (isSelected || isHovered || isNowPlaying ? 0.92 : isNeighbor ? 0.64 : isAnchor ? 0.56 : 0.28) +
            (isNowPlaying || isAnchor ? beat * 0.34 : bass * 0.12)
        );
        ctx.drawImage(sprite, nx - glowR, ny - glowR, glowR * 2, glowR * 2);
      }

      // 4-point celestial diffraction spikes flaring with beat + high energy
      if (lit && (isSelected || isHovered || isNowPlaying || (isAnchor && !focusId) || (isAnchor && isNeighbor))) {
        const spikeLen = (isSelected || isHovered || isNowPlaying ? r + 10.5 : r + 6) * (1 + beat * 0.9 + high * 0.5);
        ctx.globalAlpha = Math.min(1, (isSelected || isHovered || isNowPlaying ? 0.8 : 0.42) + high * 0.38 + beat * 0.22);
        ctx.strokeStyle = "#FFFFFF";
        ctx.lineWidth = isSelected || isHovered || isNowPlaying ? 1.1 : 0.8;
        ctx.beginPath();
        ctx.moveTo(nx - spikeLen, ny);
        ctx.lineTo(nx + spikeLen, ny);
        ctx.moveTo(nx, ny - spikeLen);
        ctx.lineTo(nx, ny + spikeLen);
        ctx.stroke();
      }

      // Star body
      const drawR = r * (1 + (isNowPlaying ? beat * 0.34 : isAnchor ? beat * 0.2 : bass * 0.06));
      ctx.globalAlpha = lit ? 0.95 : matchesGenre ? 0.26 : 0.08;
      ctx.beginPath();
      ctx.arc(nx, ny, drawR, 0, Math.PI * 2);
      ctx.fillStyle = `hsl(${n.hue}, 52%, ${isSelected || isHovered || isNowPlaying ? 90 : 78}%)`;
      ctx.fill();

      // Bright pinpoint core on larger/focused stars
      if (lit && (weight > 0.28 || isSelected || isHovered || isNeighbor || isNowPlaying)) {
        ctx.globalAlpha = isSelected || isHovered || isNowPlaying ? 1 : 0.85;
        ctx.beginPath();
        ctx.arc(nx, ny, Math.max(0.95, drawR * 0.44), 0, Math.PI * 2);
        ctx.fillStyle = "#FFFFFF";
        ctx.fill();
      }

      // Thin orbital ring + soft beat pulse ring around selected, hovered, or currently playing star
      if (isSelected || isHovered || isNowPlaying) {
        ctx.globalAlpha = isSelected ? 0.92 : isNowPlaying ? 0.72 + beat * 0.28 : 0.6;
        ctx.beginPath();
        ctx.arc(nx, ny, drawR + (isNowPlaying ? 5.5 + beat * 5.5 : 4.5 + beat * 2.5), 0, Math.PI * 2);
        ctx.strokeStyle = isNowPlaying && !isSelected ? `hsl(${n.hue}, 62%, 86%)` : "#FFFFFF";
        ctx.lineWidth = isNowPlaying ? 1.25 : 1.1;
        ctx.stroke();

        if ((isNowPlaying || isSelected) && beat > 0.14) {
          ctx.globalAlpha = Math.max(0, beat * 0.46);
          ctx.beginPath();
          ctx.arc(nx, ny, drawR + 12 + beat * 28, 0, Math.PI * 2);
          ctx.strokeStyle = `hsl(${n.hue}, 58%, 84%)`;
          ctx.lineWidth = 0.9;
          ctx.stroke();
        }
      }
    }
    ctx.globalAlpha = 1;

    // 5. Clean editorial genre names (hidden while an artist is selected so artist names stay legible)
    if (!selNode) {
      ctx.save();
      ctx.textAlign = "center";
      const genreLabelSize = fGenre ? 15 : 13.5;
      ctx.font = `600 ${genreLabelSize}px Inter, system-ui, -apple-system, sans-serif`;
      const placedGenreBoxes: Array<[number, number, number, number]> = [];
      const genreAlpha = v.scale > 2.2 ? 0.52 : 0.84;
      for (const fig of figures) {
        if (fGenre && fGenre !== fig.genre) continue;
        const label = fig.genre;
        const tw = ctx.measureText(label).width;
        const th = genreLabelSize + 5;
        const cx = toScreenX(fig.cx);
        let cy = toScreenY(fig.cy) - 16;
        const lx = cx - tw * 0.5;
        for (const [bx, by, bw, bh] of placedGenreBoxes) {
          if (lx < bx + bw + 14 && lx + tw + 14 > bx && cy - th < by + bh && cy + 4 > by) {
            cy = by - 9;
          }
        }
        placedGenreBoxes.push([lx, cy - th, tw, th]);

        // Subtle 1px dark drop for readability, zero stroke or dot
        ctx.fillStyle = `rgba(0, 0, 0, ${(genreAlpha * 0.55).toFixed(2)})`;
        ctx.fillText(label, cx, cy + 1);
        ctx.fillStyle = `hsla(${fig.hue}, 38%, ${88 + Math.round(beat * 8)}%, ${Math.min(1, genreAlpha + beat * 0.14)})`;
        ctx.fillText(label, cx, cy);
      }
      ctx.restore();
    }

    // 6. Smart collision-free artist labels (focused & uncluttered when an artist is selected)
    const placedBoxes: Array<[number, number, number, number]> = [];
    const tryDrawLabel = (n: ConstellationNode, bold: boolean, alpha: number) => {
      const nx = toScreenX(n.x);
      const ny = toScreenY(n.y);
      if (nx < 8 || nx > w - 8 || ny < 12 || ny > h - 8) return;
      const weight = Math.sqrt(n.hours / mHours);
      const r = (1.7 + weight * 5.6) * scaleFactor;
      ctx.font = bold
        ? "600 13px Inter, system-ui, -apple-system, sans-serif"
        : "500 11px Inter, system-ui, -apple-system, sans-serif";
      const label = n.artist;
      const tw = ctx.measureText(label).width;
      const th = bold ? 16 : 13;
      const alignRight = nx > w * 0.72;
      const lx = alignRight ? nx - r - 9 - tw : nx + r + 9;
      const ly = ny - th * 0.5;
      if (lx < 6 || lx + tw > w - 6) return;
      for (const [bx, by, bw, bh] of placedBoxes) {
        if (lx < bx + bw + 10 && lx + tw + 10 > bx && ly < by + bh + 6 && ly + th + 6 > by) {
          return;
        }
      }
      placedBoxes.push([lx, ly, tw, th]);
      ctx.textAlign = "left";
      ctx.fillStyle = `rgba(0,0,0,${(alpha * 0.88).toFixed(2)})`;
      ctx.fillText(label, lx, ny + 4.5);
      ctx.fillStyle = `rgba(255,255,255,${alpha.toFixed(2)})`;
      ctx.fillText(label, lx, ny + 3.5);
    };

    if (selNode) tryDrawLabel(selNode, true, 1);
    if (hovId && hovId !== selNode?.id) {
      const hn = nMap.get(hovId);
      if (hn) tryDrawLabel(hn, true, 1);
    }
    for (const nid of neighborIds) {
      if (nid === selNode?.id || nid === hovId) continue;
      const nn = nMap.get(nid);
      if (nn && (!fGenre || nn.genres.includes(fGenre))) {
        tryDrawLabel(nn, false, 0.92);
      }
    }
  }, []);

  const scheduleDraw = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      drawNow();
    });
  }, [drawNow]);

  // Keep full-viewport canvas crisp and anchored to the open slot region
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const syncSize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = window.innerWidth || 1280;
      const h = window.innerHeight || 720;
      sizeRef.current = { w, h, dpr };
      const nextW = Math.round(w * dpr);
      const nextH = Math.round(h * dpr);
      if (canvas.width !== nextW || canvas.height !== nextH) {
        canvas.width = nextW;
        canvas.height = nextH;
      }
      if (slotRef.current) {
        const r = slotRef.current.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          slotRectRef.current = {
            left: r.left,
            top: r.top,
            width: r.width,
            height: r.height,
          };
        }
      }
      scheduleDraw();
    };
    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(document.documentElement);
    if (slotRef.current) ro.observe(slotRef.current);
    window.addEventListener("resize", syncSize);
    window.addEventListener("scroll", syncSize, true);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", syncSize);
      window.removeEventListener("scroll", syncSize, true);
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [data, scheduleDraw]);

  // Redraw when selection, hover, filter, or data changes
  useEffect(() => {
    playingArtistKeyRef.current = currentTrack?.artist ? currentTrack.artist.toLowerCase() : null;
    scheduleDraw();
  }, [data, activeFocusId, focusedEdges, selectedNode, hoveredId, focusedGenre, currentTrack?.artist, scheduleDraw]);

  // Smooth audio-reactive animation loop (runs only while playing & visible; 0% CPU when paused)
  useEffect(() => {
    if (!data || data.nodes.length === 0) return;
    if (!isPlaying) {
      if (audioLoopRef.current !== null) {
        window.cancelAnimationFrame(audioLoopRef.current);
        audioLoopRef.current = null;
      }
      audioStateRef.current = { bass: 0, mid: 0, high: 0, beat: 0 };
      scheduleDraw();
      return;
    }

    let cancelled = false;
    const tick = (ts: number) => {
      if (cancelled) return;
      if (document.visibilityState === "visible") {
        const b = sampleAudioBands(audioElement, true, ts, bandsScratchRef.current);
        const cur = audioStateRef.current;
        cur.bass += (b.bass - cur.bass) * 0.36;
        cur.mid += (b.mid - cur.mid) * 0.3;
        cur.high += (b.high - cur.high) * 0.34;
        cur.beat += (b.beat - cur.beat) * (b.beat > cur.beat ? 0.55 : 0.2);
        drawNow();
      }
      audioLoopRef.current = window.requestAnimationFrame(tick);
    };
    audioLoopRef.current = window.requestAnimationFrame(tick);

    return () => {
      cancelled = true;
      if (audioLoopRef.current !== null) {
        window.cancelAnimationFrame(audioLoopRef.current);
        audioLoopRef.current = null;
      }
    };
  }, [data, isPlaying, audioElement, drawNow, scheduleDraw]);

  const focusNodeOnCanvas = useCallback(
    (node: ConstellationNode, targetScale = 1.9) => {
      const slot = slotRectRef.current;
      const { baseSize, originX, originY } = getProjection(slot);
      const nextScale = Math.max(1, Math.min(4.5, targetScale));
      const targetCenterX = slot.left + slot.width * 0.5;
      const targetCenterY = slot.top + slot.height * 0.5;
      viewRef.current = {
        scale: nextScale,
        tx: targetCenterX - (originX + node.x * baseSize * nextScale),
        ty: targetCenterY - (originY + node.y * baseSize * nextScale),
      };
      scheduleDraw();
    },
    [scheduleDraw]
  );

  const zoomAt = useCallback(
    (factor: number, clientX?: number, clientY?: number) => {
      const slot = slotRectRef.current;
      const { baseSize: _unused, originX, originY } = getProjection(slot);
      const px = clientX !== undefined ? clientX : slot.left + slot.width * 0.5;
      const py = clientY !== undefined ? clientY : slot.top + slot.height * 0.5;
      const prev = viewRef.current;
      const nextScale = Math.max(0.7, Math.min(5, prev.scale * factor));
      const wx = (px - originX - prev.tx) / prev.scale;
      const wy = (py - originY - prev.ty) / prev.scale;
      viewRef.current = {
        scale: nextScale,
        tx: px - originX - wx * nextScale,
        ty: py - originY - wy * nextScale,
      };
      scheduleDraw();
    },
    [scheduleDraw]
  );

  const resetView = useCallback(() => {
    viewRef.current = DEFAULT_VIEW;
    scheduleDraw();
  }, [scheduleDraw]);

  const hitTestNode = (clientX: number, clientY: number): ConstellationNode | null => {
    if (!data) return null;
    const slot = slotRectRef.current;
    const { baseSize, originX, originY } = getProjection(slot);
    const v = viewRef.current;
    let best: ConstellationNode | null = null;
    let bestDist = 18;
    for (const n of data.nodes) {
      if (focusedGenre && !n.genres.includes(focusedGenre)) continue;
      const sx = originX + n.x * baseSize * v.scale + v.tx;
      const sy = originY + n.y * baseSize * v.scale + v.ty;
      const dist = Math.hypot(sx - clientX, sy - clientY);
      if (dist < bestDist) {
        bestDist = dist;
        best = n;
      }
    }
    return best;
  };

  return (
    <div className="space-y-4">
      {/* Full-viewport interactive constellation canvas behind all page UI */}
      {data && data.nodes.length > 0 && (
        <canvas
          ref={canvasRef}
          onWheel={(e) => {
            e.preventDefault();
            zoomAt(e.deltaY < 0 ? 1.18 : 0.85, e.clientX, e.clientY);
          }}
          onMouseDown={(e) => {
            dragRef.current = {
              active: true,
              startX: e.clientX,
              startY: e.clientY,
              origTx: viewRef.current.tx,
              origTy: viewRef.current.ty,
              moved: false,
            };
          }}
          onMouseMove={(e) => {
            if (dragRef.current.active) {
              const dx = e.clientX - dragRef.current.startX;
              const dy = e.clientY - dragRef.current.startY;
              if (Math.hypot(dx, dy) > 4) dragRef.current.moved = true;
              viewRef.current = {
                scale: viewRef.current.scale,
                tx: dragRef.current.origTx + dx,
                ty: dragRef.current.origTy + dy,
              };
              scheduleDraw();
              return;
            }
            const hit = hitTestNode(e.clientX, e.clientY);
            const nextId = hit?.id || null;
            if (nextId !== hoveredId) setHoveredId(nextId);
          }}
          onMouseUp={(e) => {
            const wasMoved = dragRef.current.moved;
            dragRef.current.active = false;
            if (!wasMoved) {
              const hit = hitTestNode(e.clientX, e.clientY);
              if (hit && selectedNode?.id === hit.id) {
                router.push(`/channel/${encodeURIComponent(hit.artist)}`);
                return;
              }
              setSelectedNode(hit);
            }
          }}
          onMouseLeave={() => {
            dragRef.current.active = false;
            if (hoveredId !== null) setHoveredId(null);
          }}
          onDoubleClick={resetView}
          className={`fixed inset-0 z-0 h-screen w-screen bg-transparent select-none ${
            hoveredId ? "cursor-pointer" : "cursor-grab active:cursor-grabbing"
          }`}
        />
      )}

      <div className="relative z-10 flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div className="space-y-0.5">
          <h2 className="text-xl font-bold text-white tracking-tight">
            Constellations
          </h2>
          <p className="text-xs text-white/55">
            Drag to move around and scroll to zoom. Click an artist to see their connections, then click again to open their page.
          </p>
        </div>

        <div className="relative w-full lg:w-64 shrink-0">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-white/40" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search artist or genre..."
            className="w-full h-[34px] rounded-full border border-white/10 bg-white/[0.06] backdrop-blur-md pl-8 pr-3 text-xs text-white placeholder-white/40 focus:border-white/30 focus:outline-none transition-colors"
          />
          {searchMatches.length > 0 && (
            <div className="absolute right-0 z-30 mt-2 w-full rounded-xl border border-white/15 bg-[#0B0B0E]/92 backdrop-blur-2xl py-1 shadow-2xl">
              {searchMatches.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setSelectedNode(m);
                    setFocusedGenre(null);
                    setSearchQuery("");
                    focusNodeOnCanvas(m, 2.2);
                  }}
                  className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left text-xs hover:bg-white/[0.08] transition-colors"
                >
                  <span className="truncate font-medium text-white">{m.artist}</span>
                  <span className="shrink-0 text-[10px] text-white/45">{m.primary_genre}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Genre filter strip */}
      {data && data.genres.length > 0 && (
        <div className="relative z-10 flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setFocusedGenre(null)}
            className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
              focusedGenre === null
                ? "bg-white text-[#030303] font-semibold"
                : "bg-white/[0.06] text-white/70 hover:bg-white/[0.12] hover:text-white"
            }`}
          >
            All
          </button>
          {data.genres.map((g) => {
            const active = focusedGenre === g.genre;
            return (
              <button
                key={g.genre}
                type="button"
                onClick={() => setFocusedGenre(active ? null : g.genre)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                  active
                    ? "bg-white text-[#030303] font-semibold"
                    : "bg-white/[0.06] text-white/70 hover:bg-white/[0.12] hover:text-white"
                }`}
              >
                <span
                  className="h-2 w-2 rounded-full shrink-0"
                  style={{ backgroundColor: active ? "#030303" : `hsl(${g.hue}, 82%, 64%)` }}
                />
                {g.genre}
              </button>
            );
          })}
        </div>
      )}

      {loading ? (
        <div className="h-[580px] rounded-2xl bg-white/[0.03] animate-pulse" />
      ) : errorMsg ? (
        <div className="h-64 rounded-2xl border border-white/10 bg-[#0B0B0E]/65 backdrop-blur-2xl flex flex-col items-center justify-center gap-3 text-sm text-[#AAAAAA]">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setReloadKey((k) => k + 1)}
            className="rounded-full bg-white text-[#030303] px-4 py-1.5 text-xs font-semibold hover:bg-white/90 transition-colors"
          >
            Retry
          </button>
        </div>
      ) : !data || data.nodes.length === 0 ? (
        <div className="h-64 rounded-2xl border border-white/10 bg-[#0B0B0E]/65 backdrop-blur-2xl flex items-center justify-center text-sm text-[#717171]">
          Play some music to see your artists mapped here.
        </div>
      ) : (
        <div className="pointer-events-none relative z-10">
          <div
            ref={slotRef}
            className="pointer-events-none relative h-[500px] lg:h-[580px] w-full"
          >
            {/* Minimal zoom controls */}
            <div
              onMouseDown={(e) => e.stopPropagation()}
              className="pointer-events-auto absolute right-0 top-0 flex items-center gap-0.5 rounded-full border border-white/10 bg-black/40 backdrop-blur-xl p-1"
            >
              <button
                type="button"
                onClick={() => zoomAt(1.3)}
                aria-label="Zoom in"
                className="flex h-6 w-6 items-center justify-center rounded-full text-white/75 hover:bg-white/15 hover:text-white transition-colors"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => zoomAt(0.77)}
                aria-label="Zoom out"
                className="flex h-6 w-6 items-center justify-center rounded-full text-white/75 hover:bg-white/15 hover:text-white transition-colors"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={resetView}
                aria-label="Reset view"
                className="flex h-6 w-6 items-center justify-center rounded-full text-white/75 hover:bg-white/15 hover:text-white transition-colors"
              >
                <RotateCcw className="h-3 w-3" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
