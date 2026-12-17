// Synctronome v2 — Precision Web Audio API Metronome Engine
// Features:
// - Sample-accurate lookahead scheduling via Web Worker clock
// - 12 musical rhythm & groove patterns (normalized beat offsets)
// - 4-level per-beat stress (3=Strong, 2=Medium, 1=Normal, 0=Mute) + Accent Power control
// - 8 zero-latency synthesized studio voices
// - External synchronized startAt(audioCtxTime) for cross-device Band Sync

const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';

function createValidSilentWavBlobUrl() {
  const sampleRate = 8000;
  const numSamples = 16000;
  const buffer = new ArrayBuffer(44 + numSamples);
  const view = new DataView(buffer);

  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples, true);

  new Uint8Array(buffer, 44).fill(128);

  try {
    return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
  } catch {
    return SILENT_WAV_DATA_URI;
  }
}

export const RHYTHM_PATTERNS = {
  quarter: {
    id: 'quarter',
    name: 'Quarter',
    short: '1',
    steps: [{ offset: 0, kind: 'beat' }],
  },
  eighth: {
    id: 'eighth',
    name: 'Eighth',
    short: '2',
    steps: [
      { offset: 0, kind: 'beat' },
      { offset: 0.5, kind: 'sub', weight: 0.9 },
    ],
  },
  triplet: {
    id: 'triplet',
    name: 'Triplet',
    short: '3',
    steps: [
      { offset: 0, kind: 'beat' },
      { offset: 1 / 3, kind: 'sub', weight: 0.85 },
      { offset: 2 / 3, kind: 'sub', weight: 0.85 },
    ],
  },
  sixteenth: {
    id: 'sixteenth',
    name: 'Sixteenth',
    short: '4',
    steps: [
      { offset: 0, kind: 'beat' },
      { offset: 0.25, kind: 'sub', weight: 0.72 },
      { offset: 0.5, kind: 'sub', weight: 0.95 },
      { offset: 0.75, kind: 'sub', weight: 0.72 },
    ],
  },
  quintuplet: {
    id: 'quintuplet',
    name: 'Quintuplet',
    short: '5',
    steps: [
      { offset: 0, kind: 'beat' },
      { offset: 0.2, kind: 'sub', weight: 0.78 },
      { offset: 0.4, kind: 'sub', weight: 0.78 },
      { offset: 0.6, kind: 'sub', weight: 0.78 },
      { offset: 0.8, kind: 'sub', weight: 0.78 },
    ],
  },
  sextuplet: {
    id: 'sextuplet',
    name: 'Sextuplet',
    short: '6',
    steps: [
      { offset: 0, kind: 'beat' },
      { offset: 1 / 6, kind: 'sub', weight: 0.68 },
      { offset: 2 / 6, kind: 'sub', weight: 0.75 },
      { offset: 3 / 6, kind: 'sub', weight: 0.92 },
      { offset: 4 / 6, kind: 'sub', weight: 0.68 },
      { offset: 5 / 6, kind: 'sub', weight: 0.75 },
    ],
  },
  swing: {
    id: 'swing',
    name: 'Swing',
    short: 'SWG',
    steps: [
      { offset: 0, kind: 'beat' },
      { offset: 2 / 3, kind: 'sub', weight: 0.95 },
    ],
  },
  dotted_8_16: {
    id: 'dotted_8_16',
    name: 'Dotted 8+16',
    short: 'D8',
    steps: [
      { offset: 0, kind: 'beat' },
      { offset: 0.75, kind: 'sub', weight: 0.95 },
    ],
  },
  sixteenth_dotted_8: {
    id: 'sixteenth_dotted_8',
    name: '16+Dotted 8',
    short: '16D',
    steps: [
      { offset: 0, kind: 'beat' },
      { offset: 0.25, kind: 'sub', weight: 0.95 },
    ],
  },
  gallop: {
    id: 'gallop',
    name: 'Gallop',
    short: 'GLP',
    steps: [
      { offset: 0, kind: 'beat' },
      { offset: 0.5, kind: 'sub', weight: 0.9 },
      { offset: 0.75, kind: 'sub', weight: 0.82 },
    ],
  },
  rev_gallop: {
    id: 'rev_gallop',
    name: 'Rev. Gallop',
    short: 'RGL',
    steps: [
      { offset: 0, kind: 'beat' },
      { offset: 0.25, kind: 'sub', weight: 0.82 },
      { offset: 0.5, kind: 'sub', weight: 0.9 },
    ],
  },
  offbeat: {
    id: 'offbeat',
    name: 'Offbeat',
    short: 'OFF',
    steps: [
      { offset: 0, kind: 'silentBeat' },
      { offset: 0.5, kind: 'beat', weight: 1.0 },
    ],
  },
};

export const SOUND_VOICES = [
  { id: 'woodblock', name: 'Woodblock', tag: 'Warm' },
  { id: 'crisp', name: 'Crisp', tag: 'Digital' },
  { id: 'mechanical', name: 'Mechanical', tag: 'Pendulum' },
  { id: 'rim', name: 'Rimshot', tag: 'Stick' },
  { id: 'cowbell', name: 'Cowbell', tag: 'Stage Cut' },
  { id: 'hihat', name: 'Hi-Hat', tag: 'Groove' },
  { id: 'clave', name: 'Clave', tag: 'Sharp' },
  { id: 'thump', name: 'Low Thump', tag: 'Sub Kick' },
];

export function getPatternGridSubdivisions(patternId, beatsPerBar = 4) {
  switch (patternId) {
    case 'triplet':
    case 'swing':
      return 3;
    case 'quintuplet':
      return 5;
    case 'sextuplet':
      return 6;
    case 'sixteenth':
    case 'dotted_8_16':
    case 'sixteenth_dotted_8':
    case 'gallop':
    case 'rev_gallop':
      return 4;
    default:
      // Quarter, Eighth, Offbeat: default 4 sub-steps per beat (16-step meter in 4/4)
      return beatsPerBar > 6 ? 2 : 4;
  }
}

export function buildCalibrationChirpSpec(sampleRate = 48000) {
  const sr = Math.max(8000, Number(sampleRate) || 48000);
  // Expressive two-syllable bird chirp ("chii — twee-oo!") tuned to mic/BT codec sweet spot:
  // Syllable 1: 45ms rising flick (1750 -> 2950 Hz) + 55ms breath gap
  // Syllable 2: 65ms arched bird whistle (1950 -> 3450 -> 2750 Hz)
  const dur1Sec = 0.045;
  const gapSec = 0.055;
  const dur2Sec = 0.065;
  const totalSec = dur1Sec + gapSec + dur2Sec;
  const length = Math.max(64, Math.round(sr * totalSec));

  const len1 = Math.round(sr * dur1Sec);
  const gapLen = Math.round(sr * gapSec);
  const start2 = len1 + gapLen;
  const len2 = Math.max(16, length - start2);

  const playSamples = new Float32Array(length);
  const cosRef = new Float32Array(length);
  const sinRef = new Float32Array(length);
  let energy1 = 0;
  let energy2 = 0;

  const writeTaper = (i, len, atkSec, relSec) => {
    const atkSamples = Math.max(1, Math.round(sr * atkSec));
    const relSamples = Math.max(1, Math.round(sr * relSec));
    if (i < atkSamples) {
      return 0.5 * (1 - Math.cos((Math.PI * i) / atkSamples));
    }
    if (i > len - 1 - relSamples) {
      return 0.5 * (1 - Math.cos((Math.PI * (len - 1 - i)) / relSamples));
    }
    return 1.0;
  };

  let phase1 = 0;
  for (let i = 0; i < len1; i++) {
    const u = i / len1;
    const freq = 1750 + 1200 * Math.pow(u, 1.3);
    phase1 += (2 * Math.PI * freq) / sr;
    const w = 0.58 * writeTaper(i, len1, 0.008, 0.012);
    const c = w * Math.cos(phase1);
    const s = w * Math.sin(phase1);
    cosRef[i] = c;
    sinRef[i] = s;
    playSamples[i] = s;
    energy1 += w * w;
  }

  let phase2 = 0;
  for (let i = 0; i < len2; i++) {
    const idx = start2 + i;
    const u = i / len2;
    const freq =
      u < 0.72
        ? 1950 + 1500 * Math.sin((Math.PI / 2) * (u / 0.72))
        : 3450 - 700 * Math.pow((u - 0.72) / 0.28, 1.4);
    phase2 += (2 * Math.PI * freq) / sr;
    const w = 0.78 * writeTaper(i, len2, 0.007, 0.018);
    const c = w * Math.cos(phase2);
    const s = w * Math.sin(phase2);
    cosRef[idx] = c;
    sinRef[idx] = s;
    playSamples[idx] = s;
    energy2 += w * w;
  }

  // Normalise playback to near full-scale: small earbud drivers (AirPods) are quiet.
  let peak = 0;
  for (let i = 0; i < length; i++) peak = Math.max(peak, Math.abs(playSamples[i]));
  if (peak > 0) {
    const g = 0.95 / peak;
    for (let i = 0; i < length; i++) playSamples[i] *= g;
  }

  return {
    sampleRate: sr,
    length,
    activeRanges: [
      [0, len1],
      [start2, start2 + len2],
    ],
    activeSamples: len1 + len2,
    len1,
    len2,
    cosRef,
    sinRef,
    playSamples,
    s1Energy: energy1 * 0.5,
    s2Energy: energy2 * 0.5,
    refEnergy: (energy1 + energy2) * 0.5,
  };
}

