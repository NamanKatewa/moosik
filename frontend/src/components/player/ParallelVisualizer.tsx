"use client";

import { useEffect, useRef, useState } from "react";
import {
  createAudioBandsScratch,
  sampleAudioBands,
  sampleSpectrumBars,
} from "@/lib/audioAnalyser";
import type { ParallelVisualizerVariant } from "@/lib/roomMood";

interface ParallelVisualizerProps {
  variant: ParallelVisualizerVariant;
  artworkUrl?: string;
  videoElement?: HTMLVideoElement | null;
  getRoomCanvas?: () => HTMLCanvasElement | null;
  audioElement: HTMLAudioElement | null;
  isPlaying: boolean;
  active: boolean;
  fullVisualizer: boolean;
  leftOffsetPx?: number;
}

const VERT_SRC = `
attribute vec2 a_pos;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

// Ink: High-contrast obsidian liquid ink carving crisp glowing fissures through live KawarpBackdrop.
// Swarm: Ultra-cheap radial stage vignette (zero fbm) so the particle ribbon commands a deep space-like room.
const BG_FRAG_SRC = `
precision mediump float;
uniform vec2 u_res;
uniform float u_time;
uniform float u_bass;
uniform float u_mid;
uniform float u_high;
uniform float u_energy;
uniform float u_beat;
uniform float u_full;
uniform float u_centerX;
uniform float u_isSwarm;
uniform float u_hasMedia;
uniform sampler2D u_mediaTex;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm2(vec2 p) {
  float v = 0.0;
  float a = 0.55;
  mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
  v += a * noise(p);
  p = rot * p * 2.04;
  a *= 0.45;
  v += a * noise(p);
  return v;
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 3; i++) {
    v += a * noise(p);
    p = rot * p * 2.04;
    a *= 0.5;
  }
  return v;
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_res;
  float aspect = u_res.x / max(1.0, u_res.y);
  vec2 p = vec2((uv.x - u_centerX) * aspect, uv.y - 0.5);

  if (u_isSwarm > 0.5) {
    // Open stage spotlight behind Swarm: lets live Kawarp colors shine like Room mode while keeping subtle edge depth
    float dist = length(p * vec2(0.92, 1.15));
    float openRadius = 0.52 + u_bass * 0.08 + u_beat * 0.1;
    float darkEdge = smoothstep(openRadius * 0.55, openRadius + 0.65, dist);
    float ringDist = abs(dist - (0.52 + u_bass * 0.05 + u_beat * 0.06));
    float sheen = exp(-(ringDist * ringDist) * 28.0) * (0.06 + u_beat * 0.14 + u_energy * 0.06);
    float outAlpha = clamp(darkEdge * 0.46, 0.0, 0.48) * mix(0.75, 1.0, u_full);
    vec3 col = mix(vec3(0.01, 0.01, 0.015), vec3(0.92, 0.94, 1.0), sheen);
    gl_FragColor = vec4(col, outAlpha);
    return;
  }

  // Ink: sharp obsidian troughs with luminous liquid rims revealing vivid Kawarp colors inside
  vec2 sp = p * (1.85 - u_bass * 0.18);
  float t = u_time * 0.24;

  vec2 q = vec2(fbm2(sp + t * 0.32), fbm2(sp + vec2(5.2, 1.3) - t * 0.26));
  vec2 r = vec2(
    fbm2(sp + (2.4 + u_bass * 0.9 + u_beat * 0.7) * q + vec2(1.7, 9.2) + t * 0.22),
    fbm2(sp + (2.4 + u_mid * 0.8) * q + vec2(8.3, 2.8) - t * 0.2)
  );
  float f = fbm(sp + (2.0 + u_beat * 0.75) * r);

  // Subtle center halo keeps the stage breathing behind the cover/video; kicks briefly part the ink.
  float centerDist2 = dot(p * vec2(0.92, 1.12), p * vec2(0.92, 1.12));
  float centerHalo = exp(-centerDist2 * 3.6) * 0.22;
  float beatPart = u_beat * 0.11 + u_bass * 0.045;

  // Carved opening mask: deep obsidian ink with vivid color blooming through ridges
  float opening = smoothstep(0.38 - beatPart, 0.68 - beatPart, f + centerHalo);
  float inkAlpha = (1.0 - opening) * 0.92;

  // Silky rim highlight tinted with the track's live Kawarp palette
  float rim = smoothstep(0.33 - beatPart, 0.45 - beatPart, f) * (1.0 - smoothstep(0.45 - beatPart, 0.58 - beatPart, f));
  float wisp = rim * (0.28 + u_high * 0.24 + u_beat * 0.36);
  vec3 rimCol = vec3(0.94, 0.95, 1.0);
  if (u_hasMedia > 0.5 && wisp > 0.01) {
    vec2 mc = clamp(vec2(uv.x, 1.0 - uv.y), 0.04, 0.96);
    vec3 liveCol = texture2D(u_mediaTex, mc).rgb;
    float mx = max(liveCol.r, max(liveCol.g, liveCol.b));
    if (mx > 0.02) {
      liveCol *= min(2.4, 0.95 / mx);
    }
    rimCol = mix(rimCol, clamp(liveCol, 0.0, 1.0), 0.68);
  }

  vec2 d = (uv - vec2(u_centerX, 0.5)) * vec2(1.02, 1.02);
  float vig = smoothstep(0.34, 1.24, length(d));
  float outAlpha = clamp(inkAlpha + vig * 0.38, 0.0, 0.94) * mix(0.75, 1.0, u_full);

  vec3 col = mix(vec3(0.004, 0.004, 0.007), rimCol, wisp);
  gl_FragColor = vec4(col, outAlpha);
}
`;

// Transparent GPU particle ribbon overlay for Swarm (samples Kawarp's live room canvas for exact cover/video colors)
const PARTICLE_VERT_SRC = `
attribute vec4 a_seed; // x=u, y=v, z=spread, w=phase
attribute vec2 a_meta; // x=size, y=layer (0=core A, 1=mist A, 2=wing ambient, 3=counter-braid B)

uniform vec2 u_res;
uniform float u_dpr;
uniform float u_time;
uniform float u_bass;
uniform float u_mid;
uniform float u_high;
uniform float u_energy;
uniform float u_beat;
uniform float u_full;
uniform float u_videoMode;
uniform float u_centerX;
uniform float u_leftFrac;
uniform float u_isSwarm;
uniform float u_hasMedia;
uniform float u_trail; // 0.0 = main particles, 1.0 = trailing comet echo
uniform sampler2D u_audioTex;
uniform sampler2D u_mediaTex;

