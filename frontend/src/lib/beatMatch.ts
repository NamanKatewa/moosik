import { getStoredBeatAnalysis, saveStoredBeatAnalysis } from "@/lib/api";

export type TransitionStyle = "3band-blend" | "filter-drop" | "echo-out" | "tape-drop";

export interface TrackBeatAnalysis {
  videoId: string;
  bpm: number;
  confidence: number;
  beatPeriodSec: number;
  /** Phase offset in seconds [0, beatPeriodSec) where beats land */
  beatOffsetSec: number;
  /** Phase offset in seconds [0, beatPeriodSec * 4) where 4/4 downbeats land */
  downbeatOffsetSec: number;
  /** First non-silent / beat-aligned entry point in seconds */
  introEntrySec: number;
  /** Suggested outro start in seconds (before trailing silence) */
  outroStartSec: number;
  /** RMS loudness of the main body (0..1) for gain matching */
  rmsLoudness: number;
  /** Relative mid-band (vocal) density in the first 12s (0..1+) */
  headVocalRatio: number;
  durationSec: number;
}

export interface TransitionPlan {
  style: TransitionStyle;
  overlapSec: number;
  triggerSec: number;
  beatMatched: boolean;
  tempoRatio: number;
  gainCompB: number;
  label: string;
}

const MAX_CACHE_ENTRIES = 250;
const analysisCache = new Map<string, TrackBeatAnalysis>();
const inflightAnalysis = new Map<string, Promise<TrackBeatAnalysis | null>>();

function setCachedBeatAnalysis(videoId: string, value: TrackBeatAnalysis): void {
  if (analysisCache.has(videoId)) {
    analysisCache.delete(videoId);
  }
  if (analysisCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = analysisCache.keys().next().value;
    if (oldestKey !== undefined) analysisCache.delete(oldestKey);
  }
  analysisCache.set(videoId, value);
}

function yieldToMain(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export function getCachedBeatAnalysis(videoId: string): TrackBeatAnalysis | null {
  return analysisCache.get(videoId) ?? null;
}

/**
 * Normalize BPM into a comfortable DJ-mixing range [72, 165] by folding
 * obvious half-time / double-time detections.
 */
function normalizeBpm(bpm: number): number {
  let b = bpm;
  while (b < 72 && b > 0) b *= 2;
  while (b > 165) b /= 2;
  return Math.round(b * 10) / 10;
}

/**
 * Given two BPMs, find the ratio bpmA / bpmB that brings bpmB closest to bpmA,
 * accounting for half-time / double-time relationships (e.g. 70 vs 140).
 */
export function getTempoMatchRatio(bpmA: number, bpmB: number): {
  ratio: number;
  diffPct: number;
  canBeatMatch: boolean;
} {
  if (bpmA <= 0 || bpmB <= 0) {
    return { ratio: 1, diffPct: 1, canBeatMatch: false };
  }
  const candidates = [bpmB, bpmB * 2, bpmB / 2];
  let bestTarget = bpmB;
  let bestDiff = Math.abs(bpmA - bpmB) / bpmA;
  for (const c of candidates) {
    const diff = Math.abs(bpmA - c) / bpmA;
    if (diff < bestDiff) {
      bestDiff = diff;
      bestTarget = c;
    }
  }
  const ratio = bpmA / bestTarget;
  // Within +-10% tempo difference sounds natural with preservesPitch = true
  return {
    ratio,
    diffPct: bestDiff,
    canBeatMatch: bestDiff <= 0.1,
  };
}

/**
 * Snap a target time (in seconds) to the nearest beat on the track's grid.
 */
export function snapToBeat(timeSec: number, beatOffsetSec: number, beatPeriodSec: number): number {
  if (beatPeriodSec <= 0) return Math.max(0, timeSec);
  const k = Math.round((timeSec - beatOffsetSec) / beatPeriodSec);
  return Math.max(0, beatOffsetSec + k * beatPeriodSec);
}

/**
 * Find the next beat strictly after `afterSec`.
 */
export function nextBeatAfter(afterSec: number, beatOffsetSec: number, beatPeriodSec: number): number {
  if (beatPeriodSec <= 0) return Math.max(0, afterSec);
  const k = Math.floor((afterSec - beatOffsetSec) / beatPeriodSec) + 1;
  return Math.max(0, beatOffsetSec + k * beatPeriodSec);
}

let sharedDecoderCtx: AudioContext | null = null;
function getDecoderContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!sharedDecoderCtx || sharedDecoderCtx.state === "closed") {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    sharedDecoderCtx = new AudioCtx();
  }
  return sharedDecoderCtx;
}

