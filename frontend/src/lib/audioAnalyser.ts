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
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.52;
      analyser.minDecibels = -86;
      analyser.maxDecibels = -16;

      source.connect(analyser);
      analyser.connect(ctx.destination);

      const buffer = new ArrayBuffer(analyser.frequencyBinCount);
      entry = {
        ctx,
        analyser,
        freqData: new Uint8Array(buffer),
        avgBass: 0.14,
        runningPeak: 0.3,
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
      entry.smoothBass *= 0.84;
      entry.smoothMid *= 0.86;
      entry.smoothHigh *= 0.86;
      entry.smoothBeat *= 0.78;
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

    // At 44.1/48kHz with fftSize=512 (256 bins), each bin is ~86-94 Hz.
    // Bins 0..3: sub-bass & kick (0..260Hz); bins 3..16: low-mid & snare; bins 16..56: vocals & air
    const rawBass =
      Math.max(entry.freqData[0], entry.freqData[1], (entry.freqData[2] || 0) * 0.9) / 255;
    const rawMid = bandAverage(entry.freqData, 3, 16);
    const rawHigh = bandAverage(entry.freqData, 16, 56);
    const rawTotal = rawBass * 0.58 + rawMid * 0.28 + rawHigh * 0.14;

    if (rawTotal > 0.006) {
      // Adaptive AGC peak so quiet verses and heavy drops both punch visibly
      entry.runningPeak = Math.max(rawTotal, entry.runningPeak * 0.995, 0.22);
      const scale = 1 / entry.runningPeak;

      const normBass = Math.min(1, Math.pow(rawBass * scale, 0.92));
      const normMid = Math.min(1, rawMid * scale * 1.18);
      const normHigh = Math.min(1, rawHigh * scale * 1.38);

      entry.avgBass = entry.avgBass * 0.86 + normBass * 0.14;
      const delta = Math.max(0, (normBass - entry.avgBass * 1.03) * 3.4);
      const onset = Math.min(1, Math.pow(delta, 0.78));

      // Snappy kick attack + bouncy decay
      entry.smoothBass =
        normBass > entry.smoothBass
          ? entry.smoothBass * 0.28 + normBass * 0.72
          : entry.smoothBass * 0.8 + normBass * 0.2;
      entry.smoothMid =
        normMid > entry.smoothMid
          ? entry.smoothMid * 0.42 + normMid * 0.58
          : entry.smoothMid * 0.84 + normMid * 0.16;
      entry.smoothHigh =
        normHigh > entry.smoothHigh
          ? entry.smoothHigh * 0.48 + normHigh * 0.52
          : entry.smoothHigh * 0.84 + normHigh * 0.16;
      entry.smoothBeat = Math.max(onset, entry.smoothBeat * 0.8);

      return {
        bass: entry.smoothBass,
        mid: entry.smoothMid,
        high: entry.smoothHigh,
        energy: Math.min(1, entry.smoothBass * 0.58 + entry.smoothMid * 0.28 + entry.smoothHigh * 0.14),
        beat: entry.smoothBeat,
        live: true,
      };
    }
  }

  // Fallback rhythmic pulse when audio is in YouTube IFrame embed fallback or silent intro
  const t = timeMs * 0.001;
  const pulse = Math.pow(Math.max(0, Math.sin(t * Math.PI * 1.9)), 8);
  const waveA = 0.22 + 0.35 * pulse;
  const waveB = 0.24 + 0.16 * Math.sin(t * 3.1 + 0.8);
  return {
    bass: waveA,
    mid: waveB,
    high: 0.2 + 0.12 * Math.cos(t * 1.9),
    energy: (waveA + waveB) * 0.5,
    beat: pulse * 0.65,
    live: false,
  };
}