varying vec3 v_color;
varying float v_alpha;
varying float v_depth;

// Lightweight hue rotation around the (1,1,1) axis so crossing ribbons separate on monochrome backdrops
vec3 shiftHue(vec3 col, float angle) {
  float c = cos(angle);
  float s = sin(angle);
  vec3 k = vec3(0.57735027);
  return clamp(col * c + cross(k, col) * s + k * dot(k, col) * (1.0 - c), 0.0, 1.0);
}

vec3 sampleDotColor(vec2 screenUv) {
  if (u_hasMedia < 0.5) return vec3(0.92, 0.94, 1.0);
  vec2 c = clamp(vec2(screenUv.x, 1.0 - screenUv.y), 0.04, 0.96);
  vec3 col = texture2D(u_mediaTex, c).rgb;
  float avg = (col.r + col.g + col.b) / 3.0;
  col = avg + (col - avg) * 1.48;
  float mx = max(col.r, max(col.g, col.b));
  if (mx < 0.85 && mx > 0.015) {
    col *= 0.85 / mx;
  } else if (mx <= 0.015) {
    col = vec3(0.84, 0.88, 0.96);
  }
  return clamp(col, 0.0, 1.0);
}

void main() {
  float u = a_seed.x;
  float v = a_seed.y;
  float spread = a_seed.z;
  float phase = a_seed.w;
  float baseSize = a_meta.x;
  float layer = a_meta.y;

  float fullScale = 0.55 + 0.45 * u_full;
  float aspect = u_res.x / max(1.0, u_res.y);

  if (u_isSwarm < 0.5) {
    // Minimal twinkling dust layered gently over Ink + Kawarp
    float t = u_time * 0.12;
    float px = u_leftFrac + fract(u / 6.2831853 + t * (0.04 + mod(phase * 10.0, 3.0) * 0.015)) * (1.0 - u_leftFrac);
    float py = fract(v / 6.2831853 - t * (0.05 + mod(phase * 17.0, 5.0) * 0.01) + sin(t * 2.0 + phase) * 0.04);
    float twinkle = 0.5 + 0.5 * sin(u_time * 2.8 + phase * 3.0);
    v_color = mix(sampleDotColor(vec2(px, py)), vec3(1.0), 0.25);
    v_alpha = clamp((0.18 + u_energy * 0.18 + u_beat * 0.22) * twinkle * fullScale, 0.0, 0.65);
    v_depth = 0.75;
    gl_Position = vec4(px * 2.0 - 1.0, py * 2.0 - 1.0, 0.0, 1.0);
    gl_PointSize = max(1.5, baseSize * (1.7 + u_high * 0.8 + u_beat * 0.9) * u_dpr);
    return;
  }

  float isBraidB = step(2.5, layer);
  float isWing = step(1.5, layer) * (1.0 - isBraidB);
  float isMist = step(0.5, layer) * (1.0 - isWing) * (1.0 - isBraidB);
  float isCore = 1.0 - isBraidB - isWing - isMist;

  // Trail pass lags slightly in both time and angle to draw silky comet tails
  float tRaw = u_time * 0.26;
  float trailLag = u_trail * (isBraidB > 0.5 ? -0.14 : 0.14);
  float uEff = u - trailLag;
  float t = tRaw - u_trail * 0.08;

  if (isWing > 0.5) {
    if (u_trail > 0.5) {
      gl_Position = vec4(-2.0, -2.0, 0.0, 1.0);
      gl_PointSize = 0.0;
      v_alpha = 0.0;
      v_color = vec3(0.0);
      v_depth = 0.0;
      return;
    }
    float px = u_leftFrac + fract(u / 6.2831853 + t * 0.012) * (1.0 - u_leftFrac);
    float py = fract(v / 6.2831853 + sin(t * 0.4 + phase) * 0.06 + 1.0);
    float twinkle = 0.5 + 0.5 * sin(u_time * 2.2 + phase * 5.0);
    v_color = mix(sampleDotColor(vec2(px, py)), vec3(1.0), 0.2);
    v_alpha = clamp((0.15 + u_high * 0.16 + u_beat * 0.18) * twinkle * fullScale, 0.0, 0.55);
    v_depth = 0.35 + 0.45 * twinkle;
    gl_Position = vec4(px * 2.0 - 1.0, py * 2.0 - 1.0, 0.0, 1.0);
    gl_PointSize = max(1.4, baseSize * (1.55 + u_beat * 0.75) * u_dpr);
    return;
  }

  float binNorm = abs(sin(uEff * 2.0 + isBraidB * 0.8));
  float sv = texture2D(u_audioTex, vec2(binNorm, 0.5)).r;

  // Traveling beat shockwave ripples around each ribbon instead of scaling everything at once
  float wavePos = uEff * 2.0 - tRaw * (isBraidB > 0.5 ? -3.4 : 3.2);
  float shockBase = max(0.0, sin(wavePos));
  float shock = shockBase * shockBase * shockBase * (0.2 + u_beat * 1.1 + u_bass * 0.35);

  // Slow morph between tilted torus and sculptural figure-8 / Lissajous knot driven by song energy
  float morphCycle = 0.5 + 0.5 * sin(tRaw * 0.24);
  float knotMorph = smoothstep(0.18, 0.88, u_energy * 0.78 + morphCycle * 0.48);

  float availFrac = max(0.2, 1.0 - u_leftFrac);
  float baseRadX = mix(max(0.47 * availFrac * aspect, 0.59), max(0.62 * availFrac * aspect, 0.78), u_videoMode);
  float radiusX = min(mix(0.78, 0.96, u_videoMode), baseRadX)
                * mix(1.0, 0.93, isBraidB)
                * (1.0 + u_bass * 0.03 + shock * 0.065);
  float radiusZ = mix(0.44, 0.52, u_videoMode)
                * mix(1.0, 0.84, isBraidB)
                * (1.0 + u_bass * 0.03 + shock * 0.05);
  float tubeBase = mix(0.03, 0.035, u_videoMode) + u_bass * 0.018 + shock * 0.028;

  float twist = uEff * (isBraidB > 0.5 ? -2.0 : 2.0) + t * (isBraidB > 0.5 ? -1.4 : 1.25);
  float waveA = sin(uEff * 3.0 - t * 1.15) * (0.08 + u_mid * 0.12 + sv * 0.13);
  float waveB = cos(uEff * 5.0 + t * 1.65) * (0.03 + u_high * 0.075 + shock * 0.045);
  float rMult = 1.0 + waveA + waveB;

  float vAngle = v + twist;
  float scatterBurst = shock * isMist * 0.55;
  float disperse = isMist > 0.5
    ? tubeBase * (0.85 + spread * (0.48 + u_energy * 0.28 + scatterBurst))
    : tubeBase * (0.36 + sv * 0.48 + spread * 0.34);

  float vertSweep = mix(0.18, 0.25, u_videoMode) * mix(1.0, 1.28, isBraidB);
  float knotY = sin(uEff * 3.0 - t * 0.55) * 0.16 * knotMorph;
  float x = (radiusX * rMult + cos(vAngle) * disperse) * cos(uEff);
  float z = (radiusZ * rMult + cos(vAngle) * disperse) * sin(uEff) * (1.0 + 0.18 * knotMorph * cos(uEff));
  float y = sin(vAngle) * disperse * (0.95 + u_high * 0.32)
          + sin(uEff * 2.0 + t * 1.05 * mix(1.0, -1.0, isBraidB)) * (vertSweep + u_bass * 0.07 + shock * 0.045)
          + knotY * mix(1.0, -1.0, isBraidB);

  // Opposite tilts so Braid A and Braid B cross dynamically on both wings of the cover
  float rotX = isBraidB > 0.5
    ? mix(-0.48, -0.58, u_videoMode) - sin(t * 0.42) * 0.1
    : mix(0.56, 0.66, u_videoMode) + sin(t * 0.48) * 0.11;
  float rotY = isBraidB > 0.5
    ? -t * 0.24 + 0.9 + sin(t * 0.28) * 0.12
    : t * 0.3 + cos(t * 0.3) * 0.1;

  float cosY = cos(rotY);
  float sinY = sin(rotY);
  float x1 = x * cosY + z * sinY;
  float z1 = -x * sinY + z * cosY;

  float cosX = cos(rotX);
  float sinX = sin(rotX);
  float y2 = y * cosX - z1 * sinX;
  float z2 = y * sinX + z1 * cosX;

  float fov = max(1.6, radiusX * 2.5);
  float depth = max(0.35, fov + z2);
  float scale = fov / depth;

  float projScale = mix(1.68, 1.74, u_videoMode);
  float ndcX = (u_centerX * 2.0 - 1.0) + (x1 * scale) / aspect * projScale;
  float ndcY = (y2 * scale) * projScale;
  vec2 screenUv = vec2(ndcX * 0.5 + 0.5, ndcY * 0.5 + 0.5);

  float depthNorm = clamp(0.5 - z2 / max(0.45, radiusX * 1.65), 0.0, 1.0);
  v_depth = depthNorm;

  float depthAlpha = 0.28 + depthNorm * 0.72;
  float baseAlpha = isMist > 0.5
    ? 0.26 + u_energy * 0.16 + shock * 0.22
    : (isBraidB > 0.5
      ? 0.48 + sv * 0.22 + shock * 0.28
      : 0.56 + sv * 0.24 + shock * 0.3);
  float trailFade = u_trail > 0.5 ? (isMist > 0.5 ? 0.16 : 0.3) : 1.0;
  v_alpha = clamp(depthAlpha * baseAlpha * trailFade * fullScale, 0.0, 0.92);

  // Layer color separation: warm/shifted complement on Braid B, cooler on mist, bright spark on shockwave
  vec3 rawCol = sampleDotColor(screenUv);
  vec3 dotCol = isBraidB > 0.5
    ? shiftHue(rawCol, 0.58)
    : (isMist > 0.5 ? shiftHue(rawCol, -0.36) : rawCol);
  float whiteMix = isCore > 0.5
    ? (0.18 + min(0.52, shock * 0.42 + sv * 0.22))
    : (isBraidB > 0.5 ? (0.16 + min(0.44, shock * 0.38)) : 0.08);
  v_color = mix(dotCol, vec3(1.0, 0.98, 0.96), whiteMix);
  if (u_trail > 0.5) {
    v_color = mix(dotCol, vec3(0.92, 0.95, 1.0), 0.15);
  }

  gl_Position = vec4(ndcX, ndcY, 0.0, 1.0);
  float bokehSize = mix(1.22, 0.96, depthNorm); // Far dots bloom slightly wider and softer
  float sizeBoost = isCore > 0.5
    ? (1.02 + sv * 0.5 + shock * 0.48)
    : (isBraidB > 0.5 ? (0.94 + sv * 0.4 + shock * 0.4) : (0.9 + u_high * 0.28 + shock * 0.22));
  float trailScale = u_trail > 0.5 ? 0.78 : 1.0;
  float maxPt = (u_trail > 0.5 ? 14.0 : 18.0) * u_dpr;
  gl_PointSize = clamp(baseSize * scale * bokehSize * sizeBoost * trailScale * 2.9 * u_dpr, 1.4, maxPt);
}
`;

// Dedicated edge-traced contour shader: renders Sobel-extracted lines from the active cover/Canvas/video
// as a glowing particle sketch pulsing outward along edge normals on beats.
const EDGE_VERT_SRC = `
attribute vec4 a_edge; // x=localX (-1..1), y=localY (-1..1), z=nx, w=ny
attribute vec4 a_edgeColor; // rgb=pixel color, a=edge strength (0..1)

