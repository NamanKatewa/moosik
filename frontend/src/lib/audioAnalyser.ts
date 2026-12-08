export interface AudioBands {
  /** Normalized sub-bass / kick energy (0..1) */
  bass: number;
  /** Normalized low-mid / snare & body energy (0..1) */
  mid: number;
  /** Normalized vocal / upper harmonic energy (0..1) */
  high: number;
  /** Overall RMS loudness (0..1) */
  energy: number;
  /** Fast transient spike when bass hits harder than recent average (0..1) */
  beat: number;
  /** True once real FFT samples are flowing from Web Audio */
  live: boolean;
}

interface AnalyserEntry {
  ctx: AudioContext;
  analyser: AnalyserNode;
  freqData: Uint8Array<ArrayBuffer>;
  avgBass: number;
  runningPeak: number;
  smoothBass: number;
  smoothMid: number;
  smoothHigh: number;
  smoothBeat: number;
}

const analyserMap = new WeakMap<HTMLAudioElement, AnalyserEntry>();
const failedElements = new WeakSet<HTMLAudioElement>();

export function ensureAudioAnalyser(audio: HTMLAudioElement | null): AnalyserEntry | null {
  if (typeof window === "undefined" || !audio || failedElements.has(audio)) {
    return null;
  }

  let entry = analyserMap.get(audio);
  if (!entry) {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    try {
      const ctx = new AudioCtx();
      const source = ctx.createMediaElementSource(audio);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.68;
      analyser.minDecibels = -88;
      analyser.maxDecibels = -18;

      source.connect(analyser);
      analyser.connect(ctx.destination);

      const buffer = new ArrayBuffer(analyser.frequencyBinCount);
      entry = {
        ctx,
        analyser,
        freqData: new Uint8Array(buffer),
        avgBass: 0.15,
        runningPeak: 0.35,
        smoothBass: 0,
        smoothMid: 0,
        smoothHigh: 0,
        smoothBeat: 0,
      };
      analyserMap.set(audio, entry);
    } catch {
      failedElements.add(audio);
      return null;
    }
  }

  if (entry.ctx.state === "suspended") {
    entry.ctx.resume().catch(() => {});
  }

  return entry;
}

function bandAverage(data: Uint8Array, startBin: number, endBin: number): number {
  const from = Math.max(0, startBin);
  const to = Math.min(data.length, endBin);
  if (to <= from) return 0;
  let sum = 0;
  for (let i = from; i < to; i++) {
    sum += data[i];
  }
  return sum / ((to - from) * 255);
}

export function sampleAudioBands(
  audio: HTMLAudioElement | null,
  isPlaying: boolean,
  timeMs: number
): AudioBands {
  if (!isPlaying) {
    const entry = audio ? analyserMap.get(audio) : undefined;
    if (entry) {
      entry.smoothBass *= 0.88;
      entry.smoothMid *= 0.88;
      entry.smoothHigh *= 0.88;
      entry.smoothBeat *= 0.82;
      return {
        bass: entry.smoothBass,
        mid: entry.smoothMid,
        high: entry.smoothHigh,
        energy: (entry.smoothBass + entry.smoothMid) * 0.5,
        beat: entry.smoothBeat,
        live: true,
      };
    }
    return { bass: 0, mid: 0, high: 0, energy: 0, beat: 0, live: false };
  }

  const entry = ensureAudioAnalyser(audio);
  if (entry && entry.ctx.state === "running") {
    entry.analyser.getByteFrequencyData(entry.freqData);

    // At 44.1/48kHz with fftSize=256 (128 bins), each bin is ~172-187 Hz.
    // Bins 0..2: sub-bass & kick; bins 2..10: body/snare/low-mid; bins 10..36: vocals/hi-hats
    const rawBass = Math.max(entry.freqData[0], entry.freqData[1], (entry.freqData[2] || 0) * 0.85) / 255;
    const rawMid = bandAverage(entry.freqData, 2, 10);
    const rawHigh = bandAverage(entry.freqData, 10, 34);
    const rawTotal = rawBass * 0.55 + rawMid * 0.3 + rawHigh * 0.15;

    if (rawTotal > 0.008) {
      // Adaptive AGC peak so quiet verses and loud drops both stay reactive
      entry.runningPeak = Math.max(rawTotal, entry.runningPeak * 0.996, 0.24);
      const scale = 1 / entry.runningPeak;

      const normBass = Math.min(1, rawBass * scale);
      const normMid = Math.min(1, rawMid * scale * 1.15);
      const normHigh = Math.min(1, rawHigh * scale * 1.35);

      entry.avgBass = entry.avgBass * 0.9 + normBass * 0.1;
      const onset = Math.max(0, (normBass - entry.avgBass * 1.1) * 2.6);

      // Fast attack, smooth release
      entry.smoothBass =
        normBass > entry.smoothBass
          ? entry.smoothBass * 0.45 + normBass * 0.55
          : entry.smoothBass * 0.84 + normBass * 0.16;
      entry.smoothMid =
        normMid > entry.smoothMid
          ? entry.smoothMid * 0.5 + normMid * 0.5
          : entry.smoothMid * 0.86 + normMid * 0.14;
      entry.smoothHigh =
        normHigh > entry.smoothHigh
          ? entry.smoothHigh * 0.55 + normHigh * 0.45
          : entry.smoothHigh * 0.86 + normHigh * 0.14;
      entry.smoothBeat = Math.max(Math.min(1, onset), entry.smoothBeat * 0.85);

      return {
        bass: entry.smoothBass,
        mid: entry.smoothMid,
        high: entry.smoothHigh,
        energy: Math.min(1, entry.smoothBass * 0.55 + entry.smoothMid * 0.3 + entry.smoothHigh * 0.15),
        beat: entry.smoothBeat,
        live: true,
      };
    }
  }

  // Fallback gentle organic motion when audio is in YouTube IFrame embed fallback or silent intro
  const t = timeMs * 0.001;
  const waveA = 0.28 + 0.16 * Math.sin(t * 2.1);
  const waveB = 0.24 + 0.14 * Math.sin(t * 3.3 + 1.1);
  const pulse = Math.pow(Math.max(0, Math.sin(t * 2.4)), 6) * 0.35;
  return {
    bass: waveA,
    mid: waveB,
    high: 0.2 + 0.1 * Math.cos(t * 1.7),
    energy: (waveA + waveB) * 0.5,
    beat: pulse,
    live: false,
  };
}