async function fetchAndDecodeAudio(
  videoId: string,
  streamUrl: string,
  signal?: AbortSignal
): Promise<AudioBuffer | null> {
  const ctx = getDecoderContext();
  if (!ctx) return null;

  // Bypass Chromium's HTTP cache lock held by active <audio> elements streaming the same URL.
  const analysisUrl = streamUrl + (streamUrl.includes("?") ? "&" : "?") + "analysis=1";

  // Fetch 1.5 MB (~75-90s of 128kbps Opus/AAC) for fast BPM + beat-grid + intro analysis.
  // If partial decoding fails (e.g. MP4 moov atom at end), fall back to full fetch.
  const tryFetch = async (useRange: boolean): Promise<ArrayBuffer | null> => {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (signal?.aborted) return null;
      const attemptCtrl = new AbortController();
      const onParentAbort = () => attemptCtrl.abort();
      signal?.addEventListener("abort", onParentAbort, { once: true });
      const timeoutId = window.setTimeout(() => attemptCtrl.abort(), 15000);
      try {
        const res = await fetch(analysisUrl, {
          signal: attemptCtrl.signal,
          headers: useRange ? { Range: "bytes=0-1572863" } : undefined,
        });
        if (res.ok) {
          return await res.arrayBuffer();
        }
      } catch {
        if (signal?.aborted) return null;
      } finally {
        window.clearTimeout(timeoutId);
        signal?.removeEventListener("abort", onParentAbort);
      }
      if (attempt === 0 && !signal?.aborted) {
        await new Promise((r) => setTimeout(r, 1200));
      }
    }
    return null;
  };

  try {
    let raw = await tryFetch(true);
    if (!raw || signal?.aborted) return null;
    try {
      return await ctx.decodeAudioData(raw.slice(0));
    } catch {
      if (signal?.aborted) return null;
      raw = await tryFetch(false);
      if (!raw || signal?.aborted) return null;
      return await ctx.decodeAudioData(raw);
    }
  } catch (err) {
    if (!signal?.aborted) {
      console.warn("[beatMatch] audio decode failed for", videoId, err);
    }
    return null;
  }
}

/**
 * Compute a low-pass kick/bass onset strength envelope at 100 Hz (10ms hop).
 */
