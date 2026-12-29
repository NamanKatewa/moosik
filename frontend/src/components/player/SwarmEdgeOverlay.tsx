"use client";

import { useEffect, useRef } from "react";
import { createAudioBandsScratch, sampleAudioBands } from "@/lib/audioAnalyser";
import { getVideoElementCrop } from "./CustomVideoPlayer";

interface SwarmEdgeOverlayProps {
  artworkUrl?: string | null;
  videoElement?: HTMLVideoElement | null;
  audioElement: HTMLAudioElement | null;
  isPlaying: boolean;
  active: boolean;
  loading?: boolean;
  gridSize?: number;
  maxResolution?: number;
  className?: string;
}

const VERT_SRC = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = vec2(a_pos.x * 0.5 + 0.5, 1.0 - (a_pos.y * 0.5 + 0.5));
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

// GPU dotted-swarm edge tracer. Keeps dot positions locked to video/cover contours
// and shuffles only the frame's own real pixel colors among the dots with the music.
const FRAG_SRC = `
precision mediump float;

varying vec2 v_uv;

uniform sampler2D u_tex;
uniform vec2 u_texel;
uniform vec4 u_crop; // x=top, y=bottom, z=left, w=right (fractions cropped from raw video frame)
uniform float u_time;
uniform float u_bass;
uniform float u_mid;
uniform float u_high;
uniform float u_energy;
uniform float u_beat;
uniform float u_hueStep;
uniform float u_hasTex;
uniform float u_gridY;

float luma(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

void main() {
  if (u_hasTex < 0.5) {
    // Loading state: glowing dot-swarm rides smoothly around the edge of the player card
    vec2 borderGrid = vec2(max(24.0, floor(64.0 * (u_texel.y / max(0.0001, u_texel.x)) + 0.5)), 64.0);
    vec2 bCell = floor(v_uv * borderGrid);
    vec2 bLocal = fract(v_uv * borderGrid) - 0.5;
    vec2 bUv = (bCell + 0.5) / borderGrid;

    float dEdge = min(min(bUv.x, 1.0 - bUv.x), min(bUv.y, 1.0 - bUv.y));
    if (dEdge > 0.032) {
      gl_FragColor = vec4(0.0);
      return;
    }

    // Parameter around the perimeter [0..4] for a smooth traveling pulse
    float perim = bUv.y < 0.04 ? bUv.x
      : bUv.x > 0.96 ? 1.0 + bUv.y
      : bUv.y > 0.96 ? 2.0 + (1.0 - bUv.x)
      : 3.0 + (1.0 - bUv.y);
    float head = mod(u_time * 1.4, 4.0);
    float trail = mod(head - perim + 4.0, 4.0);
    float pulse = exp(-trail * 2.2) + 0.16;

    float bDist = length(bLocal);
    float bDot = smoothstep(0.32, 0.08, bDist) + exp(-bDist * bDist * 20.0) * 0.35;
    float bAlpha = clamp(bDot * pulse, 0.0, 0.95);
    gl_FragColor = vec4(vec3(0.95, 0.96, 1.0), bAlpha);
    return;
  }

  float aspect = u_texel.y / max(0.0001, u_texel.x);
  float gridY = u_gridY;
  vec2 grid = vec2(max(32.0, floor(gridY * aspect + 0.5)), gridY);
  vec2 cell = floor(v_uv * grid);
  vec2 local = fract(v_uv * grid) - 0.5;
  vec2 cellUv = (cell + 0.5) / grid;

  float innerW = max(0.05, 1.0 - u_crop.z - u_crop.w);
  float innerH = max(0.05, 1.0 - u_crop.x - u_crop.y);
  vec2 suv = vec2(u_crop.z + cellUv.x * innerW, u_crop.x + cellUv.y * innerH);

  vec2 t = vec2(innerW, innerH) / grid;
  float tl = luma(texture2D(u_tex, suv + vec2(-t.x, -t.y)).rgb);
  float tc = luma(texture2D(u_tex, suv + vec2( 0.0, -t.y)).rgb);
  float tr = luma(texture2D(u_tex, suv + vec2( t.x, -t.y)).rgb);
  float ml = luma(texture2D(u_tex, suv + vec2(-t.x,  0.0)).rgb);
  float mr = luma(texture2D(u_tex, suv + vec2( t.x,  0.0)).rgb);
  float bl = luma(texture2D(u_tex, suv + vec2(-t.x,  t.y)).rgb);
  float bc = luma(texture2D(u_tex, suv + vec2( 0.0,  t.y)).rgb);
  float br = luma(texture2D(u_tex, suv + vec2( t.x,  t.y)).rgb);

  float gx = -tl - 2.0 * ml - bl + tr + 2.0 * mr + br;
  float gy = -tl - 2.0 * tc - tr + bl + 2.0 * bc + br;
  float edge = sqrt(gx * gx + gy * gy);

  // Higher threshold keeps only bold main contours while leaving dot density identical
  float mask = smoothstep(0.28, 0.68, edge);
  if (mask < 0.03) {
    gl_FragColor = vec4(0.0);
    return;
  }

  float dist = length(local);
  float dotRadius = 0.16 + mask * 0.19;
  float core = smoothstep(dotRadius, dotRadius * 0.28, dist);
  float halo = exp(-dist * dist * 26.0) * 0.42;
  float dotMask = clamp(core + halo, 0.0, 1.0);
  if (dotMask < 0.02) {
    gl_FragColor = vec4(0.0);
    return;
  }

  // Shuffle ONLY the artwork/video's own real pixel colors among the dots
  float cellHash = fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453);
  float cellHash2 = fract(sin(dot(cell, vec2(269.5, 183.3))) * 43758.5453);
  float beatSlot = floor(u_hueStep * 1.4);
  float wavePhase = cellUv.x * 4.5 + cellUv.y * 3.5 - u_time * (1.4 + u_mid * 1.6);
  vec2 shuffleOffset = vec2(
    sin(beatSlot * 2.13 + cellHash * 6.28318 + wavePhase),
    cos(beatSlot * 1.71 + cellHash2 * 6.28318 - wavePhase)
  ) * (0.24 + u_energy * 0.2 + u_beat * 0.22);
  vec2 colorCellUv = fract(cellUv + shuffleOffset);
  vec2 colorUv = vec2(u_crop.z + colorCellUv.x * innerW, u_crop.x + colorCellUv.y * innerH);

  vec3 srcCol = texture2D(u_tex, colorUv).rgb;
  float mx = max(srcCol.r, max(srcCol.g, srcCol.b));
  vec3 realCol = mx > 0.03 ? srcCol * min(2.4, 0.92 / mx) : vec3(0.85);
  realCol = clamp(realCol, 0.0, 1.0);

  float boost = 1.0 + u_beat * 0.28 + u_high * 0.1;
  vec3 finalCol = clamp(realCol * boost, 0.0, 1.0);

  float alpha = clamp(dotMask * mask * (0.9 + u_beat * 0.16 + u_energy * 0.08), 0.0, 1.0);
  gl_FragColor = vec4(finalCol, alpha);
}
`;

function compileShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    console.error("[SwarmEdgeOverlay] shader compile error:", gl.getShaderInfoLog(sh));
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

function createProgram(gl: WebGLRenderingContext): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }
  const prog = gl.createProgram();
  if (!prog) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    console.error("[SwarmEdgeOverlay] program link error:", gl.getProgramInfoLog(prog));
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

export default function SwarmEdgeOverlay({
  artworkUrl,
  videoElement,
  audioElement,
  isPlaying,
  active,
  loading = false,
  gridSize = 112,
  maxResolution = 640,
  className,
}: SwarmEdgeOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const loadingRef = useRef(loading);
  loadingRef.current = loading;
  const gridSizeRef = useRef(gridSize);
  gridSizeRef.current = gridSize;
  const maxResRef = useRef(maxResolution);
  maxResRef.current = maxResolution;
  const artworkImgRef = useRef<HTMLImageElement | null>(null);
  const uploadedArtSrcRef = useRef<string>("");
  const taintedRef = useRef(false);
  const bandsRef = useRef(createAudioBandsScratch());
  const videoRef = useRef<HTMLVideoElement | null>(videoElement ?? null);
  videoRef.current = videoElement ?? null;
  const playingRef = useRef(isPlaying);
  playingRef.current = isPlaying;

  useEffect(() => {
    if (!artworkUrl) return;
    let cancelled = false;
    let blobUrl: string | null = null;

    const loadImg = (src: string, useCors: boolean, allowFallback: boolean) => {
      const img = new Image();
      if (useCors) img.crossOrigin = "anonymous";
      img.onload = () => {
        if (!cancelled) {
          artworkImgRef.current = img;
          uploadedArtSrcRef.current = "";
          taintedRef.current = false;
        }
      };
      img.onerror = () => {
        if (cancelled || !allowFallback) return;
        // Same URL may be cached without CORS by <img> tags (e.g. MixArtworkTransition).
        // Retry via fetch -> Blob URL so WebGL texImage2D never silently fails CORS.
        fetch(artworkUrl)
          .then((r) => (r.ok ? r.blob() : Promise.reject(new Error("fetch failed"))))
          .then((blob) => {
            if (cancelled) return;
            blobUrl = URL.createObjectURL(blob);
            loadImg(blobUrl, false, false);
          })
          .catch(() => {});
      };
      img.src = src;
    };

    loadImg(artworkUrl, true, true);
    return () => {
      cancelled = true;
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  }, [artworkUrl]);

  useEffect(() => {
    if (!active) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const glOpts: WebGLContextAttributes = {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false,
      powerPreference: "default",
    };
    const gl =
      (canvas.getContext("webgl2", glOpts) as WebGLRenderingContext | null) ||
      canvas.getContext("webgl", glOpts);
    if (!gl) return;

    const program = createProgram(gl);
    if (!program) return;

    const quadBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );

    const aPos = gl.getAttribLocation(program, "a_pos");
    const uTex = gl.getUniformLocation(program, "u_tex");
    const uTexel = gl.getUniformLocation(program, "u_texel");
    const uCrop = gl.getUniformLocation(program, "u_crop");
    const uTime = gl.getUniformLocation(program, "u_time");
    const uBass = gl.getUniformLocation(program, "u_bass");
    const uMid = gl.getUniformLocation(program, "u_mid");
    const uHigh = gl.getUniformLocation(program, "u_high");
    const uEnergy = gl.getUniformLocation(program, "u_energy");
    const uBeat = gl.getUniformLocation(program, "u_beat");
    const uHueStep = gl.getUniformLocation(program, "u_hueStep");
    const uHasTex = gl.getUniformLocation(program, "u_hasTex");
    const uGridY = gl.getUniformLocation(program, "u_gridY");

    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([0, 0, 0, 0])
    );

    gl.useProgram(program);
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
    gl.uniform1i(uTex, 0);
    gl.clearColor(0, 0, 0, 0);

    let hasTex = false;
    let srcW = 1;
    let srcH = 1;
    let resizeTimer: number | null = null;
    let rafId = 0;
    let lastNow = performance.now();
    let simTime = 0;
    let smoothBass = 0;
    let smoothMid = 0;
    let smoothHigh = 0;
    let smoothEnergy = 0;
    let smoothBeat = 0;
    let hueStep = 0;
    let lastBeatFire = 0;
    let lastHadVideo = false;
    let lastVideoTime = -1;
    let lastRenderMs = 0;

    const applyResize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 1.25);
      const maxDim = maxResRef.current;
      const rw = Math.max(1, rect.width * dpr);
      const rh = Math.max(1, rect.height * dpr);
      const cap = Math.min(1, maxDim / Math.max(rw, rh));
      const w = Math.max(1, Math.round(rw * cap));
      const h = Math.max(1, Math.round(rh * cap));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        gl.viewport(0, 0, w, h);
      }
    };

    const scheduleResize = () => {
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        resizeTimer = null;
        applyResize();
      }, 120);
    };

    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(scheduleResize) : null;
    ro?.observe(canvas);
    applyResize();

    const frame = (now: number) => {
      const vidNow = videoRef.current;
      const isVideoActive = Boolean(vidNow && vidNow.readyState >= 2 && vidNow.videoWidth > 0);
      const pendingArt = Boolean(
        !isVideoActive &&
          artworkImgRef.current &&
          uploadedArtSrcRef.current !== (artworkImgRef.current.src || "art")
      );
      // Cap static covers to ~30 fps while keeping live video/Canvas at full 60 fps.
      // Never throttle when a new cover image is waiting to upload.
      if (!isVideoActive && !pendingArt && hasTex && now - lastRenderMs < 32) {
        rafId = requestAnimationFrame(frame);
        return;
      }
      lastRenderMs = now;

      const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) * 0.001));
      lastNow = now;
      const playingNow = playingRef.current;
      const bands = sampleAudioBands(audioElement, playingNow, now, bandsRef.current);

      const tBass = playingNow ? bands.bass : 0;
      const tMid = playingNow ? bands.mid : 0;
      const tHigh = playingNow ? bands.high : 0;
      const tEnergy = playingNow ? bands.energy : 0;
      const tBeat = playingNow ? bands.beat : 0;

      smoothBass += (tBass - smoothBass) * (tBass > smoothBass ? 0.55 : 0.16);
      smoothMid += (tMid - smoothMid) * (tMid > smoothMid ? 0.45 : 0.15);
      smoothHigh += (tHigh - smoothHigh) * (tHigh > smoothHigh ? 0.48 : 0.16);
      smoothEnergy += (tEnergy - smoothEnergy) * 0.18;
      smoothBeat = tBeat > smoothBeat ? tBeat : smoothBeat * 0.84;

      if (playingNow && tBeat > 0.58 && now - lastBeatFire > 180) {
        lastBeatFire = now;
        hueStep += 0.72 + smoothHigh * 0.85;
      } else if (playingNow) {
        hueStep += dt * (0.28 + smoothEnergy * 0.65);
      }
      simTime += dt * (playingNow ? 1.0 + smoothEnergy * 1.1 : 0.2);

      if (!taintedRef.current) {
        const vid = videoRef.current;
        const hasVid = Boolean(vid && vid.readyState >= 2 && vid.videoWidth > 0);
        if (hasVid) {
          if (vid!.currentTime !== lastVideoTime || !lastHadVideo) {
            lastVideoTime = vid!.currentTime;
            lastHadVideo = true;
            try {
              gl.bindTexture(gl.TEXTURE_2D, tex);
              gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, vid!);
              srcW = vid!.videoWidth;
              srcH = vid!.videoHeight;
              hasTex = true;
            } catch {
              taintedRef.current = true;
              hasTex = false;
            }
          }
        } else if (artworkImgRef.current) {
          const key = artworkImgRef.current.src || "art";
          if (uploadedArtSrcRef.current !== key || lastHadVideo) {
            uploadedArtSrcRef.current = key;
            lastHadVideo = false;
            lastVideoTime = -1;
            try {
              gl.bindTexture(gl.TEXTURE_2D, tex);
              gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, artworkImgRef.current);
              srcW = artworkImgRef.current.naturalWidth || 1;
              srcH = artworkImgRef.current.naturalHeight || 1;
              hasTex = true;
            } catch {
              taintedRef.current = true;
              hasTex = false;
            }
          }
        }
      }

      gl.clear(gl.COLOR_BUFFER_BIT);
      const vid = videoRef.current;
      const crop = lastHadVideo && vid ? getVideoElementCrop(vid) : null;
      const cropTop = crop ? crop.top : 0;
      const cropBottom = crop ? crop.bottom : 0;
      const cropLeft = crop ? crop.left : 0;
      const cropRight = crop ? crop.right : 0;
      const croppedSrcW = Math.max(1, srcW * Math.max(0.05, 1 - cropLeft - cropRight));
      const croppedSrcH = Math.max(1, srcH * Math.max(0.05, 1 - cropTop - cropBottom));
      const effW = Math.max(1, Math.min(canvas.width, croppedSrcW));
      const effH = Math.max(1, Math.min(canvas.height, croppedSrcH));
      gl.uniform2f(uTexel, 1.0 / effW, 1.0 / effH);
      gl.uniform4f(uCrop, cropTop, cropBottom, cropLeft, cropRight);
      gl.uniform1f(uTime, simTime);
      gl.uniform1f(uBass, smoothBass);
      gl.uniform1f(uMid, smoothMid);
      gl.uniform1f(uHigh, smoothHigh);
      gl.uniform1f(uEnergy, smoothEnergy);
      gl.uniform1f(uBeat, smoothBeat);
      gl.uniform1f(uHueStep, hueStep);
      gl.uniform1f(uHasTex, hasTex && !loadingRef.current ? 1.0 : 0.0);
      gl.uniform1f(uGridY, gridSizeRef.current);
      gl.drawArrays(gl.TRIANGLES, 0, 6);

      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(rafId);
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      ro?.disconnect();
      gl.deleteBuffer(quadBuf);
      gl.deleteTexture(tex);
      gl.deleteProgram(program);
    };
  }, [active, audioElement]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={
        className ?? "pointer-events-none absolute inset-0 z-20 h-full w-full rounded-lg"
      }
    />
  );
}