function flattenChunksInWindow(chunks, sampleRate, startMs, endMs) {
  const relevant = [];
  for (const chunk of chunks) {
    const n = chunk.samples.length;
    if (n === 0) continue;
    const chunkStartMs = chunk.endPerfMs - ((n - 1) / sampleRate) * 1000;
    if (chunk.endPerfMs < startMs || chunkStartMs > endMs) continue;
    relevant.push({ chunkStartMs, samples: chunk.samples });
  }
  if (relevant.length === 0) return null;

  const baseMs = relevant[0].chunkStartMs;
  const last = relevant[relevant.length - 1];
  const lastEndMs = last.chunkStartMs + ((last.samples.length - 1) / sampleRate) * 1000;
  const totalSamples = Math.max(1, Math.round(((lastEndMs - baseMs) / 1000) * sampleRate) + 1);
  const buffer = new Float32Array(totalSamples);
  let cursor = 0;

  for (const item of relevant) {
    const mappedStart = Math.round(((item.chunkStartMs - baseMs) / 1000) * sampleRate);
    const startIdx = Math.abs(mappedStart - cursor) <= 2 ? cursor : Math.max(0, mappedStart);
    const copyLen = Math.min(item.samples.length, buffer.length - startIdx);
    if (copyLen > 0) {
      buffer.set(item.samples.subarray(0, copyLen), startIdx);
      cursor = startIdx + copyLen;
    }
  }
  return { baseMs, buffer };
}

export function computeAmbientRms(chunks, sampleRate, startMs, endMs) {
  const flat = flattenChunksInWindow(chunks, sampleRate, startMs, endMs);
  if (!flat) return 0;
  const { baseMs, buffer } = flat;
  const i0 = Math.max(0, Math.floor(((startMs - baseMs) / 1000) * sampleRate));
  const i1 = Math.min(buffer.length, Math.ceil(((endMs - baseMs) / 1000) * sampleRate));
  if (i1 <= i0) return 0;
  const blockSamples = Math.max(64, Math.round(sampleRate * 0.04));
  const blockRms = [];
  for (let s = i0; s < i1; s += blockSamples) {
    const e = Math.min(i1, s + blockSamples);
    let sumSq = 0;
    for (let i = s; i < e; i++) {
      sumSq += buffer[i] * buffer[i];
    }
    blockRms.push(Math.sqrt(sumSq / Math.max(1, e - s)));
  }
  if (blockRms.length === 0) return 0;
  blockRms.sort((a, b) => a - b);
  return blockRms[Math.floor(blockRms.length / 2)];
}

// Peak absolute level (0..1) of high-passed mic audio inside a time window (for level meter & diagnostics)
export function computePeakLevel(chunks, sampleRate, startMs, endMs) {
  const flat = flattenChunksInWindow(chunks, sampleRate, startMs, endMs);
  if (!flat) return 0;
  const { baseMs, buffer } = flat;
  const i0 = Math.max(0, Math.floor(((startMs - baseMs) / 1000) * sampleRate));
  const i1 = Math.min(buffer.length, Math.ceil(((endMs - baseMs) / 1000) * sampleRate));
  let peak = 0;
  for (let i = i0; i < i1; i++) {
    const v = Math.abs(buffer[i]);
    if (v > peak) peak = v;
  }
  return peak;
}

// Per-syllable I/Q matched-filter bird-chirp detector (immune to inter-device crystal drift & BT wake clipping)
export function detectChirpOnsetCrossCorr(
  chunks,
  sampleRate,
  startMs,
  endMs,
  noiseRms = 0,
  { relaxed = false } = {}
) {
  const spec = buildCalibrationChirpSpec(sampleRate);
  const { length: refLen, activeRanges, activeSamples, len2, cosRef, sinRef, s1Energy, s2Energy } = spec;
  const [[s1Start, s1End], [s2Start, s2End]] = activeRanges;
  const chirpDurMs = (refLen / sampleRate) * 1000;

  const flat = flattenChunksInWindow(chunks, sampleRate, startMs, endMs + chirpDurMs + 10);
  if (!flat || flat.buffer.length < refLen + 4) return null;

  const { baseMs, buffer } = flat;
  const minLag = Math.max(0, Math.floor(((startMs - baseMs) / 1000) * sampleRate));
  const maxLag = Math.min(
    buffer.length - refLen,
    Math.ceil(((endMs - baseMs) / 1000) * sampleRate)
  );
  if (maxLag < minLag) return null;

  const sqPrefix = new Float64Array(buffer.length + 1);
  for (let i = 0; i < buffer.length; i++) {
    sqPrefix[i + 1] = sqPrefix[i] + buffer[i] * buffer[i];
  }

  const minRms = relaxed ? Math.max(0.00015, noiseRms * 1.1) : Math.max(0.0005, noiseRms * 1.25);
  const minNcc = relaxed ? 0.17 : 0.24;
  const minS2Ncc = relaxed ? 0.32 : 0.42;

  const scoreLag = (lag, step) => {
    const e1 = sqPrefix[lag + s1End] - sqPrefix[lag + s1Start];
    const e2 = sqPrefix[lag + s2End] - sqPrefix[lag + s2Start];
    const winEnergy = e1 + e2;
    const sigRms = Math.sqrt(winEnergy / activeSamples);
    const s2Rms = Math.sqrt(e2 / len2);
    if (sigRms < minRms && s2Rms < minRms * 1.3) return null;

    let re1 = 0;
    let im1 = 0;
    for (let k = s1Start; k < s1End; k += step) {
      const s = buffer[lag + k];
      re1 += s * cosRef[k];
      im1 += s * sinRef[k];
    }
    let re2 = 0;
    let im2 = 0;
    for (let k = s2Start; k < s2End; k += step) {
      const s = buffer[lag + k];
      re2 += s * cosRef[k];
      im2 += s * sinRef[k];
    }
    const mag1 = Math.hypot(re1, im1) * step;
    const mag2 = Math.hypot(re2, im2) * step;
    const magBoth = mag1 + mag2;
    const denomBoth = Math.sqrt(s1Energy * e1) + Math.sqrt(s2Energy * e2) + 1e-9;
    const nccBoth = sigRms >= minRms ? magBoth / denomBoth : 0;
    const ncc2 = s2Rms >= minRms * 1.3 ? mag2 / (Math.sqrt(s2Energy * e2) + 1e-9) : 0;

    if (nccBoth >= minNcc) {
      return { mag: magBoth, score: magBoth * nccBoth };
    }
    if (ncc2 >= minS2Ncc) {
      return { mag: mag2, score: mag2 * ncc2 * 0.85 };
    }
    return null;
  };

  // Coarse pass (stride 6, kStep 2)
  let bestCoarseLag = -1;
  let bestCoarseScore = 0;
  for (let lag = minLag; lag <= maxLag; lag += 6) {
    const res = scoreLag(lag, 2);
    if (res && res.score > bestCoarseScore) {
      bestCoarseScore = res.score;
      bestCoarseLag = lag;
    }
  }

  if (bestCoarseLag === -1) return null;

  // Fine pass (stride 1, full samples) around coarse peak
  const fineStart = Math.max(minLag, bestCoarseLag - 16);
  const fineEnd = Math.min(maxLag, bestCoarseLag + 16);
  let bestLag = -1;
  let bestScore = 0;

  for (let lag = fineStart; lag <= fineEnd; lag++) {
    const res = scoreLag(lag, 1);
    if (res && res.score > bestScore) {
      bestScore = res.score;
      bestLag = lag;
    }
  }

  if (bestLag === -1) return null;
  return baseMs + (bestLag / sampleRate) * 1000;
}

export class MetronomeEngine {
  constructor({ onBeat, onStep, onAudioStateChange, onTempoTransition } = {}) {
    this.onBeat = onBeat || (() => {});
    this.onStep = onStep || (() => {});
    this.onAudioStateChange = onAudioStateChange || (() => {});
    this.onTempoTransition = onTempoTransition || (() => {});

    this.bpm = 120;
    this.beatsPerBar = 4;
    // 3 = Strong Accent, 2 = Medium Accent, 1 = Normal, 0 = Mute
    this.accents = [3, 1, 1, 1];
    this.patternId = 'quarter';
    this.sound = 'woodblock';
    this.volume = 0.85;
    this.muted = false;
    this.easterEggEnabled = false;
    // 0.0 (flat dynamics) to 1.0 (maximum strong-accent punch)
    this.accentPower = 0.7;
    // Automatically subtract browser-reported hardware audio output latency
    this.autoHwLatencyComp = true;
    // Per-device listener offset in ms (negative = play audio earlier -> delay visuals to match ear)
    this.latencyOffsetMs = 0;

    this.isPlaying = false;
    this.audioCtx = null;
    this.masterGain = null;
    this.noiseBuffer = null;

    this.lookaheadMs = 25;
    this.scheduleAheadTime = 0.14;
    this.nextBeatTime = 0;
    this.currentBeat = 0;
    this.absoluteBeat = 0;
    this.lastScheduledBeatTime = -Infinity;

    this.worker = null;
    this.fallbackTimerId = null;
    this.rafId = null;
    this.visualQueue = [];
    this.beatTimeline = [];
    this.activeVisualBeat = null;
    this._lastStepKey = '';

    this.silentAudioEl = null;
    this.silentAudioUrl = null;
    this.keepAliveInRoom = false;
    this._calChirpBuffer = null;
    this._calChirpSampleRate = 0;
    this._preferredSinkId = '';

    // Smoothed AudioContext.currentTime <-> performance.now() offset (reduces render-quantum jitter)
    this._smoothedAudioOffsetSec = null;

    // Stage Mode transition & live verbal cues ('off' | 'on', voice: 'female' | 'male', lang: 'en' | 'zh-HK')
    this.voiceCueMode = 'off';
    this.voiceCueGender = 'male';
    this.voiceCueLang = 'en';
    this._voiceCueCache = new Map();
    this._voiceCueLoading = new Map();

    // Tempo ramp transition & live count-in overlay state (Stage Mode)
    this.pendingTransition = null;
    this.activeRamp = null;
    this.pendingCountOverlay = null;
    this.activeCountOverlay = null;
  }