function computeOnsetEnvelope(buffer: AudioBuffer): {
  envelope: Float32Array;
  hopSec: number;
  frameRms: Float32Array;
  frameVocalRms: Float32Array;
} {
  const sr = buffer.sampleRate;
  const len = buffer.length;
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;

  // 10ms hop => 100 frames/sec
  const hopSamples = Math.max(1, Math.floor(sr * 0.01));
  const hopSec = hopSamples / sr;
  const numFrames = Math.floor(len / hopSamples);
  const envelope = new Float32Array(numFrames);
  const frameRms = new Float32Array(numFrames);
  const frameVocalRms = new Float32Array(numFrames);

  // 1-pole lowpass around ~180 Hz for kick/bass transients, plus ~300-3000 Hz bandpass for vocal/mid presence.
  // Stride by 2 samples (~22 kHz effective) to halve CPU cost.
  const stride = sr >= 32000 ? 2 : 1;
  const dt = stride / sr;
  const alphaBass = dt / (1 / (2 * Math.PI * 180) + dt);
  const alphaMidHi = dt / (1 / (2 * Math.PI * 300) + dt);
  const alphaMidLo = dt / (1 / (2 * Math.PI * 3000) + dt);
  let lp = 0;
  let midHpPrev = 0;
  let midHpInPrev = 0;
  let midLp = 0;
  let prevBassEnergy = 0;
  const samplesPerHop = Math.max(1, Math.floor(hopSamples / stride));

  for (let f = 0; f < numFrames; f++) {
    const start = f * hopSamples;
    let bassSum = 0;
    let fullSum = 0;
    let vocalSum = 0;
    for (let i = 0; i < hopSamples; i += stride) {
      const idx = start + i;
      const sample = ch1 ? 0.5 * (ch0[idx] + ch1[idx]) : ch0[idx];
      lp = lp + alphaBass * (sample - lp);
      bassSum += lp * lp;
      fullSum += sample * sample;

      // Simple vocal-band pass (300Hz HP -> 3kHz LP)
      const hp = (1 - alphaMidHi) * (midHpPrev + sample - midHpInPrev);
      midHpPrev = hp;
      midHpInPrev = sample;
      midLp = midLp + alphaMidLo * (hp - midLp);
      vocalSum += midLp * midLp;
    }
    const bassEnergy = Math.sqrt(bassSum / samplesPerHop);
    frameRms[f] = Math.sqrt(fullSum / samplesPerHop);
    frameVocalRms[f] = Math.sqrt(vocalSum / samplesPerHop);

    // Half-wave rectified flux of bass energy
    const flux = Math.max(0, bassEnergy - prevBassEnergy);
    envelope[f] = flux;
    prevBassEnergy = bassEnergy * 0.85 + prevBassEnergy * 0.15;
  }

  return { envelope, hopSec, frameRms, frameVocalRms };
}

function estimateBpmAndPhase(
  envelope: Float32Array,
  hopSec: number
): {
  bpm: number;
  beatPeriodSec: number;
  beatOffsetSec: number;
  downbeatOffsetSec: number;
  confidence: number;
} {
  const n = envelope.length;
  if (n < 400) {
    return { bpm: 120, beatPeriodSec: 0.5, beatOffsetSec: 0, downbeatOffsetSec: 0, confidence: 0 };
  }

  // Analyze up to 90 seconds from the middle/body so intros don't skew tempo
  const startFrame = Math.min(Math.floor(n * 0.15), Math.max(0, n - 9000));
  const endFrame = Math.min(n, startFrame + 9000);
  const windowLen = endFrame - startFrame;

  // Autocorrelation over BPM range [65, 175]
  const minBpm = 65;
  const maxBpm = 175;
  const minLag = Math.floor(60 / (maxBpm * hopSec));
  const maxLag = Math.ceil(60 / (minBpm * hopSec));

  let bestLag = Math.round(0.5 / hopSec);
  let bestScore = -1;
  let secondScore = -1;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    const count = windowLen - lag;
    if (count <= 0) continue;
    for (let i = startFrame; i < endFrame - lag; i++) {
      sum += envelope[i] * envelope[i + lag];
    }
    let score = sum / count;

    // Gentle perceptual tempo prior centered around ~118 BPM to reduce half/double-time ambiguity
    const candBpm = 60 / (lag * hopSec);
    const prior = Math.exp(-0.5 * Math.pow((Math.log2(candBpm / 118)) / 0.55, 2));
    score *= 0.75 + 0.25 * prior;

    if (score > bestScore) {
      secondScore = bestScore;
      bestScore = score;
      bestLag = lag;
    } else if (score > secondScore) {
      secondScore = score;
    }
  }

  // Parabolic refinement around bestLag
  const rawBpm = 60 / (bestLag * hopSec);
  const bpm = normalizeBpm(rawBpm);
  const beatPeriodSec = 60 / bpm;
  const confidence = bestScore > 0 ? Math.min(1, Math.max(0, (bestScore - Math.max(0, secondScore)) / bestScore + 0.35)) : 0;

  // Phase estimation: test 32 candidate phases in [0, beatPeriodSec)
  const periodFrames = beatPeriodSec / hopSec;
  const phaseSteps = 32;
  let bestPhaseStep = 0;
  let bestPhaseScore = -1;

  for (let p = 0; p < phaseSteps; p++) {
    const offsetFrames = (p / phaseSteps) * periodFrames;
    let score = 0;
    let beats = 0;
    for (let b = 0; ; b++) {
      const center = Math.round(startFrame + offsetFrames + b * periodFrames);
      if (center >= endFrame - 1) break;
      const localPeak = Math.max(
        envelope[Math.max(0, center - 1)],
        envelope[center],
        envelope[Math.min(n - 1, center + 1)]
      );
      score += localPeak;
      beats++;
    }
    if (beats > 0 && score / beats > bestPhaseScore) {
      bestPhaseScore = score / beats;
      bestPhaseStep = p;
    }
  }

  const beatOffsetSec = ((bestPhaseStep / phaseSteps) * beatPeriodSec) % beatPeriodSec;

  // Downbeat (bar 1) estimation among the 4 beat slots [0, 1, 2, 3]
  let bestBarSlot = 0;
  let bestBarScore = -1;
  for (let slot = 0; slot < 4; slot++) {
    let slotScore = 0;
    let bars = 0;
    for (let bar = 0; ; bar++) {
      const bIdx = bar * 4 + slot;
      const center = Math.round(startFrame + (beatOffsetSec + bIdx * beatPeriodSec) / hopSec);
      if (center >= endFrame - 1) break;
      slotScore += envelope[center];
      bars++;
    }
    if (bars > 0 && slotScore / bars > bestBarScore) {
      bestBarScore = slotScore / bars;
      bestBarSlot = slot;
    }
  }
  const downbeatOffsetSec = (beatOffsetSec + bestBarSlot * beatPeriodSec) % (beatPeriodSec * 4);

  return { bpm, beatPeriodSec, beatOffsetSec, downbeatOffsetSec, confidence };
}