uniform vec2 u_res;
uniform float u_dpr;
uniform float u_time;
uniform float u_bass;
uniform float u_high;
uniform float u_energy;
uniform float u_beat;
uniform float u_full;
uniform float u_centerX;
uniform float u_videoMode;

varying vec3 v_color;
varying float v_alpha;
varying float v_depth;

void main() {
  float aspect = u_res.x / max(1.0, u_res.y);
  float strength = a_edgeColor.a;
  vec2 normal = a_edge.zw;

  // Organic traveling wave + kick-driven outward burst along the traced edge normal
  float wave = sin(u_time * 1.6 + a_edge.x * 5.2 - a_edge.y * 3.8) * (0.008 + u_energy * 0.008);
  float burst = (u_beat * 0.075 + u_bass * 0.028) * (0.45 + strength * 0.9);
  vec2 pos = a_edge.xy + normal * (burst + wave);

  // Project the traced contour across the widescreen stage (larger than the centered card)
  // so edges appear clearly in the open left and right wings instead of hiding behind the artwork.
  float halfH = 1.12 * (1.0 + u_bass * 0.04 + u_beat * 0.05);
  float ndcSpanX = mix(0.86, 0.92, u_videoMode) * (1.0 + u_bass * 0.04 + u_beat * 0.05);
  float ndcX = (u_centerX * 2.0 - 1.0) + pos.x * ndcSpanX;
  float ndcY = pos.y * halfH;

  // Boost dark/muted edge colors so silhouettes read cleanly against deep backdrops
  vec3 col = a_edgeColor.rgb;
  float mx = max(col.r, max(col.g, col.b));
  if (mx < 0.88 && mx > 0.02) {
    col *= 0.88 / mx;
  } else if (mx <= 0.02) {
    col = vec3(0.86, 0.92, 1.0);
  }
  float avg = (col.r + col.g + col.b) / 3.0;
  col = clamp(avg + (col - avg) * 1.4, 0.0, 1.0);
  v_color = mix(col, vec3(1.0, 0.98, 0.95), 0.28 + min(0.45, u_beat * 0.4 + strength * 0.22));

  float fullScale = 0.65 + 0.35 * u_full;
  v_depth = clamp(0.48 + strength * 0.5, 0.0, 1.0);
  v_alpha = clamp((0.36 + strength * 0.46 + u_beat * 0.2 + u_high * 0.1) * fullScale, 0.0, 0.9);

  gl_Position = vec4(ndcX, ndcY, 0.0, 1.0);
  float pt = (2.1 + strength * 2.8 + u_beat * 1.6 + u_energy * 0.6) * u_dpr;
  gl_PointSize = clamp(pt, 1.8, 10.0 * u_dpr);
}
`;

const PARTICLE_FRAG_SRC = `
precision mediump float;
varying vec3 v_color;
varying float v_alpha;
varying float v_depth;

