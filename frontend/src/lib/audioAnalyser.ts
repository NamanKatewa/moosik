/**
 * Tuning knobs for Web Audio beat detection and band smoothing.
 * Adjust these to control how selectively beats trigger without shrinking the bounce size.
 */
export const AUDIO_REACTIVE_CONFIG = {
  /** FFT size (power of 2). 1024 gives ~43-47 Hz per bin at 44.1/48 kHz. */
  fftSize: 1024,
  /** Analyser internal smoothing (0 = raw/fast, 1 = sluggish). */
  analyserSmoothing: 0.12,
  /** Noise floor in dB for the frequency analyser. */
  minDecibels: -84,
  /** Loud ceiling in dB. Near 0 keeps loud tracks from clipping to 255. */
  maxDecibels: -2,

  /** Minimum frame-to-frame jump in bass needed before counting a hit (0..1). */
  fluxThreshold: 0.022,
  /** Bass must exceed its recent average by this ratio (1.14 = +14% louder than average). */
  kickRatioThreshold: 1.14,
  /** Deadzone gate (0..1) on onset strength. Weak ripples stay 0; hits above this fire at full strength. */
  onsetGate: 0.22,
  /** Curve exponent above the gate (<1 boosts medium kicks, >1 keeps only the hardest slams near 1.0). */
  onsetCurve: 0.85,
  /** Minimum ms between separate beat triggers (150 ms filters >400 BPM double-triggers). */
  beatCooldownMs: 150,
  /** Per-frame beat decay multiplier (lower = snappier return to rest, higher = slower float). */
  beatDecay: 0.78,
} as const;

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

export interface DeckAudioControls {
  ctx: AudioContext;
  gainNode: GainNode;
  highpass: BiquadFilterNode;
  lowpass: BiquadFilterNode;
  lowShelf: BiquadFilterNode;
  midPeak: BiquadFilterNode;
  highShelf: BiquadFilterNode;
  echoSend: GainNode;
  echoDelay: DelayNode;
  echoFeedback: GainNode;
}

interface AnalyserEntry {
  ctx: AudioContext;
  analyser: AnalyserNode;
  gainNode: GainNode;
  highpass: BiquadFilterNode;
  lowpass: BiquadFilterNode;
  lowShelf: BiquadFilterNode;
  midPeak: BiquadFilterNode;
  highShelf: BiquadFilterNode;
  echoSend: GainNode;
  echoDelay: DelayNode;
  echoFeedback: GainNode;
  freqData: Uint8Array<ArrayBuffer>;
  avgBass: number;
  prevRawBass: number;
  bassPeak: number;
  highPeak: number;
  runningPeak: number;
  smoothBass: number;
  smoothMid: number;
  smoothHigh: number;
  smoothBeat: number;
  lastBeatAtMs: number;
  lastResumeAttemptMs: number;
  gestureHooked: boolean;
  vinylHooked: boolean;
  vinylWanted: boolean;
}

const analyserMap = new WeakMap<HTMLAudioElement, AnalyserEntry>();
const failedElements = new WeakSet<HTMLAudioElement>();
let lastAudioRef: HTMLAudioElement | null = null;
let lastEntryRef: AnalyserEntry | null = null;
let sharedAudioCtx: AudioContext | null = null;
let sharedAnalyser: AnalyserNode | null = null;
let sharedVinylGain: GainNode | null = null;

function ensureVinylNoiseNode(ctx: AudioContext): GainNode {
  if (sharedVinylGain && sharedVinylGain.context === ctx) {
    return sharedVinylGain;
  }
  const seconds = 4;
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let lastOut = 0;
  for (let i = 0; i < length; i++) {
    // Soft warm surface hush (filtered pink-ish noise) + sparse soft vinyl dust clicks
    const white = Math.random() * 2 - 1;
    lastOut = (lastOut + 0.04 * white) / 1.04;
    let sample = lastOut * 0.22;
    if (Math.random() < 0.00055) {
      sample += (Math.random() * 2 - 1) * 0.42;
    }
    data[i] = sample;
  }
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.loop = true;

  const bandpass = ctx.createBiquadFilter();
  bandpass.type = "bandpass";
  bandpass.frequency.value = 1850;
  bandpass.Q.value = 0.7;

  const gain = ctx.createGain();
  gain.gain.value = 0;

  src.connect(bandpass);
  bandpass.connect(gain);
  gain.connect(ctx.destination);
  src.start();

  sharedVinylGain = gain;
  return gain;
}