function analyzeTrackStructure(
  frameRms: Float32Array,
  frameVocalRms: Float32Array,
  envelope: Float32Array,
  hopSec: number,
  durationSec: number,
  decodedDurationSec: number,
  beatOffsetSec: number,
  downbeatOffsetSec: number,
  beatPeriodSec: number
): { introEntrySec: number; outroStartSec: number; rmsLoudness: number; headVocalRatio: number } {
  const n = frameRms.length;
  if (n === 0) {
    return {
      introEntrySec: 0,
      outroStartSec: Math.max(0, durationSec - 10),
      rmsLoudness: 0.15,
      headVocalRatio: 0.5,
    };
  }

  // Estimate 60th-percentile body RMS using a strided Float32Array (zero GC, fast native sort)
  const sampleCount = Math.ceil(n / 4);
  const scratch = new Float32Array(sampleCount);
  let nonSilentCount = 0;
  for (let i = 0; i < n; i += 4) {
    const v = frameRms[i];
    if (v > 0.002) {
      scratch[nonSilentCount++] = v;
    }
  }
  const activeSlice = scratch.subarray(0, nonSilentCount).sort();
  const bodyRms = nonSilentCount > 0 ? activeSlice[Math.floor(nonSilentCount * 0.6)] : 0.12;
  const entryThreshold = Math.max(0.012, bodyRms * 0.25);

  // First frame above entryThreshold (skip leading silence)
  let introFrame = 0;
  for (let i = 0; i < Math.min(n, Math.floor(20 / hopSec)); i++) {
    if (frameRms[i] >= entryThreshold) {
      introFrame = i;
      break;
    }
  }
  const rawIntroSec = introFrame * hopSec;

  // Scan first 24s for the first strong kick/beat onset so we don't fade in 15s of silent/ambient pad
  let maxOnset = 0;
  const scanEnd = Math.min(n, Math.floor(60 / hopSec));
  for (let i = Math.floor(10 / hopSec); i < scanEnd; i++) {
    if (envelope[i] > maxOnset) maxOnset = envelope[i];
  }
  let grooveSec = rawIntroSec;
  if (maxOnset > 0.005) {
    const kickGate = maxOnset * 0.28;
    const grooveLimit = Math.min(n - 1, Math.floor(24 / hopSec));
    for (let i = introFrame; i < grooveLimit; i++) {
      if (envelope[i] >= kickGate) {
        grooveSec = i * hopSec;
        break;
      }
    }
  }
  // Start up to 1 bar (4 beats) before the first strong kick if there's a long quiet intro,
  // otherwise snap to the nearest beat after silence.
  const leadInSec = Math.max(rawIntroSec, grooveSec - beatPeriodSec * 2);
  const introEntrySec = snapToBeat(leadInSec, downbeatOffsetSec, beatPeriodSec);

  // Find where trailing silence starts ONLY if we decoded the full track end
  const decodedFullTrack = decodedDurationSec >= durationSec - 2.5;
  let effectiveEndSec = durationSec;
  if (decodedFullTrack) {
    let tailEndFrame = n - 1;
    const tailThreshold = Math.max(0.008, bodyRms * 0.15);
    for (let i = n - 1; i >= Math.max(0, n - Math.floor(25 / hopSec)); i--) {
      if (frameRms[i] >= tailThreshold) {
        tailEndFrame = i;
        break;
      }
    }
    effectiveEndSec = Math.min(durationSec, tailEndFrame * hopSec);
  }
  // Ideal outro mix-out window: ~8 to 11 seconds (16 beats) before effective end
  const targetOverlapSec = Math.min(11, Math.max(7, beatPeriodSec * 16));
  const rawOutroSec = Math.max(effectiveEndSec * 0.75, effectiveEndSec - targetOverlapSec);
  const outroStartSec = snapToBeat(rawOutroSec, beatOffsetSec, beatPeriodSec);

  // Head vocal presence: compare vocal-band RMS in [introEntry, introEntry+12s] vs body RMS
  const headStartF = Math.min(n - 1, Math.floor(introEntrySec / hopSec));
  const headEndF = Math.min(n, headStartF + Math.floor(12 / hopSec));
  let headVocalSum = 0;
  let headCount = 0;
  for (let i = headStartF; i < headEndF; i++) {
    headVocalSum += frameVocalRms[i];
    headCount++;
  }
  const headVocalAvg = headCount > 0 ? headVocalSum / headCount : 0;
  const clampedRms = Math.max(0.03, Math.min(0.8, bodyRms));
  const headVocalRatio = Math.min(1.5, headVocalAvg / clampedRms);

  return {
    introEntrySec,
    outroStartSec,
    rmsLoudness: clampedRms,
    headVocalRatio,
  };
}

