export interface TrackBeatAnalysis {
  videoId: string;
  bpm: number;
  confidence: number;
  beatPeriodSec: number;
  /** Phase offset in seconds [0, beatPeriodSec) where beats land */
  beatOffsetSec: number;
  /** First non-silent / beat-aligned entry point in seconds */
  introEntrySec: number;
  /** Suggested outro start in seconds (before trailing silence) */
  outroStartSec: number;
  /** RMS loudness of the main body (0..1) for gain matching */
  rmsLoudness: number;
  durationSec: number;
}

const MAX_CACHE_ENTRIES = 120;
const analysisCache = new Map<string, TrackBeatAnalysis>();
const inflightAnalysis = new Map<string, Promise<TrackBeatAnalysis | null>>();

function setCachedBeatAnalysis(videoId: string, value: TrackBeatAnalysis): void {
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

async function fetchAndDecodeAudio(streamUrl: string, signal?: AbortSignal): Promise<AudioBuffer | null> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;

  // Fetch 1.5 MB (~75-90s of 128kbps Opus/AAC) for fast BPM + beat-grid + intro analysis.
  // If partial decoding fails (e.g. MP4 moov atom at end), fall back to full fetch.
  const tryFetch = async (useRange: boolean): Promise<ArrayBuffer | null> => {
    const res = await fetch(streamUrl, {
      signal,
      headers: useRange ? { Range: "bytes=0-1572863" } : undefined,
    });
    if (!res.ok) return null;
    return res.arrayBuffer();
  };

  const ctx = new AudioCtx();
  try {
    let raw = await tryFetch(true);
    if (!raw) return null;
    try {
      return await ctx.decodeAudioData(raw.slice(0));
    } catch {
      if (signal?.aborted) return null;
      raw = await tryFetch(false);
      if (!raw) return null;
      return await ctx.decodeAudioData(raw);
    }
  } catch {
    return null;
  } finally {
    ctx.close().catch(() => {});
  }
}

/**
 * Compute a low-pass kick/bass onset strength envelope at 100 Hz (10ms hop).
 */
function computeOnsetEnvelope(buffer: AudioBuffer): {
  envelope: Float32Array;
  hopSec: number;
  frameRms: Float32Array;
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

  // Simple 1-pole lowpass around ~180 Hz to isolate kick/bass transients.
  // Stride by 2 samples (~22 kHz effective) to halve CPU cost with zero effect on <180 Hz bass.
  const stride = sr >= 32000 ? 2 : 1;
  const rc = 1 / (2 * Math.PI * 180);
  const dt = stride / sr;
  const alpha = dt / (rc + dt);
  let lp = 0;
  let prevBassEnergy = 0;
  const samplesPerHop = Math.max(1, Math.floor(hopSamples / stride));

  for (let f = 0; f < numFrames; f++) {
    const start = f * hopSamples;
    let bassSum = 0;
    let fullSum = 0;
    for (let i = 0; i < hopSamples; i += stride) {
      const idx = start + i;
      const sample = ch1 ? 0.5 * (ch0[idx] + ch1[idx]) : ch0[idx];
      lp = lp + alpha * (sample - lp);
      bassSum += lp * lp;
      fullSum += sample * sample;
    }
    const bassEnergy = Math.sqrt(bassSum / samplesPerHop);
    const rms = Math.sqrt(fullSum / samplesPerHop);
    frameRms[f] = rms;

    // Half-wave rectified flux of bass energy
    const flux = Math.max(0, bassEnergy - prevBassEnergy);
    envelope[f] = flux;
    prevBassEnergy = bassEnergy * 0.85 + prevBassEnergy * 0.15;
  }

  return { envelope, hopSec, frameRms };
}

function estimateBpmAndPhase(
  envelope: Float32Array,
  hopSec: number
): { bpm: number; beatPeriodSec: number; beatOffsetSec: number; confidence: number } {
  const n = envelope.length;
  if (n < 400) {
    return { bpm: 120, beatPeriodSec: 0.5, beatOffsetSec: 0, confidence: 0 };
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
  return { bpm, beatPeriodSec, beatOffsetSec, confidence };
}

function analyzeTrackStructure(
  frameRms: Float32Array,
  hopSec: number,
  durationSec: number,
  decodedDurationSec: number,
  beatOffsetSec: number,
  beatPeriodSec: number
): { introEntrySec: number; outroStartSec: number; rmsLoudness: number } {
  const n = frameRms.length;
  if (n === 0) {
    return { introEntrySec: 0, outroStartSec: Math.max(0, durationSec - 10), rmsLoudness: 0.15 };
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
  // Snap intro entry to nearest beat (avoiding negative)
  const introEntrySec = snapToBeat(rawIntroSec, beatOffsetSec, beatPeriodSec);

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

  return {
    introEntrySec,
    outroStartSec,
    rmsLoudness: Math.max(0.03, Math.min(0.8, bodyRms)),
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
    const buffer = await fetchAndDecodeAudio(streamUrl, signal);
    if (!buffer || signal?.aborted) return null;

    const durationSec = knownDurationSec && knownDurationSec > 0 ? knownDurationSec : buffer.duration;
    await yieldToMain();
    if (signal?.aborted) return null;

    const { envelope, hopSec, frameRms } = computeOnsetEnvelope(buffer);
    await yieldToMain();
    if (signal?.aborted) return null;

    const { bpm, beatPeriodSec, beatOffsetSec, confidence } = estimateBpmAndPhase(envelope, hopSec);
    const { introEntrySec, outroStartSec, rmsLoudness } = analyzeTrackStructure(
      frameRms,
      hopSec,
      durationSec,
      buffer.duration,
      beatOffsetSec,
      beatPeriodSec
    );

    const result: TrackBeatAnalysis = {
      videoId,
      bpm,
      confidence,
      beatPeriodSec,
      beatOffsetSec,
      introEntrySec,
      outroStartSec,
      rmsLoudness,
      durationSec,
    };
    setCachedBeatAnalysis(videoId, result);
    return result;
  })().finally(() => {
    inflightAnalysis.delete(videoId);
  });

  inflightAnalysis.set(videoId, task);
  return task;
}