export function createAudioBandsScratch(): AudioBands {
  return { bass: 0, mid: 0, high: 0, energy: 0, beat: 0, live: false };
}

function getCachedEntry(audio: HTMLAudioElement | null): AnalyserEntry | undefined {
  if (!audio) return undefined;
  if (audio === lastAudioRef && lastEntryRef) {
    return lastEntryRef;
  }
  const entry = analyserMap.get(audio);
  if (entry) {
    lastAudioRef = audio;
    lastEntryRef = entry;
  }
  return entry;
}

function registerGestureUnlock(entry: AnalyserEntry): void {
  if (entry.gestureHooked || typeof window === "undefined") return;
  entry.gestureHooked = true;

  const unlock = () => {
    if (entry.ctx.state === "suspended") {
      entry.ctx.resume().catch(() => {});
    }
    if (entry.ctx.state === "running") {
      window.removeEventListener("pointerdown", unlock, true);
      window.removeEventListener("keydown", unlock, true);
      entry.gestureHooked = false;
    }
  };

  window.addEventListener("pointerdown", unlock, { capture: true, passive: true });
  window.addEventListener("keydown", unlock, { capture: true, passive: true });
}

export function ensureAudioAnalyser(audio: HTMLAudioElement | null): AnalyserEntry | null {
  if (typeof window === "undefined" || !audio || failedElements.has(audio)) {
    return null;
  }

  let entry = getCachedEntry(audio);
  if (!entry) {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    try {
      if (!sharedAudioCtx || sharedAudioCtx.state === "closed") {
        sharedAudioCtx = new AudioCtx();
        sharedAnalyser = null;
        sharedVinylGain = null;
      }
      const ctx = sharedAudioCtx;
      if (!sharedAnalyser) {
        sharedAnalyser = ctx.createAnalyser();
        sharedAnalyser.fftSize = AUDIO_REACTIVE_CONFIG.fftSize;
        sharedAnalyser.smoothingTimeConstant = AUDIO_REACTIVE_CONFIG.analyserSmoothing;
        sharedAnalyser.minDecibels = AUDIO_REACTIVE_CONFIG.minDecibels;
        sharedAnalyser.maxDecibels = AUDIO_REACTIVE_CONFIG.maxDecibels;
        sharedAnalyser.connect(ctx.destination);
      }

      const source = ctx.createMediaElementSource(audio);

      const highpass = ctx.createBiquadFilter();
      highpass.type = "highpass";
      highpass.frequency.value = 20;
      highpass.Q.value = 0.7;

      const lowShelf = ctx.createBiquadFilter();
      lowShelf.type = "lowshelf";
      lowShelf.frequency.value = 220;
      lowShelf.gain.value = 0;

      const midPeak = ctx.createBiquadFilter();
      midPeak.type = "peaking";
      midPeak.frequency.value = 1200;
      midPeak.Q.value = 0.8;
      midPeak.gain.value = 0;

      const highShelf = ctx.createBiquadFilter();
      highShelf.type = "highshelf";
      highShelf.frequency.value = 4200;
      highShelf.gain.value = 0;

      const lowpass = ctx.createBiquadFilter();
      lowpass.type = "lowpass";
      lowpass.frequency.value = 20000;
      lowpass.Q.value = 0.7;

      const gainNode = ctx.createGain();
      gainNode.gain.value = 1;

      // BPM-synced Echo-Out send bus
      const echoSend = ctx.createGain();
      echoSend.gain.value = 0;
      const echoDelay = ctx.createDelay(2.0);
      echoDelay.delayTime.value = 0.375;
      const echoDamp = ctx.createBiquadFilter();
      echoDamp.type = "lowpass";
      echoDamp.frequency.value = 2800;
      const echoFeedback = ctx.createGain();
      echoFeedback.gain.value = 0;

      source.connect(highpass);
      highpass.connect(lowShelf);
      lowShelf.connect(midPeak);
      midPeak.connect(highShelf);
      highShelf.connect(lowpass);
      lowpass.connect(gainNode);
      gainNode.connect(sharedAnalyser);

      // Parallel echo tail path
      lowpass.connect(echoSend);
      echoSend.connect(echoDelay);
      echoDelay.connect(echoDamp);
      echoDamp.connect(sharedAnalyser);
      echoDamp.connect(echoFeedback);
      echoFeedback.connect(echoDelay);

      const analyser = sharedAnalyser;
      const buffer = new ArrayBuffer(analyser.frequencyBinCount);
      entry = {
        ctx,
        analyser,
        gainNode,
        highpass,
        lowpass,
        lowShelf,
        midPeak,
        highShelf,
        echoSend,
        echoDelay,
        echoFeedback,
        freqData: new Uint8Array(buffer),
        avgBass: 0.16,
        prevRawBass: 0,
        bassPeak: 0.28,
        highPeak: 0.14,
        runningPeak: 0.28,
        smoothBass: 0,
        smoothMid: 0,
        smoothHigh: 0,
        smoothBeat: 0,
        lastBeatAtMs: -Infinity,
        lastResumeAttemptMs: 0,
        gestureHooked: false,
        vinylHooked: false,
        vinylWanted: false,
      };
      analyserMap.set(audio, entry);
      lastAudioRef = audio;
      lastEntryRef = entry;
    } catch {
      failedElements.add(audio);
      return null;
    }
  }

  if (entry.ctx.state === "suspended") {
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    if (now - entry.lastResumeAttemptMs >= 400) {
      entry.lastResumeAttemptMs = now;
      entry.ctx.resume().catch(() => {});
    }
    registerGestureUnlock(entry);
  }

  return entry;
}