void main() {
  vec2 c = gl_PointCoord - vec2(0.5);
  float r2 = dot(c, c);
  if (r2 > 0.25) discard;
  // Depth-of-field bokeh: crisp sharp pinpoint up front, softer wider glow in the back
  float sharpness = mix(7.2, 18.5, v_depth);
  float glow = exp(-r2 * sharpness);
  float core = smoothstep(mix(0.18, 0.11, v_depth), 0.0, r2) * mix(0.28, 0.65, v_depth);
  float rim = smoothstep(0.22, 0.17, r2) * smoothstep(0.11, 0.17, r2) * (1.0 - v_depth) * 0.22;
  gl_FragColor = vec4(v_color, v_alpha * (glow + core + rim));
}
`;

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.error("[ParallelVisualizer] shader compile error:", gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function linkProgram(gl: WebGLRenderingContext, vertSrc: string, fragSrc: string): WebGLProgram | null {
  const vert = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
  const frag = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  if (!vert || !frag) {
    if (vert) gl.deleteShader(vert);
    if (frag) gl.deleteShader(frag);
    return null;
  }
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vert);
    gl.deleteShader(frag);
    return null;
  }
  gl.attachShader(program, vert);
  gl.attachShader(program, frag);
  gl.linkProgram(program);
  gl.deleteShader(vert);
  gl.deleteShader(frag);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error("[ParallelVisualizer] program link error:", gl.getProgramInfoLog(program));
    gl.deleteProgram(program);
    return null;
  }
  return program;
}

function buildParticleData(count: number): Float32Array {
  const data = new Float32Array(count * 6);
  for (let i = 0; i < count; i++) {
    const h1 = ((i * 2654435761) >>> 0) / 4294967295;
    const h2 = (((i + 1013) * 1597334677) >>> 0) / 4294967295;
    const h3 = (((i + 4099) * 2246822519) >>> 0) / 4294967295;
    const h4 = (((i + 7919) * 3266489917) >>> 0) / 4294967295;
    // 0=core A (~44%), 1=mist A (~22%), 2=wing dust (~8%), 3=counter-braid B (~26%)
    const layer = h4 > 0.92 ? 2 : h4 > 0.66 ? 3 : h4 > 0.44 ? 1 : 0;
    const spread =
      layer === 2
        ? h3
        : layer === 1
          ? 0.42 + h3 * 1.1
          : layer === 3
            ? (h3 - 0.5) * 0.68
            : (h3 - 0.5) * 0.58;
    // Skewed distribution: mostly crisp stardust with a small fraction of larger hero orbs
    const heroSkew = Math.pow(h3, 2.35);
    const size =
      layer === 2
        ? 0.5 + heroSkew * 1.35
        : layer === 1
          ? 0.52 + heroSkew * 1.15
          : 0.5 + heroSkew * 1.85;
    const base = i * 6;
    data[base] = h1 * Math.PI * 2;
    data[base + 1] = h2 * Math.PI * 2;
    data[base + 2] = spread;
    data[base + 3] = h4 * Math.PI * 2;
    data[base + 4] = size;
    data[base + 5] = layer;
  }
  return data;
}

const SWARM_COUNT = 5400;
const EDGE_GRID = 96;
const EDGE_MAX_POINTS = 4200;
const EDGE_VIDEO_INTERVAL_MS = 125; // ~8 fps Sobel tracing for moving video/Canvas
const INK_DOT_COUNT = 90;
const AUDIO_TEX_WIDTH = 48;
const MEDIA_TEX_SIZE = 32;
const MEDIA_SAMPLE_INTERVAL_MS = 450;
const INK_MEDIA_SAMPLE_INTERVAL_MS = 950;
const INK_RENDER_SCALE = 0.42;
const SWARM_RENDER_SCALE = 0.7;

function extractEdgePoints(
  src: HTMLVideoElement | HTMLImageElement,
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  outPos: Float32Array,
  outCol: Float32Array
): number {
  const srcW = src instanceof HTMLVideoElement ? src.videoWidth : src.naturalWidth;
  const srcH = src instanceof HTMLVideoElement ? src.videoHeight : src.naturalHeight;
  if (srcW <= 0 || srcH <= 0) return 0;

  let pixels: Uint8ClampedArray;
  try {
    ctx.drawImage(src, 0, 0, EDGE_GRID, EDGE_GRID);
    pixels = ctx.getImageData(0, 0, EDGE_GRID, EDGE_GRID).data;
  } catch {
    return -1; // CORS tainted
  }
  const luma = new Float32Array(EDGE_GRID * EDGE_GRID);
  for (let i = 0; i < EDGE_GRID * EDGE_GRID; i++) {
    const p = i * 4;
    luma[i] = (0.299 * pixels[p] + 0.587 * pixels[p + 1] + 0.114 * pixels[p + 2]) / 255;
  }

  // Sobel edge magnitudes across interior pixels
  const mags = new Float32Array(EDGE_GRID * EDGE_GRID);
  let maxMag = 0;
  let sumMag = 0;
  let cnt = 0;
  for (let y = 1; y < EDGE_GRID - 1; y++) {
    const row = y * EDGE_GRID;
    for (let x = 1; x < EDGE_GRID - 1; x++) {
      const idx = row + x;
      const tl = luma[idx - EDGE_GRID - 1];
      const tc = luma[idx - EDGE_GRID];
      const tr = luma[idx - EDGE_GRID + 1];
      const ml = luma[idx - 1];
      const mr = luma[idx + 1];
      const bl = luma[idx + EDGE_GRID - 1];
      const bc = luma[idx + EDGE_GRID];
      const br = luma[idx + EDGE_GRID + 1];
      const gx = -tl - 2 * ml - bl + tr + 2 * mr + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      const m = Math.hypot(gx, gy);
      mags[idx] = m;
      if (m > maxMag) maxMag = m;
      sumMag += m;
      cnt++;
    }
  }
  if (maxMag < 0.06 || cnt === 0) return 0;

  const meanMag = sumMag / cnt;
  const threshold = Math.max(0.11, meanMag * 2.15);

  // Normalize edge points across [-1, 1] so they span cleanly behind and past the artwork in both wings
  const scaleX = 1;
  const scaleY = 1;

  // Deterministic stride selection so up to EDGE_MAX_POINTS evenly span the whole frame
  const candidates: number[] = [];
  for (let y = 1; y < EDGE_GRID - 1; y++) {
    const row = y * EDGE_GRID;
    for (let x = 1; x < EDGE_GRID - 1; x++) {
      const idx = row + x;
      if (mags[idx] >= threshold) {
        candidates.push(idx);
      }
    }
  }
  if (candidates.length === 0) return 0;

  const step = candidates.length > EDGE_MAX_POINTS ? candidates.length / EDGE_MAX_POINTS : 1;
  let out = 0;
  for (let ci = 0; ci < candidates.length && out < EDGE_MAX_POINTS; ci++) {
    if (step > 1 && Math.floor(ci / step) === Math.floor((ci - 1) / step)) continue;
    const idx = candidates[ci];
    const x = idx % EDGE_GRID;
    const y = (idx - x) / EDGE_GRID;
    const tl = luma[idx - EDGE_GRID - 1];
    const tc = luma[idx - EDGE_GRID];
    const tr = luma[idx - EDGE_GRID + 1];
    const ml = luma[idx - 1];
    const mr = luma[idx + 1];
    const bl = luma[idx + EDGE_GRID - 1];
    const bc = luma[idx + EDGE_GRID];
    const br = luma[idx + EDGE_GRID + 1];
    const gx = -tl - 2 * ml - bl + tr + 2 * mr + br;
    const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
    const inv = 1 / Math.max(0.0001, mags[idx]);

    const lx = ((x / (EDGE_GRID - 1)) * 2 - 1) * scaleX;
    const ly = (1 - (y / (EDGE_GRID - 1)) * 2) * scaleY;
    const p4 = out * 4;
    outPos[p4] = lx;
    outPos[p4 + 1] = ly;
    outPos[p4 + 2] = gx * inv;
    outPos[p4 + 3] = -gy * inv; // Flip Y into WebGL upward coords

    const p = idx * 4;
    outCol[p4] = pixels[p] / 255;
    outCol[p4 + 1] = pixels[p + 1] / 255;
    outCol[p4 + 2] = pixels[p + 2] / 255;
    outCol[p4 + 3] = Math.min(1, mags[idx] / maxMag);
    out++;
  }
  return out;
}

export default function ParallelVisualizer({
  variant,
  artworkUrl,
  videoElement,
  getRoomCanvas,
  audioElement,
  isPlaying,
  active,
  fullVisualizer,
  leftOffsetPx = 0,
}: ParallelVisualizerProps) {
  const glCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const mediaCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const edgeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const edgePosRef = useRef(new Float32Array(EDGE_MAX_POINTS * 4));
  const edgeColRef = useRef(new Float32Array(EDGE_MAX_POINTS * 4));
  const edgeCountRef = useRef(0);
  const edgeSourceKeyRef = useRef<string>("");
  const edgeTaintedRef = useRef(false);
  const artworkImgRef = useRef<HTMLImageElement | null>(null);
  const hasMediaRef = useRef(false);
  const videoElRef = useRef<HTMLVideoElement | null>(videoElement ?? null);
  videoElRef.current = videoElement ?? null;
  const bandsRef = useRef(createAudioBandsScratch());
  const spectrumRef = useRef(new Float32Array(AUDIO_TEX_WIDTH));
  const audioTexDataRef = useRef(new Uint8Array(AUDIO_TEX_WIDTH));
  const particleDataRef = useRef<Float32Array | null>(null);

  const variantRef = useRef(variant);
  variantRef.current = variant;
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const fullRef = useRef(fullVisualizer);
  fullRef.current = fullVisualizer;
  const videoModeRef = useRef(Boolean(videoElement));
  videoModeRef.current = Boolean(videoElement);
  const leftOffsetRef = useRef(leftOffsetPx);
  leftOffsetRef.current = leftOffsetPx;

  const [tabVisible, setTabVisible] = useState(() =>
    typeof document === "undefined" ? true : !document.hidden
  );
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVis = () => setTabVisible(!document.hidden);
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    if (!artworkUrl) {
      artworkImgRef.current = null;
      hasMediaRef.current = false;
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (!cancelled) {
        artworkImgRef.current = img;
        edgeSourceKeyRef.current = "";
        edgeTaintedRef.current = false;
      }
    };
    img.src = artworkUrl;
    return () => {
      cancelled = true;
    };
  }, [artworkUrl]);

  useEffect(() => {
    if (!active || !tabVisible) return;
    const glCanvas = glCanvasRef.current;
    if (!glCanvas) return;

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
      (glCanvas.getContext("webgl2", glOpts) as WebGLRenderingContext | null) ||
      glCanvas.getContext("webgl", glOpts);
    if (!gl) return;

    const hasVertexTex = Number(gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS)) > 0;

    const quadBuf = gl.createBuffer();
    if (quadBuf) {
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
        gl.STATIC_DRAW
      );
    }

    if (!particleDataRef.current) {
      particleDataRef.current = buildParticleData(SWARM_COUNT);
    }
    const particleBuf = gl.createBuffer();
    if (particleBuf) {
      gl.bindBuffer(gl.ARRAY_BUFFER, particleBuf);
      gl.bufferData(gl.ARRAY_BUFFER, particleDataRef.current, gl.STATIC_DRAW);
    }

    const edgePosBuf = gl.createBuffer();
    if (edgePosBuf) {
      gl.bindBuffer(gl.ARRAY_BUFFER, edgePosBuf);
      gl.bufferData(gl.ARRAY_BUFFER, edgePosRef.current, gl.DYNAMIC_DRAW);
    }
    const edgeColBuf = gl.createBuffer();
    if (edgeColBuf) {
      gl.bindBuffer(gl.ARRAY_BUFFER, edgeColBuf);
      gl.bufferData(gl.ARRAY_BUFFER, edgeColRef.current, gl.DYNAMIC_DRAW);
    }

    if (!edgeCanvasRef.current) {
      const ec = document.createElement("canvas");
      ec.width = EDGE_GRID;
      ec.height = EDGE_GRID;
      edgeCanvasRef.current = ec;
    }
    const edgeCtx = edgeCanvasRef.current.getContext("2d", { willReadFrequently: true });

    // Tiny 48x1 LUMINANCE FFT spectrum texture (48 bytes per frame)
    const audioTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, audioTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.LUMINANCE,
      AUDIO_TEX_WIDTH,
      1,
      0,
      gl.LUMINANCE,
      gl.UNSIGNED_BYTE,
      audioTexDataRef.current
    );

    // Tiny 32x32 RGBA texture sampled at ~2.2 fps from Kawarp's live canvas (pre-allocated once for texSubImage2D)
    const mediaTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, mediaTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      MEDIA_TEX_SIZE,
      MEDIA_TEX_SIZE,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array(MEDIA_TEX_SIZE * MEDIA_TEX_SIZE * 4).fill(228)
    );

    if (!mediaCanvasRef.current) {
      const mc = document.createElement("canvas");
      mc.width = MEDIA_TEX_SIZE;
      mc.height = MEDIA_TEX_SIZE;
      mediaCanvasRef.current = mc;
    }
    const mediaCtx = mediaCanvasRef.current.getContext("2d", { alpha: false });

    const uploadMedia = (src: HTMLCanvasElement | HTMLImageElement): boolean => {
      if (!mediaCtx || !mediaCanvasRef.current) return false;
      try {
        mediaCtx.drawImage(src, 0, 0, MEDIA_TEX_SIZE, MEDIA_TEX_SIZE);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, mediaTex);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, mediaCanvasRef.current);
        return true;
      } catch {
        return false;
      }
    };

    if (artworkImgRef.current) {
      hasMediaRef.current = uploadMedia(artworkImgRef.current);
    }

    const inkProgram = linkProgram(gl, VERT_SRC, BG_FRAG_SRC);
    const inkLocs = inkProgram
      ? {
          aPos: gl.getAttribLocation(inkProgram, "a_pos"),
          uRes: gl.getUniformLocation(inkProgram, "u_res"),
          uTime: gl.getUniformLocation(inkProgram, "u_time"),
          uBass: gl.getUniformLocation(inkProgram, "u_bass"),
          uMid: gl.getUniformLocation(inkProgram, "u_mid"),
          uHigh: gl.getUniformLocation(inkProgram, "u_high"),
          uEnergy: gl.getUniformLocation(inkProgram, "u_energy"),
          uBeat: gl.getUniformLocation(inkProgram, "u_beat"),
          uFull: gl.getUniformLocation(inkProgram, "u_full"),
          uCenterX: gl.getUniformLocation(inkProgram, "u_centerX"),
          uIsSwarm: gl.getUniformLocation(inkProgram, "u_isSwarm"),
          uHasMedia: gl.getUniformLocation(inkProgram, "u_hasMedia"),
          uMediaTex: gl.getUniformLocation(inkProgram, "u_mediaTex"),
        }
      : null;

    const pProgram = hasVertexTex ? linkProgram(gl, PARTICLE_VERT_SRC, PARTICLE_FRAG_SRC) : null;
    const eProgram = linkProgram(gl, EDGE_VERT_SRC, PARTICLE_FRAG_SRC);
    const eLocs = eProgram
      ? {
          aEdge: gl.getAttribLocation(eProgram, "a_edge"),
          aEdgeColor: gl.getAttribLocation(eProgram, "a_edgeColor"),
          uRes: gl.getUniformLocation(eProgram, "u_res"),
          uDpr: gl.getUniformLocation(eProgram, "u_dpr"),
          uTime: gl.getUniformLocation(eProgram, "u_time"),
          uBass: gl.getUniformLocation(eProgram, "u_bass"),
          uHigh: gl.getUniformLocation(eProgram, "u_high"),
          uEnergy: gl.getUniformLocation(eProgram, "u_energy"),
          uBeat: gl.getUniformLocation(eProgram, "u_beat"),
          uFull: gl.getUniformLocation(eProgram, "u_full"),
          uCenterX: gl.getUniformLocation(eProgram, "u_centerX"),
          uVideoMode: gl.getUniformLocation(eProgram, "u_videoMode"),
        }
      : null;
    const pLocs = pProgram
      ? {
          aSeed: gl.getAttribLocation(pProgram, "a_seed"),
          aMeta: gl.getAttribLocation(pProgram, "a_meta"),
          uRes: gl.getUniformLocation(pProgram, "u_res"),
          uDpr: gl.getUniformLocation(pProgram, "u_dpr"),
          uTime: gl.getUniformLocation(pProgram, "u_time"),
          uBass: gl.getUniformLocation(pProgram, "u_bass"),
          uMid: gl.getUniformLocation(pProgram, "u_mid"),
          uHigh: gl.getUniformLocation(pProgram, "u_high"),
          uEnergy: gl.getUniformLocation(pProgram, "u_energy"),
          uBeat: gl.getUniformLocation(pProgram, "u_beat"),
          uFull: gl.getUniformLocation(pProgram, "u_full"),
          uVideoMode: gl.getUniformLocation(pProgram, "u_videoMode"),
          uCenterX: gl.getUniformLocation(pProgram, "u_centerX"),
          uLeftFrac: gl.getUniformLocation(pProgram, "u_leftFrac"),
          uIsSwarm: gl.getUniformLocation(pProgram, "u_isSwarm"),
          uHasMedia: gl.getUniformLocation(pProgram, "u_hasMedia"),
          uTrail: gl.getUniformLocation(pProgram, "u_trail"),
          uAudioTex: gl.getUniformLocation(pProgram, "u_audioTex"),
          uMediaTex: gl.getUniformLocation(pProgram, "u_mediaTex"),
        }
      : null;

    let cssW = 1;
    let cssH = 1;
    let dpr = 1;
    let appliedVariant: ParallelVisualizerVariant = variantRef.current;

    const resize = (mode: ParallelVisualizerVariant) => {
      appliedVariant = mode;
      dpr = Math.min(window.devicePixelRatio || 1, 1.25);
      const scale = mode === "ink" ? INK_RENDER_SCALE : SWARM_RENDER_SCALE;
      cssW = Math.max(1, Math.floor(window.innerWidth));
      cssH = Math.max(1, Math.floor(window.innerHeight));
      const rw = Math.max(1, Math.floor(cssW * dpr * scale));
      const rh = Math.max(1, Math.floor(cssH * dpr * scale));
      if (glCanvas.width !== rw || glCanvas.height !== rh) {
        glCanvas.width = rw;
        glCanvas.height = rh;
        gl.viewport(0, 0, rw, rh);
      }
    };
    const onWindowResize = () => resize(variantRef.current);
    resize(variantRef.current);
    window.addEventListener("resize", onWindowResize);

    gl.clearColor(0, 0, 0, 0);

    let simTime = 0;
    let lastNow = performance.now();
    let lastMediaSampleMs = 0;
    let lastEdgeSampleMs = 0;
    let smoothBass = 0;
    let smoothMid = 0;
    let smoothHigh = 0;
    let smoothEnergy = 0;
    let smoothBeat = 0;
    let smoothFull = fullRef.current ? 1 : 0;
    let smoothVideoMode = videoModeRef.current ? 1 : 0;
    let smoothLeftPx = leftOffsetRef.current;
    let rafId = 0;

    const frame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) * 0.001));
      lastNow = now;

      const activeKey = variantRef.current;
      if (activeKey !== appliedVariant) {
        resize(activeKey);
      }

      const playingNow = isPlayingRef.current && !reducedMotion;
      const bands = sampleAudioBands(audioElement, playingNow, now, bandsRef.current);

      // Refresh the tiny 32x32 dot-color field from Kawarp's live canvas (slower in Ink for its subtle dust)
      const sampleInterval = activeKey === "ink" ? INK_MEDIA_SAMPLE_INTERVAL_MS : MEDIA_SAMPLE_INTERVAL_MS;
      if (now - lastMediaSampleMs > sampleInterval) {
        lastMediaSampleMs = now;
        const roomCanvas = getRoomCanvas?.() ?? null;
        if (roomCanvas && roomCanvas.width > 0 && roomCanvas.height > 0) {
          hasMediaRef.current = uploadMedia(roomCanvas);
        } else if (!hasMediaRef.current && artworkImgRef.current) {
          hasMediaRef.current = uploadMedia(artworkImgRef.current);
        }
      }

      if (activeKey === "swarm") {
        // Trace active frame edges (cover once; Canvas/video at ~8 fps) for the particle sketch overlay
        if (edgeCtx && edgeCanvasRef.current && edgePosBuf && edgeColBuf && !edgeTaintedRef.current) {
          const liveVideo = videoElRef.current;
          const hasLiveVideo = Boolean(liveVideo && liveVideo.readyState >= 2 && liveVideo.videoWidth > 0);
          if (hasLiveVideo && now - lastEdgeSampleMs >= EDGE_VIDEO_INTERVAL_MS) {
            lastEdgeSampleMs = now;
            const n = extractEdgePoints(liveVideo!, edgeCanvasRef.current, edgeCtx, edgePosRef.current, edgeColRef.current);
            if (n < 0) {
              edgeTaintedRef.current = true;
              edgeCountRef.current = 0;
            } else {
              edgeCountRef.current = n;
              if (n > 0) {
                gl.bindBuffer(gl.ARRAY_BUFFER, edgePosBuf);
                gl.bufferSubData(gl.ARRAY_BUFFER, 0, edgePosRef.current.subarray(0, n * 4));
                gl.bindBuffer(gl.ARRAY_BUFFER, edgeColBuf);
                gl.bufferSubData(gl.ARRAY_BUFFER, 0, edgeColRef.current.subarray(0, n * 4));
              }
            }
          } else if (!hasLiveVideo && artworkImgRef.current) {
            const artKey = artworkImgRef.current.src || "art";
            if (edgeSourceKeyRef.current !== artKey) {
              edgeSourceKeyRef.current = artKey;
              const n = extractEdgePoints(artworkImgRef.current, edgeCanvasRef.current, edgeCtx, edgePosRef.current, edgeColRef.current);
              if (n < 0) {
                edgeTaintedRef.current = true;
                edgeCountRef.current = 0;
              } else {
                edgeCountRef.current = n;
                if (n > 0) {
                  gl.bindBuffer(gl.ARRAY_BUFFER, edgePosBuf);
                  gl.bufferSubData(gl.ARRAY_BUFFER, 0, edgePosRef.current.subarray(0, n * 4));
                  gl.bindBuffer(gl.ARRAY_BUFFER, edgeColBuf);
                  gl.bufferSubData(gl.ARRAY_BUFFER, 0, edgeColRef.current.subarray(0, n * 4));
                }
              }
            }
          }
        }

        const spec = spectrumRef.current;
        sampleSpectrumBars(audioElement, playingNow, now, spec);
        const texBytes = audioTexDataRef.current;
        for (let i = 0; i < AUDIO_TEX_WIDTH; i++) {
          texBytes[i] = Math.max(0, Math.min(255, Math.round(spec[i] * 255)));
        }
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, audioTex);
        gl.texSubImage2D(
          gl.TEXTURE_2D,
          0,
          0,
          0,
          AUDIO_TEX_WIDTH,
          1,
          gl.LUMINANCE,
          gl.UNSIGNED_BYTE,
          texBytes
        );
      }

      const tBass = playingNow ? bands.bass : 0;
      const tMid = playingNow ? bands.mid : 0;
      const tHigh = playingNow ? bands.high : 0;
      const tEnergy = playingNow ? bands.energy : 0;
      const tBeat = playingNow ? bands.beat : 0;

      smoothBass += (tBass - smoothBass) * (tBass > smoothBass ? 0.45 : 0.16);
      smoothMid += (tMid - smoothMid) * (tMid > smoothMid ? 0.32 : 0.14);
      smoothHigh += (tHigh - smoothHigh) * (tHigh > smoothHigh ? 0.34 : 0.14);
      smoothEnergy += (tEnergy - smoothEnergy) * 0.18;
      smoothBeat = tBeat > smoothBeat ? tBeat : smoothBeat * 0.82;
      smoothFull += ((fullRef.current ? 1 : 0) - smoothFull) * 0.14;
      smoothVideoMode += ((videoModeRef.current ? 1 : 0) - smoothVideoMode) * 0.08;
      smoothLeftPx += (leftOffsetRef.current - smoothLeftPx) * 0.16;

      const speedMult = playingNow
        ? 0.7 + smoothMid * 1.8 + smoothHigh * 2.2 + smoothBeat * 4.2
        : 0.12;
      simTime += dt * speedMult;

      const availW = Math.max(1, cssW - smoothLeftPx);
      const centerX = (smoothLeftPx + availW * 0.5) / Math.max(1, cssW);
      const leftFrac = Math.max(0, Math.min(0.6, smoothLeftPx / Math.max(1, cssW)));
      const effectiveScale = activeKey === "ink" ? INK_RENDER_SCALE : SWARM_RENDER_SCALE;

      gl.clear(gl.COLOR_BUFFER_BIT);

      // Backdrop shaping pass: deep stage spotlight for Swarm, carved obsidian fissures for Ink
      if (inkProgram && inkLocs && quadBuf) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(inkProgram);
        gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
        gl.enableVertexAttribArray(inkLocs.aPos);
        gl.vertexAttribPointer(inkLocs.aPos, 2, gl.FLOAT, false, 0, 0);
        if (pLocs && pLocs.aSeed >= 0 && pLocs.aSeed !== inkLocs.aPos) {
          gl.disableVertexAttribArray(pLocs.aSeed);
        }
        if (pLocs && pLocs.aMeta >= 0 && pLocs.aMeta !== inkLocs.aPos) {
          gl.disableVertexAttribArray(pLocs.aMeta);
        }
        gl.uniform2f(inkLocs.uRes, glCanvas.width, glCanvas.height);
        gl.uniform1f(inkLocs.uTime, simTime);
        gl.uniform1f(inkLocs.uBass, smoothBass);
        gl.uniform1f(inkLocs.uMid, smoothMid);
        gl.uniform1f(inkLocs.uHigh, smoothHigh);
        gl.uniform1f(inkLocs.uEnergy, smoothEnergy);
        gl.uniform1f(inkLocs.uBeat, smoothBeat);
        gl.uniform1f(inkLocs.uFull, smoothFull);
        gl.uniform1f(inkLocs.uCenterX, centerX);
        gl.uniform1f(inkLocs.uIsSwarm, activeKey === "swarm" ? 1.0 : 0.0);
        gl.uniform1f(inkLocs.uHasMedia, hasMediaRef.current ? 1.0 : 0.0);
        gl.uniform1i(inkLocs.uMediaTex, 1);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }

      const isSwarm = activeKey === "swarm";
      // Swarm now uses the crisp frame-traced particle sketch (SwarmEdgeOverlay) inside the
      // artwork stage, so skip the separate outer ribbon pass to keep the stage focused and cheap.
      if (pProgram && pLocs && particleBuf && !isSwarm) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
        gl.useProgram(pProgram);
        if (inkLocs && inkLocs.aPos >= 0 && inkLocs.aPos !== pLocs.aSeed && inkLocs.aPos !== pLocs.aMeta) {
          gl.disableVertexAttribArray(inkLocs.aPos);
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, particleBuf);
        const stride = 6 * 4;
        if (pLocs.aSeed >= 0) {
          gl.enableVertexAttribArray(pLocs.aSeed);
          gl.vertexAttribPointer(pLocs.aSeed, 4, gl.FLOAT, false, stride, 0);
        }
        if (pLocs.aMeta >= 0) {
          gl.enableVertexAttribArray(pLocs.aMeta);
          gl.vertexAttribPointer(pLocs.aMeta, 2, gl.FLOAT, false, stride, 4 * 4);
        }
        gl.uniform1i(pLocs.uAudioTex, 0);
        gl.uniform1i(pLocs.uMediaTex, 1);
        gl.uniform1f(pLocs.uHasMedia, hasMediaRef.current ? 1.0 : 0.0);
        gl.uniform2f(pLocs.uRes, glCanvas.width, glCanvas.height);
        gl.uniform1f(pLocs.uDpr, dpr * effectiveScale);
        gl.uniform1f(pLocs.uTime, simTime);
        gl.uniform1f(pLocs.uBass, smoothBass);
        gl.uniform1f(pLocs.uMid, smoothMid);
        gl.uniform1f(pLocs.uHigh, smoothHigh);
        gl.uniform1f(pLocs.uEnergy, smoothEnergy);
        gl.uniform1f(pLocs.uBeat, smoothBeat);
        gl.uniform1f(pLocs.uFull, smoothFull);
        gl.uniform1f(pLocs.uVideoMode, smoothVideoMode);
        gl.uniform1f(pLocs.uCenterX, centerX);
        gl.uniform1f(pLocs.uLeftFrac, leftFrac);
        gl.uniform1f(pLocs.uIsSwarm, 0.0);
        gl.uniform1f(pLocs.uTrail, 0.0);
        gl.drawArrays(gl.POINTS, 0, INK_DOT_COUNT);
      }

      if (!reducedMotion) {
        rafId = requestAnimationFrame(frame);
      }
    };

    rafId = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", onWindowResize);
      if (inkProgram) gl.deleteProgram(inkProgram);
      if (pProgram) gl.deleteProgram(pProgram);
      if (eProgram) gl.deleteProgram(eProgram);
      if (quadBuf) gl.deleteBuffer(quadBuf);
      if (particleBuf) gl.deleteBuffer(particleBuf);
      if (edgePosBuf) gl.deleteBuffer(edgePosBuf);
      if (edgeColBuf) gl.deleteBuffer(edgeColBuf);
      if (audioTex) gl.deleteTexture(audioTex);
      if (mediaTex) gl.deleteTexture(mediaTex);
    };
  }, [active, tabVisible, reducedMotion, audioElement, getRoomCanvas]);

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
      <canvas ref={glCanvasRef} className="block h-full w-full" />
    </div>
  );
}