  ensureAudioContext() {
    if (!this.audioCtx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.audioCtx = new AudioCtx({ latencyHint: 'interactive' });
      this.audioCtx.addEventListener('statechange', () => {
        if (this.audioCtx && this.audioCtx.state !== 'running') {
          this._smoothedAudioOffsetSec = null;
        }
        this.onAudioStateChange(this.audioCtx ? this.audioCtx.state : 'closed');
      });

      this.masterGain = this.audioCtx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.volume;

      const compressor = this.audioCtx.createDynamicsCompressor();
      compressor.threshold.value = -8;
      compressor.knee.value = 10;
      compressor.ratio.value = 4;
      compressor.attack.value = 0.002;
      compressor.release.value = 0.06;

      // Soft-clipping waveshaper limiter protects Bluetooth/speaker output when volume > 100%
      const limiter = this.audioCtx.createWaveShaper();
      const curveLen = 1024;
      const curve = new Float32Array(curveLen);
      for (let i = 0; i < curveLen; i++) {
        const x = (i * 2) / (curveLen - 1) - 1;
        curve[i] = Math.tanh(x * 1.15) / Math.tanh(1.15);
      }
      limiter.curve = curve;
      limiter.oversample = '2x';

      this.masterGain.connect(compressor);
      compressor.connect(limiter);
      limiter.connect(this.audioCtx.destination);

      this.noiseBuffer = this._createNoiseBuffer(this.audioCtx);
      if (this._preferredSinkId && typeof this.audioCtx.setSinkId === 'function') {
        this.audioCtx.setSinkId(this._preferredSinkId).catch(() => {});
      }
      this.onAudioStateChange(this.audioCtx.state);
    }
    return this.audioCtx;
  }

  getAudioState() {
    return this.audioCtx ? this.audioCtx.state : 'uninitialized';
  }

  isAudioRunning() {
    return Boolean(this.audioCtx && this.audioCtx.state === 'running');
  }

  supportsOutputRouting() {
    return typeof AudioContext !== 'undefined' && typeof AudioContext.prototype.setSinkId === 'function';
  }

  getOutputSinkId() {
    return this._preferredSinkId || '';
  }

  async setOutputSinkId(sinkId = '') {
    const target = String(sinkId || '').trim();
    this._preferredSinkId = target === 'default' ? '' : target;
    if (!this.audioCtx || typeof this.audioCtx.setSinkId !== 'function') {
      return { ok: false, unsupported: true };
    }
    try {
      await this.audioCtx.setSinkId(this._preferredSinkId);
      return { ok: true, sinkId: this._preferredSinkId };
    } catch (err) {
      if (this._preferredSinkId) {
        this._preferredSinkId = '';
        try {
          await this.audioCtx.setSinkId('');
        } catch {
          // ignore
        }
      }
      return { ok: false, error: err };
    }
  }

  setRoomKeepAlive(enabled) {
    this.keepAliveInRoom = Boolean(enabled);
    if (!this.keepAliveInRoom && !this.isPlaying) {
      this._stopSilentIOSAudio();
    }
  }

  getAudioTime() {
    const ctx = this.ensureAudioContext();
    return ctx.currentTime;
  }

  // Browser-reported hardware audio pipeline latency (baseLatency + outputLatency) in ms
  getHardwareLatencyMs() {
    if (!this.audioCtx) return 0;
    const base = Number.isFinite(this.audioCtx.baseLatency) && this.audioCtx.baseLatency > 0
      ? this.audioCtx.baseLatency
      : 0;
    const out = Number.isFinite(this.audioCtx.outputLatency) && this.audioCtx.outputLatency > 0
      ? this.audioCtx.outputLatency
      : 0;
    const totalMs = Math.round((base + out) * 1000);
    return Math.max(0, Math.min(350, totalMs));
  }

  getAppliedHardwareLatencyMs() {
    return this.autoHwLatencyComp ? this.getHardwareLatencyMs() : 0;
  }

  setAutoHardwareLatency(enabled) {
    this.autoHwLatencyComp = Boolean(enabled);
  }

  setLatencyOffsetMs(ms) {
    const n = Number(ms);
    this.latencyOffsetMs = Number.isFinite(n) ? Math.max(-450, Math.min(450, n)) : 0;
  }

  getVisualDelaySec() {
    return (this.getAppliedHardwareLatencyMs() - this.latencyOffsetMs) / 1000;
  }

  // Maps AudioContext render clock <-> performance.now() with render-quantum smoothing
  _getClockAnchor() {
    const ctx = this.ensureAudioContext();
    const nowPerf = performance.now();
    const nowAudio = ctx.currentTime;
    if (ctx.state !== 'running' || nowAudio <= 0) {
      this._smoothedAudioOffsetSec = null;
      return {
        audioTime: nowAudio,
        perfTime: nowPerf,
      };
    }

    const sampleOffsetSec = nowAudio - nowPerf / 1000;
    if (
      this._smoothedAudioOffsetSec === null ||
      Math.abs(sampleOffsetSec - this._smoothedAudioOffsetSec) > 0.045
    ) {
      this._smoothedAudioOffsetSec = sampleOffsetSec;
    } else {
      const err = sampleOffsetSec - this._smoothedAudioOffsetSec;
      const alpha = Math.abs(err) < 0.025 ? 0.16 : 0.35;
      this._smoothedAudioOffsetSec += err * alpha;
    }

    return {
      audioTime: nowPerf / 1000 + this._smoothedAudioOffsetSec,
      perfTime: nowPerf,
    };
  }

  perfToAudioTime(targetPerfMs) {
    const anchor = this._getClockAnchor();
    return anchor.audioTime + (targetPerfMs - anchor.perfTime) / 1000;
  }

  audioTimeToPerf(targetAudioTime) {
    const anchor = this._getClockAnchor();
    return anchor.perfTime + (targetAudioTime - anchor.audioTime) * 1000;
  }