export function getDeckAudioControls(
  audio: HTMLAudioElement | null
): DeckAudioControls | null {
  const entry = ensureAudioAnalyser(audio);
  if (!entry) return null;
  return {
    ctx: entry.ctx,
    gainNode: entry.gainNode,
    highpass: entry.highpass,
    lowpass: entry.lowpass,
    lowShelf: entry.lowShelf,
    midPeak: entry.midPeak,
    highShelf: entry.highShelf,
    echoSend: entry.echoSend,
    echoDelay: entry.echoDelay,
    echoFeedback: entry.echoFeedback,
  };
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

function writeBands(
  out: AudioBands | undefined,
  bass: number,
  mid: number,
  high: number,
  energy: number,
  beat: number,
  live: boolean
): AudioBands {
  if (out) {
    out.bass = bass;
    out.mid = mid;
    out.high = high;
    out.energy = energy;
    out.beat = beat;
    out.live = live;
    return out;
  }
  return { bass, mid, high, energy, beat, live };
}

export function sampleAudioBands(
  audio: HTMLAudioElement | null,
  isPlaying: boolean,
  timeMs: number,
  out?: AudioBands
): AudioBands {
  if (!isPlaying) {
    const entry = getCachedEntry(audio);
    if (entry) {
      entry.smoothBass *= 0.84;
      entry.smoothMid *= 0.86;
      entry.smoothHigh *= 0.86;
      entry.smoothBeat *= AUDIO_REACTIVE_CONFIG.beatDecay;
      return writeBands(
        out,
        entry.smoothBass,
        entry.smoothMid,
        entry.smoothHigh,
        (entry.smoothBass + entry.smoothMid) * 0.5,
        entry.smoothBeat,
        true
      );
    }
    return writeBands(out, 0, 0, 0, 0, 0, false);
  }

  const cached = getCachedEntry(audio);
  const entry = cached && cached.ctx.state === "running" ? cached : ensureAudioAnalyser(audio);
  if (entry && entry.ctx.state === "running") {
    entry.analyser.getByteFrequencyData(entry.freqData);

    // At 44.1/48kHz with fftSize=1024 (512 bins), each bin is ~43-47 Hz.
    // Skip DC bin 0; bins 1..3 (~45-140 Hz) carry kick punch without snare/chord bleed.
    const d1 = entry.freqData[1] || 0;
    const d2 = entry.freqData[2] || 0;
    const d3 = entry.freqData[3] || 0;
    const kickPeak = Math.max(d1, d2, d3 * 0.88) / 255;
    const kickAvg = (d1 + d2 + d3 * 0.85) / (2.85 * 255);
    const rawBass = kickPeak * 0.68 + kickAvg * 0.32;
    const rawMid = bandAverage(entry.freqData, 5, 24);
    const rawHigh =
      bandAverage(entry.freqData, 24, 96) * 0.65 +
      bandAverage(entry.freqData, 96, 220) * 0.35;
    const rawTotal = rawBass * 0.52 + rawMid * 0.28 + rawHigh * 0.2;

    if (rawTotal > 0.005) {
      entry.bassPeak = Math.max(rawBass, entry.bassPeak * 0.996, 0.24);
      entry.highPeak = Math.max(rawHigh, entry.highPeak * 0.996, 0.1);
      entry.runningPeak = Math.max(rawTotal, entry.runningPeak * 0.995, 0.2);

      const normBass = Math.min(1, Math.pow(rawBass / entry.bassPeak, 1.15));
      const scale = 1 / entry.runningPeak;
      const normMid = Math.min(1, rawMid * scale * 1.18);
      const normHigh = Math.min(1, Math.pow(rawHigh / entry.highPeak, 1.05));

      // Gated transient onset: require both a sharp frame-to-frame jump and a clear spike above recent avg
      const flux = Math.max(0, rawBass - entry.prevRawBass);
      const avgFloor = Math.max(0.08, entry.avgBass);
      const lift = Math.max(0, rawBass - entry.avgBass);
      const ratio = rawBass / avgFloor;
      entry.prevRawBass = rawBass;
      entry.avgBass = entry.avgBass * 0.9 + rawBass * 0.1;

      let onset = 0;
      if (
        flux >= AUDIO_REACTIVE_CONFIG.fluxThreshold &&
        ratio >= AUDIO_REACTIVE_CONFIG.kickRatioThreshold
      ) {
        const rawScore = Math.min(
          1,
          (flux * 3.6 + lift * 1.4) / Math.max(0.22, entry.bassPeak)
        );
        if (rawScore > AUDIO_REACTIVE_CONFIG.onsetGate) {
          onset = Math.min(1, Math.pow(rawScore * 1.18, AUDIO_REACTIVE_CONFIG.onsetCurve));
        }
      }

      // Cooldown prevents rolling basslines from re-triggering every frame while letting a single kick reach peak
      let triggeredOnset = 0;
      if (onset > 0) {
        const sinceLastBeat = timeMs - entry.lastBeatAtMs;
        if (sinceLastBeat >= AUDIO_REACTIVE_CONFIG.beatCooldownMs) {
          entry.lastBeatAtMs = timeMs;
          triggeredOnset = onset;
        } else if (sinceLastBeat <= 48 && onset > entry.smoothBeat) {
          triggeredOnset = onset;
        }
      }

      // Fast kick attack + crisp decay between beats; smooth bloom on highs
      entry.smoothBass =
        normBass > entry.smoothBass
          ? entry.smoothBass * 0.18 + normBass * 0.82
          : entry.smoothBass * 0.72 + normBass * 0.28;
      entry.smoothMid =
        normMid > entry.smoothMid
          ? entry.smoothMid * 0.38 + normMid * 0.62
          : entry.smoothMid * 0.82 + normMid * 0.18;
      entry.smoothHigh =
        normHigh > entry.smoothHigh
          ? entry.smoothHigh * 0.36 + normHigh * 0.64
          : entry.smoothHigh * 0.84 + normHigh * 0.16;
      entry.smoothBeat = Math.max(
        triggeredOnset,
        entry.smoothBeat * AUDIO_REACTIVE_CONFIG.beatDecay
      );

      return writeBands(
        out,
        entry.smoothBass,
        entry.smoothMid,
        entry.smoothHigh,
        Math.min(1, entry.smoothBass * 0.52 + entry.smoothMid * 0.28 + entry.smoothHigh * 0.2),
        entry.smoothBeat,
        true
      );
    }
  }

  // Fallback rhythmic pulse when audio is in YouTube IFrame embed fallback or silent intro
  const t = timeMs * 0.001;
  const pulse = Math.pow(Math.max(0, Math.sin(t * Math.PI * 1.9)), 8);
  const waveA = 0.22 + 0.35 * pulse;
  const waveB = 0.24 + 0.16 * Math.sin(t * 3.1 + 0.8);
  const waveHigh = 0.28 + 0.32 * (0.5 + 0.5 * Math.cos(t * 2.1));
  return writeBands(
    out,
    waveA,
    waveB,
    waveHigh,
    (waveA + waveB + waveHigh) / 3,
    pulse * 0.65,
    false
  );
}

export function sampleSpectrumBars(
  audio: HTMLAudioElement | null,
  isPlaying: boolean,
  timeMs: number,
  outBars: Float32Array
): boolean {
  const count = outBars.length;
  if (count === 0) return false;

  if (!isPlaying) {
    for (let i = 0; i < count; i++) {
      outBars[i] *= 0.82;
    }
    return false;
  }

  const cached = getCachedEntry(audio);
  const entry = cached && cached.ctx.state === "running" ? cached : ensureAudioAnalyser(audio);
  if (entry && entry.ctx.state === "running") {
    entry.analyser.getByteFrequencyData(entry.freqData);
    const maxBin = Math.min(160, entry.freqData.length - 1);
    const peakScale = 1 / Math.max(0.22, entry.runningPeak);

    for (let i = 0; i < count; i++) {
      const t0 = i / count;
      const t1 = (i + 1) / count;
      const b0 = 1 + Math.floor(Math.pow(t0, 1.55) * (maxBin - 1));
      const b1 = Math.max(b0 + 1, 1 + Math.floor(Math.pow(t1, 1.55) * (maxBin - 1)));
      let sum = 0;
      for (let b = b0; b < b1 && b <= maxBin; b++) {
        sum += entry.freqData[b] || 0;
      }
      const avg = sum / Math.max(1, b1 - b0) / 255;
      const tilt = 1 + t0 * 0.85;
      const target = Math.min(1, Math.pow(avg * peakScale * 1.2 * tilt, 0.85));
      const prev = outBars[i] || 0;
      outBars[i] = target > prev ? prev * 0.25 + target * 0.75 : prev * 0.72 + target * 0.28;
    }
    return true;
  }

  const t = timeMs * 0.0022;
  for (let i = 0; i < count; i++) {
    const pos = i / Math.max(1, count - 1);
    const target = 0.18 + 0.22 * (0.5 + 0.5 * Math.sin(t + pos * 7.5)) * (0.5 + 0.5 * Math.cos(t * 0.7 - pos * 4.2));
    const prev = outBars[i] || 0;
    outBars[i] = prev * 0.75 + target * 0.25;
  }
  return false;
}

export type DspPreset = "clean" | "slowed" | "wall" | "vinyl";

let timeDomainScratch: Uint8Array<ArrayBuffer> | null = null;

export function sampleWaveform(
  audio: HTMLAudioElement | null,
  isPlaying: boolean,
  timeMs: number,
  outWave: Float32Array
): boolean {
  const count = outWave.length;
  if (count === 0) return false;

  if (!isPlaying) {
    for (let i = 0; i < count; i++) {
      outWave[i] *= 0.85;
    }
    return false;
  }

  const cached = getCachedEntry(audio);
  const entry = cached && cached.ctx.state === "running" ? cached : ensureAudioAnalyser(audio);
  if (entry && entry.ctx.state === "running") {
    const fftLen = entry.analyser.fftSize;
    if (!timeDomainScratch || timeDomainScratch.length !== fftLen) {
      timeDomainScratch = new Uint8Array(new ArrayBuffer(fftLen));
    }
    entry.analyser.getByteTimeDomainData(timeDomainScratch);
    const step = fftLen / count;
    for (let i = 0; i < count; i++) {
      const sample = (timeDomainScratch[Math.min(fftLen - 1, Math.floor(i * step))] - 128) / 128;
      outWave[i] = outWave[i] * 0.3 + sample * 0.7;
    }
    return true;
  }

  const t = timeMs * 0.004;
  for (let i = 0; i < count; i++) {
    const p = (i / count) * Math.PI * 4;
    outWave[i] = Math.sin(p + t) * 0.28 + Math.sin(p * 2.3 - t * 1.4) * 0.12;
  }
  return false;
}

export function applyDspPreset(audio: HTMLAudioElement | null, preset: DspPreset): void {
  if (!audio) return;
  const ctrl = ensureAudioAnalyser(audio);

  if (preset === "slowed") {
    audio.preservesPitch = false;
    audio.playbackRate = 0.88;
  } else {
    audio.preservesPitch = true;
    audio.playbackRate = 1.0;
  }

  if (!ctrl) return;
  const now = ctrl.ctx.currentTime;
  const tc = 0.08;

  ctrl.vinylWanted = preset === "vinyl";
  if (!ctrl.vinylHooked) {
    ctrl.vinylHooked = true;
    const syncVinylGain = () => {
      if (!sharedVinylGain) return;
      const t = ctrl.ctx.currentTime;
      const target = ctrl.vinylWanted && !audio.paused && !audio.ended ? 0.032 : 0;
      sharedVinylGain.gain.setTargetAtTime(target, t, 0.08);
    };
    audio.addEventListener("play", syncVinylGain);
    audio.addEventListener("pause", syncVinylGain);
    audio.addEventListener("ended", syncVinylGain);
  }
  if (preset === "vinyl" || sharedVinylGain) {
    const vGain = sharedVinylGain ?? ensureVinylNoiseNode(ctrl.ctx);
    const target = preset === "vinyl" && !audio.paused && !audio.ended ? 0.032 : 0;
    vGain.gain.setTargetAtTime(target, now, tc);
  }

  if (preset === "clean") {
    ctrl.highpass.frequency.setTargetAtTime(20, now, tc);
    ctrl.lowpass.frequency.setTargetAtTime(20000, now, tc);
    ctrl.lowpass.Q.setTargetAtTime(0.7, now, tc);
    ctrl.lowShelf.gain.setTargetAtTime(0, now, tc);
    ctrl.midPeak.gain.setTargetAtTime(0, now, tc);
    ctrl.highShelf.gain.setTargetAtTime(0, now, tc);
    ctrl.echoSend.gain.setTargetAtTime(0, now, tc);
    ctrl.echoFeedback.gain.setTargetAtTime(0, now, tc);
  } else if (preset === "slowed") {
    ctrl.highpass.frequency.setTargetAtTime(30, now, tc);
    ctrl.lowpass.frequency.setTargetAtTime(11500, now, tc);
    ctrl.lowpass.Q.setTargetAtTime(0.7, now, tc);
    ctrl.lowShelf.gain.setTargetAtTime(2.5, now, tc);
    ctrl.midPeak.gain.setTargetAtTime(-1.5, now, tc);
    ctrl.highShelf.gain.setTargetAtTime(-3.5, now, tc);
    ctrl.echoDelay.delayTime.setTargetAtTime(0.32, now, tc);
    ctrl.echoSend.gain.setTargetAtTime(0.26, now, tc);
    ctrl.echoFeedback.gain.setTargetAtTime(0.42, now, tc);
  } else if (preset === "wall") {
    ctrl.highpass.frequency.setTargetAtTime(60, now, tc);
    ctrl.lowpass.frequency.setTargetAtTime(520, now, tc);
    ctrl.lowpass.Q.setTargetAtTime(1.05, now, tc);
    ctrl.lowShelf.gain.setTargetAtTime(3.8, now, tc);
    ctrl.midPeak.gain.setTargetAtTime(-3.0, now, tc);
    ctrl.highShelf.gain.setTargetAtTime(-8.0, now, tc);
    ctrl.echoDelay.delayTime.setTargetAtTime(0.24, now, tc);
    ctrl.echoSend.gain.setTargetAtTime(0.18, now, tc);
    ctrl.echoFeedback.gain.setTargetAtTime(0.28, now, tc);
  } else if (preset === "vinyl") {
    ctrl.highpass.frequency.setTargetAtTime(55, now, tc);
    ctrl.lowpass.frequency.setTargetAtTime(7800, now, tc);
    ctrl.lowpass.Q.setTargetAtTime(0.8, now, tc);
    ctrl.lowShelf.gain.setTargetAtTime(3.2, now, tc);
    ctrl.midPeak.gain.setTargetAtTime(1.8, now, tc);
    ctrl.highShelf.gain.setTargetAtTime(-4.5, now, tc);
    ctrl.echoSend.gain.setTargetAtTime(0, now, tc);
    ctrl.echoFeedback.gain.setTargetAtTime(0, now, tc);
  }
}