/**
 * Choose the best DJ transition style and exact timing for Track A -> Track B.
 */
export function chooseTransitionPlan(
  a: TrackBeatAnalysis | null,
  b: TrackBeatAnalysis | null,
  durA: number
): TransitionPlan {
  const gainCompB = a && b ? Math.min(1.35, Math.max(0.72, a.rmsLoudness / b.rmsLoudness)) : 1;

  if (!a || !b) {
    const overlapSec = 8;
    return {
      style: "echo-out",
      overlapSec,
      triggerSec: Math.max(6, durA - overlapSec - 0.8),
      beatMatched: false,
      tempoRatio: 1,
      gainCompB,
      label: "Echo-Out",
    };
  }

  const match = getTempoMatchRatio(a.bpm, b.bpm);
  const bothConfident = a.confidence >= 0.2 && b.confidence >= 0.2;

  let style: TransitionStyle;
  let overlapBeats: number;

  if (match.canBeatMatch && bothConfident) {
    if (b.headVocalRatio >= 0.55) {
      // Track B starts with vocals/melody: smooth 8-beat resonant filter crossfade
      style = "filter-drop";
      overlapBeats = 8;
    } else {
      // Clean beat intro: full 16-beat (4-bar) 3-band EQ DJ blend
      style = "3band-blend";
      overlapBeats = 16;
    }
  } else if (match.diffPct <= 0.18 && bothConfident) {
    style = "filter-drop";
    overlapBeats = 10;
  } else {
    // Different tempos: smooth 10-beat echo-out crossfade so tracks overlap naturally instead of braking
    style = "echo-out";
    overlapBeats = 10;
  }

  const rawOverlap = a.beatPeriodSec * overlapBeats;
  const overlapSec =
    style === "echo-out"
      ? Math.min(10.5, Math.max(6.5, rawOverlap))
      : Math.min(13, Math.max(7, rawOverlap));

  // Anchor mix-out on Track A's detected outroStartSec (before fade-out/silence) rather than raw file end
  const hasDetectedOutro = a.outroStartSec > 10 && a.outroStartSec < durA - 2;
  const rawAnchor = hasDetectedOutro
    ? a.outroStartSec
    : Math.max(durA * 0.72, durA - overlapSec - 1.5);
  const clampedTrigger = Math.min(durA - Math.max(4.5, overlapSec * 0.7), Math.max(durA - 26, rawAnchor));
  // Snap trigger to Track A's 4/4 downbeat when possible, else beat grid
  const triggerSec = Math.min(
    durA - 4.0,
    nextBeatAfter(clampedTrigger - 0.5, a.downbeatOffsetSec, a.beatPeriodSec)
  );

  const styleName =
    style === "3band-blend"
      ? "3-Band Blend"
      : style === "filter-drop"
      ? "Filter Blend"
      : "Echo Blend";

  return {
    style,
    overlapSec,
    triggerSec,
    beatMatched: match.canBeatMatch,
    tempoRatio: match.canBeatMatch ? match.ratio : 1,
    gainCompB,
    label: `${styleName} (${Math.round(a.bpm)} to ${Math.round(b.bpm)} BPM)`,
  };
}