  // Wait briefly after unlockAudio() so AudioContext hardware clock is actually ticking
  async ensureRunning(maxWaitMs = 280) {
    const ctx = this.ensureAudioContext();
    if (ctx.state === 'suspended') {
      try {
        await Promise.race([
          ctx.resume(),
          new Promise((resolve) => setTimeout(resolve, maxWaitMs)),
        ]);
      } catch {
        // ignore
      }
    }
    const startWait = performance.now();
    while (
      ctx.state === 'running' &&
      ctx.currentTime === 0 &&
      performance.now() - startWait < maxWaitMs
    ) {
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
    this._smoothedAudioOffsetSec = null;
    this.onAudioStateChange(ctx.state);
    return ctx.state === 'running';
  }

  getNextBeatAnchor() {
    const ctx = this.ensureAudioContext();
    const audioTime = this.isPlaying ? this.nextBeatTime : ctx.currentTime + 0.04;
    return {
      audioTime,
      perfMs: this.audioTimeToPerf(audioTime),
      beatIndex: this.currentBeat,
      absoluteBeat: this.absoluteBeat,
    };
  }

  // Must be called synchronously inside a user tap/click on iOS/Android
  unlockAudio() {
    const ctx = this.ensureAudioContext();
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    try {
      const buf = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
    } catch {
      // ignore
    }

    this._startSilentIOSAudio();
  }

  _startSilentIOSAudio() {
    try {
      if (typeof document === 'undefined') return;
      if (!this.silentAudioEl) {
        this.silentAudioUrl = createValidSilentWavBlobUrl();
        const audio = document.createElement('audio');
        audio.setAttribute('playsinline', '');
        audio.setAttribute('webkit-playsinline', '');
        audio.loop = true;
        audio.preload = 'auto';
        audio.src = this.silentAudioUrl;
        this.silentAudioEl = audio;
      }
      const p = this.silentAudioEl.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {});
      }
    } catch {
      // ignore
    }
  }

  _stopSilentIOSAudio() {
    if (this.silentAudioEl) {
      try {
        this.silentAudioEl.pause();
        this.silentAudioEl.currentTime = 0;
      } catch {
        // ignore
      }
    }
  }

  _createNoiseBuffer(ctx) {
    const length = Math.floor(ctx.sampleRate * 0.12);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  setBackgroundLookahead(isBackground) {
    this.scheduleAheadTime = isBackground ? 1.8 : 0.14;
    if (isBackground && this.isPlaying) {
      this._scheduler();
    }
  }

  _startClock() {
    this._stopClock();
    try {
      const workerCode = `
        let timerId = null;
        self.onmessage = function(e) {
          if (e.data === 'start') {
            if (timerId) clearInterval(timerId);
            timerId = setInterval(() => self.postMessage('tick'), ${this.lookaheadMs});
          } else if (e.data === 'stop') {
            if (timerId) { clearInterval(timerId); timerId = null; }
          }
        };
      `;
      const blob = new Blob([workerCode], { type: 'application/javascript' });
      const url = URL.createObjectURL(blob);
      this.worker = new Worker(url);
      URL.revokeObjectURL(url);
      this.worker.onmessage = () => this._scheduler();
      this.worker.postMessage('start');
    } catch {
      this.fallbackTimerId = window.setInterval(
        () => this._scheduler(),
        this.lookaheadMs
      );
    }
  }

  _stopClock() {
    if (this.worker) {
      try {
        this.worker.postMessage('stop');
        this.worker.terminate();
      } catch {
        // ignore
      }
      this.worker = null;
    }
    if (this.fallbackTimerId !== null) {
      clearInterval(this.fallbackTimerId);
      this.fallbackTimerId = null;
    }
  }

  start() {
    const ctx = this.ensureAudioContext();
    this.unlockAudio();
    this.startAt(ctx.currentTime + 0.035, 0);
  }

  // Start playing aligned to an exact AudioContext timestamp (used by Band Sync)
  startAt(targetAudioTime, startBeat = 0, absoluteBeat = startBeat) {
    const ctx = this.ensureAudioContext();
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    this.isPlaying = true;
    this.visualQueue = [];
    this.beatTimeline = [];
    this.activeVisualBeat = null;
    this._lastStepKey = '';
    this.lastScheduledBeatTime = -Infinity;
    this.pendingTransition = null;
    this.activeRamp = null;
    this._startSilentIOSAudio();

    const beatDur = 60.0 / this.bpm;
    let absBeat = Number.isFinite(absoluteBeat) ? Math.round(absoluteBeat) : Math.round(startBeat);
    let nextTime = Number.isFinite(targetAudioTime) ? targetAudioTime : ctx.currentTime + 0.035;

    const now = ctx.currentTime;
    // Guard against stale/past timestamps: advance cleanly on the beat grid
    if (nextTime < now + 0.012) {
      const beatsBehind = Math.ceil((now + 0.025 - nextTime) / beatDur);
      nextTime += beatsBehind * beatDur;
      absBeat += beatsBehind;
    } else if (nextTime > now + 8.0) {
      // Guard against bogus far-future timestamps (e.g. uncalibrated clock)
      const beatsAhead = Math.floor((nextTime - (now + 0.08)) / beatDur);
      nextTime -= beatsAhead * beatDur;
      absBeat -= beatsAhead;
    }

    this.absoluteBeat = absBeat;
    this.currentBeat = ((absBeat % this.beatsPerBar) + this.beatsPerBar) % this.beatsPerBar;
    this.nextBeatTime = nextTime;

    this._scheduler();
    this._startClock();
    this._startVisualLoop();
    this.onAudioStateChange(ctx.state);
  }

  // Re-align running metronome to a new BPM/meter anchor without clearing scheduled beats (prevents double clicks)
  reanchorRunning(anchorAudioTime, anchorAbsoluteBeat = 0) {
    if (!this.isPlaying || !this.audioCtx) return;
    if (this.activeRamp || this.pendingTransition) return;
    const now = this.audioCtx.currentTime;
    const beatDur = 60.0 / this.bpm;
    if (!Number.isFinite(anchorAudioTime) || !Number.isFinite(beatDur) || beatDur <= 0) {
      return;
    }

    const minSafeTime = Math.max(now + 0.025, this.lastScheduledBeatTime + beatDur * 0.45);
    const kFuture = Math.ceil((minSafeTime - anchorAudioTime) / beatDur);
    const snappedTime = anchorAudioTime + kFuture * beatDur;
    const snappedAbsBeat = Math.round(anchorAbsoluteBeat) + kFuture;

    this.nextBeatTime = snappedTime;
    this.absoluteBeat = snappedAbsBeat;
    this.currentBeat =
      ((snappedAbsBeat % this.beatsPerBar) + this.beatsPerBar) % this.beatsPerBar;
  }

  // Smoothly phase-lock running metronome to Leader's beat grid (or snap if >45ms / wrong beat)
  syncPhase(anchorAudioTime, anchorAbsoluteBeat = 0) {
    if (!this.isPlaying || !this.audioCtx) return 0;
    if (this.activeRamp || this.pendingTransition) return 0;
    const now = this.audioCtx.currentTime;
    const beatDur = 60.0 / this.bpm;
    if (!Number.isFinite(anchorAudioTime) || !Number.isFinite(beatDur) || beatDur <= 0) {
      return 0;
    }

    const kFloat = (this.nextBeatTime - anchorAudioTime) / beatDur;
    const kNearest = Math.round(kFloat);
    const expectedTime = anchorAudioTime + kNearest * beatDur;
    const expectedAbsBeat = Math.round(anchorAbsoluteBeat) + kNearest;
    const expectedBeatInBar =
      ((expectedAbsBeat % this.beatsPerBar) + this.beatsPerBar) % this.beatsPerBar;

    const errSec = expectedTime - this.nextBeatTime;
    const wrongBeat = this.currentBeat !== expectedBeatInBar;

    if (wrongBeat || Math.abs(errSec) > 0.045) {
      const minSafeTime = Math.max(now + 0.035, this.lastScheduledBeatTime + beatDur * 0.45);
      const kFuture = Math.ceil((minSafeTime - anchorAudioTime) / beatDur);
      const snappedTime = anchorAudioTime + kFuture * beatDur;
      const snappedAbsBeat = Math.round(anchorAbsoluteBeat) + kFuture;

      this.nextBeatTime = snappedTime;
      this.absoluteBeat = snappedAbsBeat;
      this.currentBeat =
        ((snappedAbsBeat % this.beatsPerBar) + this.beatsPerBar) % this.beatsPerBar;
      return Math.round(errSec * 1000);
    }

    // 8ms deadband prevents chasing harmless network/timer jitter
    if (Math.abs(errSec) > 0.008) {
      const maxStep = Math.min(0.01, beatDur * 0.04);
      const correction = Math.max(-maxStep, Math.min(maxStep, errSec * 0.35));
      const adjusted = this.nextBeatTime + correction;
      if (adjusted > now + 0.015) {
        this.nextBeatTime = adjusted;
      }
    }

    return Math.round(errSec * 1000);
  }

  // Predict the AudioContext timestamp & absoluteBeat of the next bar boundary (for 1-bar Stage Ramp)
  getNextBarBoundary(minLeadSec = 0.03) {
    if (!this.isPlaying || !this.audioCtx) return null;
    const now = this.audioCtx.currentTime;
    const beatDur = 60.0 / this.bpm;
    const barBeats = Math.max(1, this.beatsPerBar);
    let beatsUntilBar = (barBeats - this.currentBeat) % barBeats;
    let barAudioTime = this.nextBeatTime + beatsUntilBar * beatDur;
    let barAbsBeat = this.absoluteBeat + beatsUntilBar;

    if (barAudioTime < now + minLeadSec) {
      barAudioTime += barBeats * beatDur;
      barAbsBeat += barBeats;
    }
    return {
      audioTime: barAudioTime,
      perfMs: this.audioTimeToPerf(barAudioTime),
      absoluteBeat: barAbsBeat,
    };
  }

  // Queue a 1, 2, or 4-bar smooth tempo transition at the next bar boundary (or exact targetAbsBeat from Leader)
  queueBarTransition(config) {
    if (!this.isPlaying || !this.audioCtx || !config) return null;
    const targetBpm = Math.max(20, Math.min(300, Math.round(config.bpm)));
    const targetBeatsPerBar = Math.max(1, Math.min(12, Math.round(config.beatsPerBar || this.beatsPerBar)));
    const targetAccents = Array.isArray(config.accents)
      ? config.accents.slice(0, targetBeatsPerBar)
      : this.accents.slice(0, targetBeatsPerBar);
    const startBpm = this.activeRamp ? Math.round(this.activeRamp.targetBpm) : this.bpm;
    const rampBars = Math.max(1, Math.min(4, Math.round(config.rampBars || 1)));
    const totalBeats = Number.isFinite(config.totalBeats)
      ? Math.max(1, Math.round(config.totalBeats))
      : targetBeatsPerBar * rampBars;

    let boundary;
    if (
      Number.isFinite(config.startAudioTime) &&
      Number.isFinite(config.startAbsBeat)
    ) {
      boundary = {
        audioTime: config.startAudioTime,
        perfMs: this.audioTimeToPerf(config.startAudioTime),
        absoluteBeat: Math.round(config.startAbsBeat),
      };
      // If a Follower receives the ramp slightly after bar start, align nextBeatTime gracefully
      const now = this.audioCtx.currentTime;
      if (boundary.audioTime <= this.nextBeatTime - 0.02 && boundary.audioTime > now - 3.0) {
        const minSafe = Math.max(now + 0.015, this.lastScheduledBeatTime + 0.08);
        const startTime = boundary.audioTime;
        let t = startTime;
        let stepIdx = 0;
        const effectiveStartBpm = Number.isFinite(config.startBpm) ? config.startBpm : startBpm;
        while (stepIdx < totalBeats && t < minSafe) {
          const frac = (stepIdx + 1) / totalBeats;
          const b = effectiveStartBpm + (targetBpm - effectiveStartBpm) * frac;
          t += 60.0 / b;
          stepIdx += 1;
        }
        this.pendingTransition = null;
        this.setBeatsPerBar(targetBeatsPerBar);
        this.setAccents(targetAccents);
        if (config.patternId) this.setPattern(config.patternId);
        if (config.sound) this.setSound(config.sound);
        if (typeof config.accentPower === 'number') this.setAccentPower(config.accentPower);

        this.activeRamp = {
          startBpm: effectiveStartBpm,
          targetBpm,
          totalBeats,
          stepIndex: stepIdx,
          forceVoiceCues: Boolean(config.forceVoiceCues),
          meta: config.meta || null,
        };
        if (stepIdx >= totalBeats) {
          this.setBpm(targetBpm);
          const hadVoiceCues = this.voiceCueMode !== 'off' || Boolean(config.forceVoiceCues);
          this.activeRamp = null;
          this.nextBeatTime = t;
          this.absoluteBeat = boundary.absoluteBeat + stepIdx;
          this.currentBeat = 0;
          if (hadVoiceCues && stepIdx === totalBeats) {
            this.activeCountOverlay = {
              stepIndex: 0,
              totalBeats: this.beatsPerBar,
              leadWord: 'go',
            };
          }
          this.onTempoTransition({ phase: 'completed', targetBpm, meta: config.meta || null });
          return boundary;
        }

        this.nextBeatTime = t;
        this.absoluteBeat = boundary.absoluteBeat + stepIdx;
        this.currentBeat = stepIdx % this.beatsPerBar;
        this.onTempoTransition({
          phase: 'started',
          startBpm: effectiveStartBpm,
          targetBpm,
          totalBeats,
          meta: config.meta || null,
        });
        return boundary;
      }
    } else {
      const minLeadSec = Number.isFinite(config.minLeadSec) ? config.minLeadSec : 0.03;
      boundary = this.getNextBarBoundary(minLeadSec);
    }

    this.pendingTransition = {
      startBpm: Number.isFinite(config.startBpm) ? config.startBpm : startBpm,
      bpm: targetBpm,
      beatsPerBar: targetBeatsPerBar,
      accents: targetAccents,
      patternId: config.patternId || this.patternId,
      sound: config.sound || this.sound,
      accentPower: typeof config.accentPower === 'number' ? config.accentPower : this.accentPower,
      targetAbsBeat: boundary ? boundary.absoluteBeat : null,
      totalBeats,
      forceVoiceCues: Boolean(config.forceVoiceCues),
      meta: config.meta || null,
    };
    return boundary;
  }

  stop() {
    if (!this.isPlaying) return;
    this.isPlaying = false;
    this.pendingTransition = null;
    this.activeRamp = null;
    this.pendingCountOverlay = null;
    this.activeCountOverlay = null;
    this._stopClock();
    if (!this.keepAliveInRoom) {
      this._stopSilentIOSAudio();
    }
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.visualQueue = [];
    this.beatTimeline = [];
    this.activeVisualBeat = null;
    this._lastStepKey = '';
    this.lastScheduledBeatTime = -Infinity;
  }

  // Full audio teardown when leaving the page (e.g. Android Back / navigation away)
  shutdown() {
    this.keepAliveInRoom = false;
    this.stop();
    this._stopSilentIOSAudio();
    if (this.audioCtx && this.audioCtx.state === 'running') {
      this.audioCtx.suspend().catch(() => {});
    }
  }

  setBpm(bpm) {
    this.bpm = Math.max(20, Math.min(300, Math.round(bpm)));
  }

  setBeatsPerBar(beats) {
    const clamped = Math.max(1, Math.min(12, Math.round(beats)));
    const prev = this.accents.slice();
    const next = [];
    for (let i = 0; i < clamped; i++) {
      if (i < prev.length) {
        next.push(prev[i]);
      } else {
        next.push(i === 0 ? 3 : 1);
      }
    }
    this.beatsPerBar = clamped;
    this.accents = next;
    if (this.currentBeat >= clamped) {
      this.currentBeat = 0;
    }
  }

  setAccents(accents) {
    this.accents = accents.slice(0, this.beatsPerBar);
  }

  setPattern(patternId) {
    this.patternId = RHYTHM_PATTERNS[patternId] ? patternId : 'quarter';
  }

  setSound(sound) {
    this.sound = sound;
  }

  setVolume(vol) {
    this.volume = Math.max(0, Math.min(2, vol));
    if (this.masterGain && this.audioCtx) {
      const target = this.muted ? 0 : this.volume;
      this.masterGain.gain.setTargetAtTime(
        target,
        this.audioCtx.currentTime,
        0.015
      );
    }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this.masterGain && this.audioCtx) {
      const target = this.muted ? 0 : this.volume;
      this.masterGain.gain.setTargetAtTime(
        target,
        this.audioCtx.currentTime,
        0.012
      );
    }
  }

  setEasterEggEnabled(enabled) {
    this.easterEggEnabled = Boolean(enabled);
  }

  playEasterEggFeedback(kind = 'unlock') {
    if (!this.audioCtx || !this.masterGain) return false;
    const ctx = this.audioCtx;
    const now = ctx.currentTime + 0.005;
    const notes =
      kind === 'nudge5'
        ? [880]
        : kind === 'nudge6'
        ? [1046.5]
        : [987.77, 1318.51, 1567.98, 2093.0];
    notes.forEach((freq, idx) => {
      const t0 = now + idx * 0.048;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = kind.startsWith('nudge') ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, t0);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(kind.startsWith('nudge') ? 0.14 : 0.24, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + (kind.startsWith('nudge') ? 0.09 : 0.28));
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + 0.3);
    });
    return true;
  }

  setAccentPower(power) {
    this.accentPower = Math.max(0, Math.min(1, power));
  }

  _normalizeCueLang(lang = this.voiceCueLang) {
    return lang === 'zh-HK' ? 'zh-HK' : 'en';
  }

  _normalizeCueGender(gender = this.voiceCueGender) {
    return gender === 'female' ? 'female' : 'male';
  }

  _getCuePackKey(gender = this.voiceCueGender, lang = this.voiceCueLang) {
    return `${this._normalizeCueLang(lang)}:${this._normalizeCueGender(gender)}`;
  }

  setVoiceCueMode(mode) {
    this.voiceCueMode = mode && mode !== 'off' ? 'on' : 'off';
    if (this.voiceCueMode !== 'off' && this.audioCtx) {
      this.preloadVoiceCues(this.voiceCueGender, this.voiceCueLang);
    }
  }

  setVoiceCueGender(gender) {
    this.voiceCueGender = this._normalizeCueGender(gender);
    if (this.voiceCueMode !== 'off' && this.audioCtx) {
      this.preloadVoiceCues(this.voiceCueGender, this.voiceCueLang);
    }
  }

  setVoiceCueLang(lang) {
    this.voiceCueLang = this._normalizeCueLang(lang);
    if (this.voiceCueMode !== 'off' && this.audioCtx) {
      this.preloadVoiceCues(this.voiceCueGender, this.voiceCueLang);
    }
  }

  preloadVoiceCues(gender = this.voiceCueGender, lang = this.voiceCueLang) {
    const v = this._normalizeCueGender(gender);
    const l = this._normalizeCueLang(lang);
    const packKey = `${l}:${v}`;
    const pending = this._voiceCueLoading.get(packKey);
    if (pending || typeof fetch !== 'function') {
      return pending || Promise.resolve();
    }
    const AudioCtx = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
    if (!this.audioCtx && !AudioCtx) {
      return Promise.resolve();
    }
    const ctx = this.ensureAudioContext();
    let cache = this._voiceCueCache.get(packKey);
    if (!cache) {
      cache = new Map();
      this._voiceCueCache.set(packKey, cache);
    }
    const basePath = l === 'zh-HK' ? `./audio/cues/zh-HK/${v}` : `./audio/cues/${v}`;
    const keys = [
      '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12',
      'music', 'verse', 'chorus', 'bridge', 'ending',
      'go', 'ready', 'bars',
    ];
    const loadPromise = Promise.all(
      keys.map(async (key) => {
        if (cache.has(key)) return;
        try {
          const res = await fetch(`${basePath}/${key}.mp3`);
          if (!res.ok) return;
          const arr = await res.arrayBuffer();
          const audioBuf = await ctx.decodeAudioData(arr);
          const ch = audioBuf.getChannelData(0);
          const sr = audioBuf.sampleRate || 24000;
          let firstIdx = 0;
          while (firstIdx < ch.length && Math.abs(ch[firstIdx]) < 0.004) {
            firstIdx += 1;
          }
          const preRoll = Math.round(sr * 0.004);
          const trimmedStart = firstIdx >= ch.length ? 0 : Math.max(0, firstIdx - preRoll);
          const offsetSec = trimmedStart / sr;
          const durationSec = Math.max(0.06, audioBuf.duration - offsetSec);
          let peak = 0;
          for (let i = trimmedStart; i < ch.length; i++) {
            const a = Math.abs(ch[i]);
            if (a > peak) peak = a;
          }
          let coreIdx = trimmedStart;
          if (peak > 0.02) {
            const coreThresh = peak * 0.26;
            while (coreIdx < ch.length && Math.abs(ch[coreIdx]) < coreThresh) {
              coreIdx += 1;
            }
          }
          const attackDelaySec = Math.max(0, (coreIdx - trimmedStart) / sr);
          const leadSec = Math.min(0.028, attackDelaySec * 0.65);
          cache.set(key, { buffer: audioBuf, offsetSec, durationSec, leadSec });
        } catch {
          // Ignore individual cue load errors
        }
      })
    ).catch(() => {});
    this._voiceCueLoading.set(packKey, loadPromise);
    return loadPromise;
  }

  _scheduleEasterEggCue(key, audioTime) {
    if (!this.audioCtx || !this.masterGain) return false;
    const ctx = this.audioCtx;
    const at = Math.max(ctx.currentTime + 0.004, audioTime);

    if (key === 'music') {
      // Magic Dust: shimmering celesta-like sparkle cascade
      const notes = [1046.5, 1318.51, 1567.98, 2093.0, 2637.02, 3135.96];
      notes.forEach((freq, idx) => {
        const t0 = at + idx * 0.042;
        const osc = ctx.createOscillator();
        const shimmer = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t0);
        shimmer.type = 'triangle';
        shimmer.frequency.setValueAtTime(freq * 2, t0);
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(0.28 / (1 + idx * 0.15), t0 + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.42);
        osc.connect(g);
        shimmer.connect(g);
        g.connect(this.masterGain);
        osc.start(t0);
        shimmer.start(t0);
        osc.stop(t0 + 0.44);
        shimmer.stop(t0 + 0.44);
      });
      return true;
    }

    if (key === 'verse') {
      // "Bello!" playful high-pitched formant vowel glide
      const playSyllable = (t0, dur, f0Start, f0End, f1Start, f1End, f2Val) => {
        const src = ctx.createOscillator();
        src.type = 'sawtooth';
        src.frequency.setValueAtTime(f0Start, t0);
        src.frequency.exponentialRampToValueAtTime(f0End, t0 + dur * 0.85);

        const formant1 = ctx.createBiquadFilter();
        formant1.type = 'bandpass';
        formant1.Q.value = 5.5;
        formant1.frequency.setValueAtTime(f1Start, t0);
        formant1.frequency.exponentialRampToValueAtTime(f1End, t0 + dur * 0.85);

        const formant2 = ctx.createBiquadFilter();
        formant2.type = 'bandpass';
        formant2.Q.value = 6;
        formant2.frequency.setValueAtTime(f2Val, t0);

        const amp = ctx.createGain();
        amp.gain.setValueAtTime(0.0001, t0);
        amp.gain.linearRampToValueAtTime(0.95, t0 + 0.018);
        amp.gain.setValueAtTime(0.85, t0 + dur * 0.65);
        amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

        src.connect(formant1);
        src.connect(formant2);
        formant1.connect(amp);
        formant2.connect(amp);
        amp.connect(this.masterGain);
        src.start(t0);
        src.stop(t0 + dur + 0.02);
      };
      // "Be-" -> "-llo!"
      playSyllable(at, 0.13, 390, 460, 520, 660, 1950);
      playSyllable(at + 0.12, 0.28, 480, 620, 620, 510, 1080);
      return true;
    }

    if (key === 'chorus') {
      // 8-bit Coin: crisp retro square B5 -> E6
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(987.77, at);
      osc.frequency.setValueAtTime(1318.51, at + 0.075);
      g.gain.setValueAtTime(0.0001, at);
      g.gain.linearRampToValueAtTime(0.32, at + 0.005);
      g.gain.setValueAtTime(0.3, at + 0.085);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.42);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(at);
      osc.stop(at + 0.44);
      return true;
    }

    if (key === 'bridge') {
      // 8-bit Jump: classic upward square pitch sweep
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(220, at);
      osc.frequency.exponentialRampToValueAtTime(880, at + 0.22);
      g.gain.setValueAtTime(0.0001, at);
      g.gain.linearRampToValueAtTime(0.32, at + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.25);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(at);
      osc.stop(at + 0.27);
      return true;
    }

    if (key === 'ending') {
      // 8-bit Pass: triumphant ascending stage-clear arpeggio
      const arp = [
        [523.25, 0, 0.085],
        [659.25, 0.08, 0.085],
        [783.99, 0.16, 0.085],
        [1046.5, 0.24, 0.09],
        [783.99, 0.34, 0.08],
        [1046.5, 0.42, 0.34],
      ];
      arp.forEach(([freq, offset, dur]) => {
        const t0 = at + offset;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'square';
        osc.frequency.setValueAtTime(freq, t0);
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.linearRampToValueAtTime(0.28, t0 + 0.005);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        osc.connect(g);
        g.connect(this.masterGain);
        osc.start(t0);
        osc.stop(t0 + dur + 0.02);
      });
      return true;
    }

    return false;
  }

  scheduleVoiceCueClip(key, audioTime, maxDurSec = 1.2, { easterEgg = false } = {}) {
    if (easterEgg && this._scheduleEasterEggCue(String(key), audioTime)) {
      return true;
    }
    const packKey = this._getCuePackKey(this.voiceCueGender, this.voiceCueLang);
    const entry = this._voiceCueCache.get(packKey)?.get(String(key));
    if (!entry || !this.audioCtx || !this.masterGain) return false;
    const playDur = Math.max(0.08, Math.min(entry.durationSec, maxDurSec));
    const alignedAt = audioTime - (entry.leadSec || 0);
    const safeAt = Math.max(this.audioCtx.currentTime + 0.004, alignedAt);
    const src = this.audioCtx.createBufferSource();
    src.buffer = entry.buffer;
    const cueGain = this.audioCtx.createGain();
    cueGain.gain.setValueAtTime(1.18, safeAt);
    const fadeStart = safeAt + Math.max(0.04, playDur - 0.025);
    cueGain.gain.setValueAtTime(1.18, fadeStart);
    cueGain.gain.linearRampToValueAtTime(0.0001, safeAt + playDur);
    src.connect(cueGain);
    cueGain.connect(this.masterGain);
    src.start(safeAt, entry.offsetSec, playDur);
    return true;
  }

  scheduleVoiceCueNumber(num, audioTime, maxDurSec = 0.5) {
    const n = Math.max(1, Math.min(12, Math.round(Number(num) || 1)));
    return this.scheduleVoiceCueClip(String(n), audioTime, maxDurSec * 0.94);
  }

  async playImmediateVoiceCue(key, targetAudioTime = null, { easterEgg = false } = {}) {
    if (!easterEgg) {
      await this.preloadVoiceCues(this.voiceCueGender, this.voiceCueLang);
    }
    if (!this.audioCtx) return false;
    const at = Number.isFinite(targetAudioTime)
      ? Math.max(this.audioCtx.currentTime + 0.01, targetAudioTime)
      : this.audioCtx.currentTime + 0.015;
    return this.scheduleVoiceCueClip(key, at, 1.4, { easterEgg });
  }

  armCountOverlay(totalBeats, { targetAbsBeat = null, leadWord = null } = {}) {
    const count = Math.max(1, Math.min(12, Math.round(Number(totalBeats) || this.beatsPerBar)));
    const cleanWord = leadWord ? String(leadWord) : null;
    if (Number.isFinite(targetAbsBeat)) {
      this.pendingCountOverlay = {
        targetAbsBeat: Math.round(targetAbsBeat),
        totalBeats: count,
        leadWord: cleanWord,
      };
    } else {
      this.pendingCountOverlay = null;
      this.activeCountOverlay = {
        stepIndex: 0,
        totalBeats: count,
        leadWord: cleanWord,
      };
    }
  }

  _scheduleRampVoiceCue(stepIndex, stepBeatDur, audioTime) {
    if (!this.activeRamp) return;
    const bpb = Math.max(1, this.beatsPerBar);
    const totalBars = Math.max(1, Math.round(this.activeRamp.totalBeats / bpb));
    const barIdx = Math.floor(stepIndex / bpb);
    const barsLeft = totalBars - barIdx;
    const beatInBar = stepIndex % bpb;

    if (beatInBar === 0) {
      this.scheduleVoiceCueNumber(barsLeft, audioTime, stepBeatDur);
    } else {
      this.scheduleVoiceCueNumber(beatInBar + 1, audioTime, stepBeatDur);
    }
  }

  // Play a short preview click when selecting a voice while stopped
  auditionVoice() {
    if (this.isPlaying) return;
    const ctx = this.ensureAudioContext();
    this.unlockAudio();
    const t = ctx.currentTime + 0.02;
    this._triggerSound('strong', 1.0, t);
  }

  // Schedule a crisp metronome click at an exact acoustic performance.now() timestamp for tap calibration
  scheduleCalibrationBeat(targetPerfMs, isAccent = false) {
    const ctx = this.ensureAudioContext();
    const hwMs = this.getAppliedHardwareLatencyMs();
    const audioTime = Math.max(ctx.currentTime + 0.015, this.perfToAudioTime(targetPerfMs - hwMs));
    this._triggerSound(isAccent ? 'strong' : 'normal', isAccent ? 1.0 : 0.82, audioTime);
  }

  // Schedule a low-level 120Hz carrier bed (well below 1100Hz HPF) to keep Bluetooth A2DP awake
  scheduleCalibrationWakeup(targetPerfMs, durationSec = 3.8) {
    const ctx = this.ensureAudioContext();
    const hwMs = this.getAppliedHardwareLatencyMs();
    const audioTime = Math.max(ctx.currentTime + 0.015, this.perfToAudioTime(targetPerfMs - hwMs));
    const dur = Math.max(0.4, Math.min(25.0, durationSec));

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(120, audioTime);

    gain.gain.setValueAtTime(0.0001, audioTime);
    gain.gain.linearRampToValueAtTime(0.04, audioTime + 0.08);
    gain.gain.setValueAtTime(0.04, audioTime + dur - 0.08);
    gain.gain.exponentialRampToValueAtTime(0.0001, audioTime + dur);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(audioTime);
    osc.stop(audioTime + dur + 0.02);
  }

  // Schedule expressive two-syllable bird chirp for I/Q matched-filter detection
  scheduleCalibrationChirp(targetPerfMs) {
    const ctx = this.ensureAudioContext();
    const hwMs = this.getAppliedHardwareLatencyMs();
    const audioTime = Math.max(ctx.currentTime + 0.015, this.perfToAudioTime(targetPerfMs - hwMs));

    if (!this._calChirpBuffer || this._calChirpSampleRate !== ctx.sampleRate) {
      const spec = buildCalibrationChirpSpec(ctx.sampleRate);
      const buf = ctx.createBuffer(1, spec.length, ctx.sampleRate);
      buf.getChannelData(0).set(spec.playSamples);
      this._calChirpBuffer = buf;
      this._calChirpSampleRate = ctx.sampleRate;
    }

    const src = ctx.createBufferSource();
    const calGain = ctx.createGain();
    calGain.gain.value = Math.max(0.75, Math.min(0.96, this.volume));
    src.buffer = this._calChirpBuffer;
    src.connect(calGain);
    calGain.connect(ctx.destination);
    src.start(audioTime);
  }

  // Start capturing high-pass-filtered microphone audio with jitter-smoothed perf timestamps
  async startMicCapture() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Microphone capture is not supported in this browser.');
    }
    const ctx = this.ensureAudioContext();
    await this.ensureRunning(300);

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
    } catch {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    }

    const source = ctx.createMediaStreamSource(stream);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1100;

    const sampleRate = ctx.sampleRate || 48000;
    const chunks = [];
    let streamCleanup = null;

    // Prefer AudioWorkletNode for sample-accurate audio-thread timestamps without main-thread jitter
    if (ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
      try {
        const workletCode = `
          class MicCaptureProcessor extends AudioWorkletProcessor {
            process(inputs) {
              const input = inputs[0];
              if (input && input[0] && input[0].length > 0) {
                const copy = new Float32Array(input[0]);
                this.port.postMessage({ audioTime: currentTime, samples: copy }, [copy.buffer]);
              }
              return true;
            }
          }
          registerProcessor('synctronome-mic-capture', MicCaptureProcessor);
        `;
        const blob = new Blob([workletCode], { type: 'application/javascript' });
        const url = URL.createObjectURL(blob);
        try {
          await ctx.audioWorklet.addModule(url);
        } finally {
          URL.revokeObjectURL(url);
        }

        const workletNode = new AudioWorkletNode(ctx, 'synctronome-mic-capture', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          channelCount: 1,
        });
        const zeroGain = ctx.createGain();
        zeroGain.gain.value = 0;

        workletNode.port.onmessage = (ev) => {
          const { audioTime, samples } = ev.data || {};
          if (!samples) return;
          const endAudioTime = audioTime + samples.length / sampleRate;
          chunks.push({
            endPerfMs: this.audioTimeToPerf(endAudioTime),
            samples,
          });
        };

        source.connect(hp);
        hp.connect(workletNode);
        workletNode.connect(zeroGain);
        zeroGain.connect(ctx.destination);

        streamCleanup = () => {
          try {
            workletNode.port.onmessage = null;
            workletNode.disconnect();
            zeroGain.disconnect();
          } catch {
            // ignore
          }
        };
      } catch {
        streamCleanup = null;
      }
    }

    if (!streamCleanup) {
      const bufferSize = 512;
      const processor = ctx.createScriptProcessor(bufferSize, 1, 1);
      const zeroGain = ctx.createGain();
      zeroGain.gain.value = 0;
      const blockDurMs = (bufferSize / sampleRate) * 1000;
      let timelineEndMs = null;

      processor.onaudioprocess = (ev) => {
        const nowPerf = performance.now();
        if (timelineEndMs === null) {
          timelineEndMs = nowPerf;
        } else {
          timelineEndMs += blockDurMs;
          timelineEndMs += (nowPerf - timelineEndMs) * 0.15;
        }
        const input = ev.inputBuffer.getChannelData(0);
        chunks.push({
          endPerfMs: timelineEndMs,
          samples: new Float32Array(input),
        });
      };

      source.connect(hp);
      hp.connect(processor);
      processor.connect(zeroGain);
      zeroGain.connect(ctx.destination);

      streamCleanup = () => {
        try {
          processor.onaudioprocess = null;
          processor.disconnect();
          zeroGain.disconnect();
        } catch {
          // ignore
        }
      };
    }

    return {
      sampleRate,
      getChunks: () => chunks,
      stop: () => {
        try {
          source.disconnect();
          hp.disconnect();
        } catch {
          // ignore
        }
        streamCleanup();
        stream.getTracks().forEach((t) => {
          try {
            t.stop();
          } catch {
            // ignore
          }
        });
      },
    };
  }

  _scheduler() {
    if (!this.isPlaying || !this.audioCtx) return;

    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }

    const now = this.audioCtx.currentTime;
    const initialBeatDur = 60.0 / this.bpm;
    if (this.nextBeatTime < now - 0.05 && !this.activeRamp && !this.pendingTransition) {
      const skipped = Math.ceil((now + 0.025 - this.nextBeatTime) / initialBeatDur);
      this.nextBeatTime += skipped * initialBeatDur;
      this.absoluteBeat += skipped;
      this.currentBeat =
        ((this.absoluteBeat % this.beatsPerBar) + this.beatsPerBar) % this.beatsPerBar;
    }

    const effectiveLookahead = Math.max(
      this.scheduleAheadTime,
      Math.max(0, -this.getVisualDelaySec()) + 0.06
    );
    while (this.nextBeatTime < now + effectiveLookahead) {
      if (this.pendingTransition) {
        const hitTargetBeat =
          Number.isFinite(this.pendingTransition.targetAbsBeat)
            ? this.absoluteBeat >= this.pendingTransition.targetAbsBeat
            : this.currentBeat === 0;
        if (hitTargetBeat) {
          const nextCfg = this.pendingTransition;
          this.pendingTransition = null;
          const startBpm = Number.isFinite(nextCfg.startBpm) ? nextCfg.startBpm : this.bpm;
          this.setBeatsPerBar(nextCfg.beatsPerBar);
          this.setAccents(nextCfg.accents);
          this.setPattern(nextCfg.patternId);
          this.setSound(nextCfg.sound);
          this.setAccentPower(nextCfg.accentPower);
          this.currentBeat = 0;

          if (startBpm !== nextCfg.bpm || this.voiceCueMode !== 'off' || nextCfg.forceVoiceCues) {
            this.activeRamp = {
              startBpm,
              targetBpm: nextCfg.bpm,
              totalBeats: nextCfg.totalBeats,
              stepIndex: 0,
              forceVoiceCues: Boolean(nextCfg.forceVoiceCues),
              meta: nextCfg.meta || null,
            };
            this.onTempoTransition({
              phase: 'started',
              startBpm,
              targetBpm: nextCfg.bpm,
              totalBeats: nextCfg.totalBeats,
              meta: nextCfg.meta || null,
            });
          } else {
            this.setBpm(nextCfg.bpm);
            this.activeRamp = null;
            this.onTempoTransition({
              phase: 'completed',
              targetBpm: nextCfg.bpm,
              meta: nextCfg.meta || null,
            });
          }
        }
      }

      if (this.pendingCountOverlay && this.absoluteBeat >= this.pendingCountOverlay.targetAbsBeat) {
        this.activeCountOverlay = {
          stepIndex: 0,
          totalBeats: this.pendingCountOverlay.totalBeats,
          leadWord: this.pendingCountOverlay.leadWord || null,
        };
        this.pendingCountOverlay = null;
      }

      let stepBpm = this.bpm;
      if (this.activeRamp) {
        const frac = (this.activeRamp.stepIndex + 1) / this.activeRamp.totalBeats;
        stepBpm =
          this.activeRamp.startBpm +
          (this.activeRamp.targetBpm - this.activeRamp.startBpm) * frac;
        this.bpm = Math.max(20, Math.min(300, Math.round(stepBpm)));
      }
      const stepBeatDur = 60.0 / stepBpm;

      this._scheduleBeat(this.currentBeat, this.nextBeatTime, stepBeatDur, Math.round(stepBpm));
      if (this.activeRamp && (this.voiceCueMode !== 'off' || this.activeRamp.forceVoiceCues)) {
        this._scheduleRampVoiceCue(this.activeRamp.stepIndex, stepBeatDur, this.nextBeatTime);
      } else if (this.activeCountOverlay) {
        if (this.activeCountOverlay.stepIndex === 0 && this.activeCountOverlay.leadWord) {
          this.scheduleVoiceCueClip(
            this.activeCountOverlay.leadWord,
            this.nextBeatTime,
            stepBeatDur * 0.96
          );
        } else {
          const cueNum = this.activeCountOverlay.stepIndex + 1;
          this.scheduleVoiceCueNumber(cueNum, this.nextBeatTime, stepBeatDur);
        }
        this.activeCountOverlay.stepIndex += 1;
        if (this.activeCountOverlay.stepIndex >= this.activeCountOverlay.totalBeats) {
          this.activeCountOverlay = null;
        }
      }
      this.lastScheduledBeatTime = this.nextBeatTime;
      this.nextBeatTime += stepBeatDur;
      this.absoluteBeat += 1;
      this.currentBeat =
        ((this.absoluteBeat % this.beatsPerBar) + this.beatsPerBar) % this.beatsPerBar;

      if (this.activeRamp) {
        this.activeRamp.stepIndex += 1;
        if (this.activeRamp.stepIndex >= this.activeRamp.totalBeats) {
          this.bpm = this.activeRamp.targetBpm;
          const hadVoiceCues =
            this.voiceCueMode !== 'off' || Boolean(this.activeRamp.forceVoiceCues);
          const doneMeta = this.activeRamp.meta;
          this.activeRamp = null;
          if (hadVoiceCues) {
            this.activeCountOverlay = {
              stepIndex: 0,
              totalBeats: this.beatsPerBar,
              leadWord: 'go',
            };
          }
          this.onTempoTransition({
            phase: 'completed',
            targetBpm: this.bpm,
            meta: doneMeta || null,
          });
        }
      }
    }
  }

  _scheduleBeat(beatIndex, beatStartTime, beatDur, scheduledBpm = this.bpm) {
    const accentLevel = this.accents[beatIndex] ?? 1;
    const pattern = RHYTHM_PATTERNS[this.patternId] || RHYTHM_PATTERNS.quarter;

    this.beatTimeline.push({
      beatIndex,
      audioStartTime: beatStartTime,
      beatDur,
    });
    if (this.beatTimeline.length > 32) {
      this.beatTimeline.shift();
    }

    pattern.steps.forEach((step, subIndex) => {
      const time = beatStartTime + step.offset * beatDur;

      // Always emit visual cue for the primary beat pulse (aligned to acoustic output time in visual loop)
      if (subIndex === 0 || step.kind !== 'silentBeat') {
        this.visualQueue.push({
          beatIndex,
          subIndex,
          isMainBeat: subIndex === 0,
          accentLevel,
          bpm: scheduledBpm,
          audioTime: time,
        });
      }

      if (accentLevel === 0 || step.kind === 'silentBeat') return;

      let clickType = 'sub';
      if (step.kind === 'beat') {
        if (accentLevel === 3) clickType = 'strong';
        else if (accentLevel === 2) clickType = 'medium';
        else clickType = 'normal';
      }

      const weight = step.weight ?? 1.0;
      const gainScale = this._computeDynamicGain(clickType, weight);
      this._triggerSound(clickType, gainScale, time);
    });
  }

  // Maps accentPower (0..1) into dynamic spread between Strong Accent, Medium, Normal, and Sub
  _computeDynamicGain(type, weight) {
    const p = this.accentPower; // 0 = flat, 0.7 = punchy, 1.0 = extreme contrast
    const strong = 0.85 + 0.45 * p; // 0.85 .. 1.30
    const medium = 0.76 + 0.14 * p; // 0.76 .. 0.90
    const normal = 0.72 - 0.24 * p; // 0.72 .. 0.48
    const sub = (0.52 - 0.24 * p) * weight; // 0.52 .. 0.28

    switch (type) {
      case 'strong':
        return strong;
      case 'medium':
        return medium;
      case 'normal':
        return normal;
      default:
        return Math.max(0.14, sub);
    }
  }

  _startVisualLoop() {
    const tick = () => {
      if (!this.isPlaying || !this.audioCtx) return;
      const now = this.audioCtx.currentTime;
      const visualNow = now - this.getVisualDelaySec();
      let latestDue = null;

      while (
        this.visualQueue.length > 0 &&
        this.visualQueue[0].audioTime <= visualNow + 0.01
      ) {
        latestDue = this.visualQueue.shift();
      }

      if (latestDue) {
        this.onBeat(latestDue);
      }

      // Find active beat timeline entry covering visualNow (supports live offset adjustment)
      let currentBeatEntry = null;
      for (let i = this.beatTimeline.length - 1; i >= 0; i--) {
        const entry = this.beatTimeline[i];
        if (entry.audioStartTime <= visualNow + 0.008) {
          currentBeatEntry = entry;
          break;
        }
      }
      this.activeVisualBeat = currentBeatEntry;

      while (
        this.beatTimeline.length > 8 &&
        this.beatTimeline[0].audioStartTime + this.beatTimeline[0].beatDur < visualNow - 4
      ) {
        this.beatTimeline.shift();
      }

      if (this.activeVisualBeat) {
        const { beatIndex, audioStartTime, beatDur } = this.activeVisualBeat;
        if (beatDur > 0 && visualNow + 0.008 >= audioStartTime) {
          const subPerBeat = getPatternGridSubdivisions(this.patternId, this.beatsPerBar);
          const frac = Math.max(0, Math.min(0.9999, (visualNow - audioStartTime) / beatDur));
          const subIndex = Math.floor(frac * subPerBeat);
          const clampedBeat = ((beatIndex % this.beatsPerBar) + this.beatsPerBar) % this.beatsPerBar;
          const totalSteps = this.beatsPerBar * subPerBeat;
          const globalStep = clampedBeat * subPerBeat + subIndex;
          const stepKey = `${clampedBeat}:${subIndex}:${totalSteps}`;
          if (stepKey !== this._lastStepKey) {
            this._lastStepKey = stepKey;
            this.onStep({
              beatIndex: clampedBeat,
              subIndex,
              subPerBeat,
              totalSteps,
              globalStep,
            });
          }
        }
      }

      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  _triggerSound(type, gainScale, time) {
    switch (this.sound) {
      case 'crisp':
        this._playCrisp(type, gainScale, time);
        break;
      case 'mechanical':
        this._playMechanical(type, gainScale, time);
        break;
      case 'rim':
        this._playRim(type, gainScale, time);
        break;
      case 'cowbell':
        this._playCowbell(type, gainScale, time);
        break;
      case 'hihat':
        this._playHiHat(type, gainScale, time);
        break;
      case 'clave':
        this._playClave(type, gainScale, time);
        break;
      case 'thump':
        this._playThump(type, gainScale, time);
        break;
      case 'woodblock':
      default:
        this._playWoodblock(type, gainScale, time);
        break;
    }
  }

  _pitchFactor(type) {
    const boost = 1 + 0.12 * this.accentPower;
    if (type === 'strong') return 1.38 * boost;
    if (type === 'medium') return 1.15;
    if (type === 'normal') return 1.0;
    return 0.78;
  }

  _playWoodblock(type, gainScale, time) {
    const ctx = this.audioCtx;
    const baseFreq = 820 * this._pitchFactor(type);

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(baseFreq * 1.14, time);
    osc.frequency.exponentialRampToValueAtTime(baseFreq, time + 0.012);

    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(gainScale * 0.9, time + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.068);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(time);
    osc.stop(time + 0.075);

    const over = ctx.createOscillator();
    const oGain = ctx.createGain();
    over.type = 'sine';
    over.frequency.setValueAtTime(baseFreq * 2.42, time);

    oGain.gain.setValueAtTime(0.0001, time);
    oGain.gain.linearRampToValueAtTime(gainScale * 0.38, time + 0.0015);
    oGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.022);

    over.connect(oGain);
    oGain.connect(this.masterGain);
    over.start(time);
    over.stop(time + 0.028);
  }

  _playCrisp(type, gainScale, time) {
    const ctx = this.audioCtx;
    const freq = 1040 * this._pitchFactor(type);

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, time);

    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(gainScale * 0.82, time + 0.0015);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.044);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(time);
    osc.stop(time + 0.05);
  }

  _playMechanical(type, gainScale, time) {
    const ctx = this.audioCtx;
    const centerFreq = 1800 * this._pitchFactor(type);

    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(centerFreq, time);
    filter.Q.value = 3.2;

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.0001, time);
    nGain.gain.linearRampToValueAtTime(gainScale * 0.9, time + 0.001);
    nGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.02);

    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.masterGain);
    noise.start(time);
    noise.stop(time + 0.025);

    const body = ctx.createOscillator();
    const bGain = ctx.createGain();
    body.type = 'sine';
    const startF = 680 * this._pitchFactor(type);
    body.frequency.setValueAtTime(startF, time);
    body.frequency.exponentialRampToValueAtTime(startF * 0.55, time + 0.02);

    bGain.gain.setValueAtTime(0.0001, time);
    bGain.gain.linearRampToValueAtTime(gainScale * 0.45, time + 0.0015);
    bGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.032);

    body.connect(bGain);
    bGain.connect(this.masterGain);
    body.start(time);
    body.stop(time + 0.038);
  }

  _playRim(type, gainScale, time) {
    const ctx = this.audioCtx;
    const freq = 1280 * this._pitchFactor(type);

    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(type === 'strong' ? 1900 : 1200, time);

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.0001, time);
    nGain.gain.linearRampToValueAtTime(gainScale * 0.65, time + 0.001);
    nGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.026);

    noise.connect(hp);
    hp.connect(nGain);
    nGain.connect(this.masterGain);
    noise.start(time);
    noise.stop(time + 0.03);

    const osc = ctx.createOscillator();
    const oGain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, time);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.62, time + 0.018);

    oGain.gain.setValueAtTime(0.0001, time);
    oGain.gain.linearRampToValueAtTime(gainScale * 0.6, time + 0.0015);
    oGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.04);

    osc.connect(oGain);
    oGain.connect(this.masterGain);
    osc.start(time);
    osc.stop(time + 0.045);
  }

  _playCowbell(type, gainScale, time) {
    const ctx = this.audioCtx;
    const pf = type === 'strong' ? 1.16 : type === 'medium' ? 1.06 : type === 'normal' ? 1.0 : 0.88;
    const freqs = [545 * pf, 815 * pf];

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(920 * pf, time);
    bp.Q.value = 2.6;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(gainScale * 0.72, time + 0.002);
    env.gain.exponentialRampToValueAtTime(0.0001, time + (type === 'strong' ? 0.11 : 0.075));

    bp.connect(env);
    env.connect(this.masterGain);

    freqs.forEach((f) => {
      const osc = ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.setValueAtTime(f, time);
      osc.connect(bp);
      osc.start(time);
      osc.stop(time + 0.12);
    });
  }

  _playHiHat(type, gainScale, time) {
    const ctx = this.audioCtx;
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(type === 'strong' ? 6200 : 7600, time);

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(type === 'strong' ? 9200 : 10500, time);
    bp.Q.value = 1.4;

    const decay = type === 'strong' ? 0.085 : type === 'medium' ? 0.055 : 0.036;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(gainScale * 0.85, time + 0.0015);
    env.gain.exponentialRampToValueAtTime(0.0001, time + decay);

    noise.connect(hp);
    hp.connect(bp);
    bp.connect(env);
    env.connect(this.masterGain);
    noise.start(time);
    noise.stop(time + decay + 0.01);
  }

  _playClave(type, gainScale, time) {
    const ctx = this.audioCtx;
    const freq = 2250 * (type === 'strong' ? 1.15 : type === 'medium' ? 1.06 : type === 'normal' ? 1.0 : 0.86);

    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, time);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.94, time + 0.03);

    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(gainScale * 0.78, time + 0.0015);
    env.gain.exponentialRampToValueAtTime(0.0001, time + 0.038);

    osc.connect(env);
    env.connect(this.masterGain);
    osc.start(time);
    osc.stop(time + 0.045);
  }

  _playThump(type, gainScale, time) {
    const ctx = this.audioCtx;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = 'sine';

    const startF = type === 'strong' ? 165 : type === 'medium' ? 140 : type === 'normal' ? 120 : 210;
    const endF = type === 'sub' ? 95 : 46;
    osc.frequency.setValueAtTime(startF, time);
    osc.frequency.exponentialRampToValueAtTime(endF, time + 0.055);

    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(gainScale * 0.95, time + 0.003);
    env.gain.exponentialRampToValueAtTime(0.0001, time + 0.095);

    osc.connect(env);
    env.connect(this.masterGain);
    osc.start(time);
    osc.stop(time + 0.105);
  }
}