export async function analyzeTrackBeats(
  videoId: string,
  streamUrl: string,
  knownDurationSec?: number,
  signal?: AbortSignal
): Promise<TrackBeatAnalysis | null> {
  const cached = analysisCache.get(videoId);
  if (cached) return cached;

  const existing = inflightAnalysis.get(videoId);
  if (existing) return existing;

  const task = (async (): Promise<TrackBeatAnalysis | null> => {
    // Check persistent SQLite DB cache before downloading & decoding audio
    const stored = await getStoredBeatAnalysis(videoId, signal);
    if (stored && stored.bpm > 0 && stored.beatPeriodSec > 0) {
      setCachedBeatAnalysis(videoId, stored);
      return stored;
    }

    const buffer = await fetchAndDecodeAudio(videoId, streamUrl, signal);
    if (!buffer || signal?.aborted) return null;

    const durationSec = knownDurationSec && knownDurationSec > 0 ? knownDurationSec : buffer.duration;
    await yieldToMain();
    if (signal?.aborted) return null;

    const { envelope, hopSec, frameRms, frameVocalRms } = computeOnsetEnvelope(buffer);
    await yieldToMain();
    if (signal?.aborted) return null;

    const { bpm, beatPeriodSec, beatOffsetSec, downbeatOffsetSec, confidence } = estimateBpmAndPhase(
      envelope,
      hopSec
    );
    const { introEntrySec, outroStartSec, rmsLoudness, headVocalRatio } = analyzeTrackStructure(
      frameRms,
      frameVocalRms,
      envelope,
      hopSec,
      durationSec,
      buffer.duration,
      beatOffsetSec,
      downbeatOffsetSec,
      beatPeriodSec
    );

    const result: TrackBeatAnalysis = {
      videoId,
      bpm,
      confidence,
      beatPeriodSec,
      beatOffsetSec,
      downbeatOffsetSec,
      introEntrySec,
      outroStartSec,
      rmsLoudness,
      headVocalRatio,
      durationSec,
    };
    setCachedBeatAnalysis(videoId, result);
    void saveStoredBeatAnalysis(result);
    return result;
  })().finally(() => {
    inflightAnalysis.delete(videoId);
  });

  inflightAnalysis.set(videoId, task);
  return task;
}
