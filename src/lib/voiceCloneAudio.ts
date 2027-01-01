/**
 * Client-side voice-cloning media preparation:
 * - Decodes local audio AND video files (`mp4 / mov / webm / mp3 / wav / m4a / ogg / flac / aac`)
 *   directly in the browser via Web Audio (`AudioContext.decodeAudioData`) with zero external WASM.
 * - Computes waveform envelopes and automatically picks the cleanest ~20s speech segment.
 * - Exports trimmed 24 kHz 16-bit mono PCM WAV (48 KB/s -> 60s = 2.88 MB, always under Cloud's 3 MB cap).
 */

export const CLONE_TARGET_SAMPLE_RATE = 24_000;
export const CLONE_MIN_RECOMMENDED_SEC = 10;
export const CLONE_HARD_MIN_SEC = 2;
export const CLONE_MAX_CLIP_SEC = 60;
export const CLONE_DEFAULT_WINDOW_SEC = 20;
export const MAX_CLONE_SOURCE_BYTES = 200 * 1024 * 1024;
export const MAX_CLONE_UPLOAD_BYTES = 3 * 1024 * 1024;

export const CLONE_AUDIO_EXTS = new Set(['aac', 'flac', 'm4a', 'mp3', 'ogg', 'opus', 'wav']);
export const CLONE_VIDEO_EXTS = new Set(['m4v', 'mkv', 'mov', 'mp4', 'webm']);
export const CLONE_MEDIA_ACCEPT =
  '.mp3,.wav,.m4a,.ogg,.aac,.flac,.opus,.mp4,.mov,.webm,.m4v,.mkv,audio/*,video/*';

export interface ClipRange {
  endSec: number;
  startSec: number;
}

export type SignalGrade = 'good' | 'poor' | 'warn';

export interface CloneClipQuality {
  activeGrade: SignalGrade;
  /** Proportion of frames in `[range.startSec, range.endSec]` with active vocal energy (0..1). */
  activeRatio: number;
  /** Count of 250ms frames that hit full-scale clipping (>= 0.98). */
  clippedFrames: number;
  durationGrade: SignalGrade;
  durationSec: number;
  overall: SignalGrade;
  /** Peak sample amplitude in dBFS (clamped to `[-60, 0]`). */
  peakDbfs: number;
  peakGrade: SignalGrade;
  /** Estimated signal-to-noise ratio in dB (clamped to `[0, 60]`). */
  snrDb: number;
  snrGrade: SignalGrade;
}

export interface DecodedCloneAudio {
  buffer: AudioBuffer;
  durationSec: number;
  fileName: string;
  isVideo: boolean;
  monoSamples: Float32Array;
  peaks: number[];
  recommendedRange: ClipRange;
  sampleRate: number;
  sourceKind: 'audio' | 'mic' | 'video';
}

const extensionOf = (name: string): string => {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
};

export function isVideoCloneMediaFile(file: { name: string; type?: string }): boolean {
  const ext = extensionOf(file.name);
  if (file.type?.toLowerCase().startsWith('video/')) return true;
  return CLONE_VIDEO_EXTS.has(ext);
}

export function isSupportedCloneMediaFile(file: { name: string; type?: string }): boolean {
  const type = file.type?.toLowerCase() ?? '';
  if (type.startsWith('audio/') || type.startsWith('video/')) return true;
  const ext = extensionOf(file.name);
  return CLONE_AUDIO_EXTS.has(ext) || CLONE_VIDEO_EXTS.has(ext);
}

/** Downmix multi-channel PCM buffers into a single mono Float32Array. */
export function downmixToMono(channels: readonly Float32Array[]): Float32Array {
  if (channels.length === 0) return new Float32Array(0);
  if (channels.length === 1) return new Float32Array(channels[0]);
  const length = channels[0].length;
  const mono = new Float32Array(length);
  const scale = 1 / channels.length;
  for (let i = 0; i < length; i++) {
    let sum = 0;
    for (let ch = 0; ch < channels.length; ch++) sum += channels[ch][i] ?? 0;
    mono[i] = sum * scale;
  }
  return mono;
}

/** Computes `bins` normalized waveform bar heights in `[0, 1]` using an RMS/peak blend. */
export function computeWaveformPeaks(samples: Float32Array, bins: number): number[] {
  if (bins <= 0 || samples.length === 0) return [];
  const raw = new Float32Array(bins);
  const step = samples.length / bins;
  let maxVal = 0;
  for (let b = 0; b < bins; b++) {
    const start = Math.floor(b * step);
    const end = Math.max(start + 1, Math.min(samples.length, Math.floor((b + 1) * step)));
    let sumSq = 0;
    let peak = 0;
    for (let i = start; i < end; i++) {
      const a = Math.abs(samples[i]);
      if (a > peak) peak = a;
      sumSq += a * a;
    }
    const rms = Math.sqrt(sumSq / (end - start));
    const blended = rms * 0.65 + peak * 0.35;
    raw[b] = blended;
    if (blended > maxVal) maxVal = blended;
  }
  if (maxVal <= 1e-6) return Array.from({ length: bins }, () => 0);
  return Array.from(raw, (v) => Math.min(1, v / maxVal));
}

/**
 * Picks the cleanest continuous speech window (default ~20s) by favoring active, consistent
 * vocal energy while skipping leading/trailing silence and penalizing clipped segments.
 */
export function findBestSpeechWindow(
  samples: Float32Array,
  sampleRate: number,
  opts: { maxDurationSec?: number; preferredDurationSec?: number } = {},
): ClipRange {
  if (samples.length === 0 || sampleRate <= 0) return { endSec: 0, startSec: 0 };
  const durationSec = samples.length / sampleRate;
  const maxDurationSec = Math.min(durationSec, opts.maxDurationSec ?? CLONE_MAX_CLIP_SEC);
  const preferredDurationSec = Math.min(
    maxDurationSec,
    opts.preferredDurationSec ?? CLONE_DEFAULT_WINDOW_SEC,
  );

  if (durationSec <= CLONE_MIN_RECOMMENDED_SEC) {
    return { endSec: durationSec, startSec: 0 };
  }

  const frameSec = 0.25;
  const frameLen = Math.max(1, Math.round(sampleRate * frameSec));
  const frameCount = Math.max(1, Math.floor(samples.length / frameLen));
  const frameRms = new Float32Array(frameCount);
  const framePeak = new Float32Array(frameCount);
  let maxRms = 0;

  for (let f = 0; f < frameCount; f++) {
    const start = f * frameLen;
    const end = Math.min(samples.length, start + frameLen);
    let sumSq = 0;
    let peak = 0;
    for (let i = start; i < end; i++) {
      const a = Math.abs(samples[i]);
      if (a > peak) peak = a;
      sumSq += a * a;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, end - start));
    frameRms[f] = rms;
    framePeak[f] = peak;
    if (rms > maxRms) maxRms = rms;
  }

  if (maxRms < 1e-4) {
    return { endSec: preferredDurationSec, startSec: 0 };
  }

  const sortedRms = Array.from(frameRms).sort((a, b) => a - b);
  const noiseFloor = sortedRms[Math.floor(sortedRms.length * 0.15)] ?? 0;
  const activeThreshold = Math.max(noiseFloor * 2.2, maxRms * 0.14, 0.008);

  // If the whole clip already fits near the preferred length, trim only pure leading/trailing silence
  // while keeping at least the recommended minimum duration.
  if (durationSec <= preferredDurationSec + 1) {
    let firstActive = 0;
    while (firstActive < frameCount && frameRms[firstActive] < activeThreshold) firstActive++;
    let lastActive = frameCount - 1;
    while (lastActive > firstActive && frameRms[lastActive] < activeThreshold) lastActive--;

    let startSec = Math.max(0, firstActive * frameSec - 0.25);
    let endSec = Math.min(durationSec, (lastActive + 1) * frameSec + 0.25);
    if (endSec - startSec < CLONE_MIN_RECOMMENDED_SEC) {
      const center = (startSec + endSec) / 2;
      startSec = Math.max(0, Math.min(durationSec - CLONE_MIN_RECOMMENDED_SEC, center - CLONE_MIN_RECOMMENDED_SEC / 2));
      endSec = Math.min(durationSec, startSec + CLONE_MIN_RECOMMENDED_SEC);
    }
    return { endSec: Math.min(durationSec, startSec + maxDurationSec, endSec), startSec };
  }

  const windowFrames = Math.max(1, Math.min(frameCount, Math.round(preferredDurationSec / frameSec)));
  let bestScore = -Infinity;
  let bestStartFrame = 0;

  for (let start = 0; start <= frameCount - windowFrames; start++) {
    let activeCount = 0;
    let clippedCount = 0;
    let activeSum = 0;
    let activeSumSq = 0;
    for (let j = 0; j < windowFrames; j++) {
      const rms = frameRms[start + j];
      if (rms >= activeThreshold) {
        activeCount++;
        activeSum += rms;
        activeSumSq += rms * rms;
      }
      if (framePeak[start + j] >= 0.98) clippedCount++;
    }
    const activeRatio = activeCount / windowFrames;
    const clippedRatio = clippedCount / windowFrames;
    let consistency = 0;
    if (activeCount > 0) {
      const mean = activeSum / activeCount;
      const variance = Math.max(0, activeSumSq / activeCount - mean * mean);
      const cv = mean > 0 ? Math.sqrt(variance) / mean : 1;
      consistency = 1 / (1 + cv);
    }
    const score = activeRatio * (0.65 + 0.35 * consistency) - clippedRatio * 0.35;
    if (score > bestScore) {
      bestScore = score;
      bestStartFrame = start;
    }
  }

  const startSec = bestStartFrame * frameSec;
  const endSec = Math.min(durationSec, startSec + preferredDurationSec);
  return { endSec, startSec };
}

/** Pure-JS linear resampler used as a deterministic fallback when OfflineAudioContext is unavailable. */
export function resampleLinear(samples: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (samples.length === 0 || fromRate <= 0 || toRate <= 0) return new Float32Array(0);
  if (fromRate === toRate) return new Float32Array(samples);
  const ratio = fromRate / toRate;
  const outLength = Math.max(1, Math.round(samples.length / ratio));
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = samples[idx] ?? 0;
    const s1 = samples[Math.min(samples.length - 1, idx + 1)] ?? s0;
    out[i] = s0 + (s1 - s0) * frac;
  }
  return out;
}

/**
 * Gently normalizes peaks toward `targetPeak` (-1 dBFS) while capping boost at +12 dB
 * so low-level silence or noise floors are never blown up.
 */
export function normalizePeak(samples: Float32Array, targetPeak = 0.89): Float32Array {
  if (samples.length === 0) return new Float32Array(0);
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]);
    if (a > peak) peak = a;
  }
  if (peak < 0.005) return new Float32Array(samples);
  const gain = Math.min(4, targetPeak / peak);
  if (Math.abs(gain - 1) < 0.02) return new Float32Array(samples);
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    out[i] = Math.max(-1, Math.min(1, samples[i] * gain));
  }
  return out;
}

/** Encodes mono Float32 PCM (`[-1, 1]`) as a standard 16-bit signed little-endian RIFF/WAVE file. */
export function encodeMonoWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const dataBytes = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM linear quantization
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff), true);
    offset += 2;
  }

  return new Uint8Array(buffer);
}

export function estimateCloneWavBytes(durationSec: number, sampleRate = CLONE_TARGET_SAMPLE_RATE): number {
  const safeDuration = Math.max(0, Math.min(CLONE_MAX_CLIP_SEC, durationSec));
  return Math.ceil(safeDuration * sampleRate) * 2 + 44;
}

export function formatClipTime(seconds: number): string {
  const safe = Math.max(0, seconds);
  const mins = Math.floor(safe / 60);
  const secs = safe - mins * 60;
  return `${mins}:${secs.toFixed(1).padStart(4, '0')}`;
}

export function clampClipRange(range: ClipRange, durationSec: number): ClipRange {
  if (durationSec <= 0) return { endSec: 0, startSec: 0 };
  const minSpan = Math.min(CLONE_HARD_MIN_SEC, durationSec);
  const maxSpan = Math.min(CLONE_MAX_CLIP_SEC, durationSec);
  let startSec = Math.max(0, Math.min(durationSec - minSpan, range.startSec));
  let endSec = Math.max(startSec + minSpan, Math.min(durationSec, range.endSec));
  if (endSec - startSec > maxSpan) endSec = startSec + maxSpan;
  if (endSec > durationSec) {
    endSec = durationSec;
    startSec = Math.max(0, endSec - maxSpan);
  }
  return { endSec, startSec };
}

const getAudioContextCtor = (): (new () => AudioContext) | null => {
  const g = globalThis as unknown as { AudioContext?: new () => AudioContext; webkitAudioContext?: new () => AudioContext };
  return g.AudioContext ?? g.webkitAudioContext ?? null;
};

/**
 * Analyzes real WebAudio signal quality inside `[range.startSec, range.endSec]` so the trimmer
 * can report honest speech density, estimated SNR, peak/clipping headroom, and duration health.
 */
export function analyzeCloneClipQuality(
  samples: Float32Array,
  sampleRate: number,
  range: ClipRange,
  minRecommendedSec = CLONE_MIN_RECOMMENDED_SEC,
): CloneClipQuality {
  const safeRate = Math.max(1, sampleRate);
  const totalSec = samples.length / safeRate;
  const clamped = clampClipRange(range, totalSec);
  const durationSec = Math.max(0, clamped.endSec - clamped.startSec);

  const startIdx = Math.max(0, Math.min(samples.length, Math.floor(clamped.startSec * safeRate)));
  const endIdx = Math.max(startIdx, Math.min(samples.length, Math.ceil(clamped.endSec * safeRate)));
  const sliceLen = endIdx - startIdx;

  const durationGrade: SignalGrade =
    durationSec + 0.05 >= minRecommendedSec && durationSec <= 45
      ? 'good'
      : durationSec >= 5
        ? 'warn'
        : 'poor';

  if (sliceLen <= 0) {
    return {
      activeGrade: 'poor',
      activeRatio: 0,
      clippedFrames: 0,
      durationGrade: 'poor',
      durationSec: 0,
      overall: 'poor',
      peakDbfs: -60,
      peakGrade: 'poor',
      snrDb: 0,
      snrGrade: 'poor',
    };
  }

  const frameLen = Math.max(1, Math.round(safeRate * 0.25));
  const frameCount = Math.max(1, Math.ceil(sliceLen / frameLen));
  const frameRms = new Float32Array(frameCount);
  let overallPeak = 0;
  let clippedFrames = 0;

  for (let f = 0; f < frameCount; f++) {
    const fStart = startIdx + f * frameLen;
    const fEnd = Math.min(endIdx, fStart + frameLen);
    let sumSq = 0;
    let peak = 0;
    for (let i = fStart; i < fEnd; i++) {
      const a = Math.abs(samples[i]);
      if (a > peak) peak = a;
      sumSq += a * a;
    }
    if (peak > overallPeak) overallPeak = peak;
    if (peak >= 0.98) clippedFrames++;
    frameRms[f] = Math.sqrt(sumSq / Math.max(1, fEnd - fStart));
  }

  const sortedRms = Array.from(frameRms).sort((a, b) => a - b);
  const maxRms = sortedRms[sortedRms.length - 1] ?? 0;
  const noiseFloor = sortedRms[Math.floor(sortedRms.length * 0.12)] ?? 0;
  const speechLevel = sortedRms[Math.floor(sortedRms.length * 0.8)] ?? maxRms;

  const activeThreshold = Math.max(noiseFloor * 2.1, maxRms * 0.14, 0.008);
  let activeFrames = 0;
  for (let f = 0; f < frameCount; f++) {
    if (frameRms[f] >= activeThreshold) activeFrames++;
  }
  const activeRatio = activeFrames / frameCount;

  // When audio has zero silence gaps (continuous steady speech across all frames), `noiseFloor`
  // approximates speech level itself; treat very low absolute floor or high steady speech cleanly.
  const floorForSnr =
    activeRatio >= 0.92 && noiseFloor > 0.015 ? Math.min(noiseFloor, 0.012) : Math.max(noiseFloor, 1e-4);
  const rawSnrDb = speechLevel > 1e-4 ? 20 * Math.log10(Math.max(1, speechLevel / floorForSnr)) : 0;
  const snrDb = Math.max(0, Math.min(60, Math.round(rawSnrDb)));

  const peakDbfs = overallPeak > 1e-5 ? Math.max(-60, Math.min(0, 20 * Math.log10(overallPeak))) : -60;

  const activeGrade: SignalGrade = activeRatio >= 0.55 ? 'good' : activeRatio >= 0.3 ? 'warn' : 'poor';
  const snrGrade: SignalGrade = snrDb >= 18 ? 'good' : snrDb >= 10 ? 'warn' : 'poor';
  const peakGrade: SignalGrade =
    clippedFrames === 0 && peakDbfs >= -24
      ? 'good'
      : clippedFrames <= 2 && peakDbfs >= -34
        ? 'warn'
        : 'poor';

  const grades: SignalGrade[] = [activeGrade, snrGrade, peakGrade, durationGrade];
  const overall: SignalGrade = grades.includes('poor') ? 'poor' : grades.includes('warn') ? 'warn' : 'good';

  return {
    activeGrade,
    activeRatio,
    clippedFrames,
    durationGrade,
    durationSec,
    overall,
    peakDbfs: Math.round(peakDbfs * 10) / 10,
    peakGrade,
    snrDb,
    snrGrade,
  };
}

/** Deterministic mini-waveform signature bars in `[0.22, 0.95]` derived from a voice id/name. */
export function generateVoiceSignatureBars(seed: string, count = 14): number[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const bars: number[] = [];
  for (let i = 0; i < count; i++) {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    const raw = ((h >>> 0) % 1000) / 1000;
    const envelope = Math.sin(((i + 0.6) / (count + 0.2)) * Math.PI);
    bars.push(Math.max(0.22, Math.min(0.95, 0.22 + raw * 0.52 + envelope * 0.24)));
  }
  return bars;
}

/** Decodes a local audio or video file into an AudioBuffer with waveform peaks and an auto-selected clip. */
export async function decodeCloneMediaFile(
  file: File,
  bins = 96,
  opts: { sourceKind?: 'audio' | 'mic' | 'video' } = {},
): Promise<DecodedCloneAudio> {
  const AudioCtx = getAudioContextCtor();
  if (!AudioCtx) throw new Error('Web Audio API is not available in this browser');
  const raw = await file.arrayBuffer();
  const ctx = new AudioCtx();
  try {
    const buffer = await ctx.decodeAudioData(raw.slice(0));
    if (!buffer || buffer.duration <= 0 || buffer.length === 0) {
      throw new Error('No audio track found in the selected file');
    }
    const channels: Float32Array[] = [];
    for (let ch = 0; ch < buffer.numberOfChannels; ch++) channels.push(buffer.getChannelData(ch));
    const mono = downmixToMono(channels);
    const peaks = computeWaveformPeaks(mono, bins);
    const recommendedRange = findBestSpeechWindow(mono, buffer.sampleRate);
    const isVideo = opts.sourceKind === 'mic' ? false : isVideoCloneMediaFile(file);
    return {
      buffer,
      durationSec: buffer.duration,
      fileName: file.name,
      isVideo,
      monoSamples: mono,
      peaks,
      recommendedRange,
      sampleRate: buffer.sampleRate,
      sourceKind: opts.sourceKind ?? (isVideo ? 'video' : 'audio'),
    };
  } finally {
    await ctx.close().catch(() => {});
  }
}

/** Slices `[startSec, endSec]` from `buffer`, resamples to 24 kHz mono, and encodes a ≤ 3 MB WAV Blob. */
export async function exportTrimmedCloneWav(
  buffer: AudioBuffer,
  range: ClipRange,
  opts: { fileName?: string; normalize?: boolean; sampleRate?: number } = {},
): Promise<{ blob: Blob; bytes: number; durationSec: number; fileName: string }> {
  const targetRate = opts.sampleRate ?? CLONE_TARGET_SAMPLE_RATE;
  const clamped = clampClipRange(range, buffer.duration);
  const durationSec = clamped.endSec - clamped.startSec;

  const startSample = Math.max(0, Math.floor(clamped.startSec * buffer.sampleRate));
  const endSample = Math.min(buffer.length, Math.ceil(clamped.endSec * buffer.sampleRate));
  const frameCount = Math.max(1, endSample - startSample);

  const slicedChannels: Float32Array[] = [];
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    slicedChannels.push(buffer.getChannelData(ch).slice(startSample, startSample + frameCount));
  }
  const slicedMono = downmixToMono(slicedChannels);

  let resampled: Float32Array;
  const OfflineCtx = (globalThis as unknown as { OfflineAudioContext?: typeof OfflineAudioContext }).OfflineAudioContext;
  if (OfflineCtx && buffer.sampleRate !== targetRate) {
    try {
      const targetFrames = Math.max(1, Math.round((frameCount / buffer.sampleRate) * targetRate));
      const offline = new OfflineCtx(1, targetFrames, targetRate);
      const segment = offline.createBuffer(1, frameCount, buffer.sampleRate);
      segment.copyToChannel(slicedMono, 0);
      const src = offline.createBufferSource();
      src.buffer = segment;
      src.connect(offline.destination);
      src.start(0);
      const rendered = await offline.startRendering();
      resampled = new Float32Array(rendered.getChannelData(0));
    } catch {
      resampled = resampleLinear(slicedMono, buffer.sampleRate, targetRate);
    }
  } else {
    resampled = resampleLinear(slicedMono, buffer.sampleRate, targetRate);
  }

  const processed = opts.normalize === false ? resampled : normalizePeak(resampled);
  const wavBytes = encodeMonoWav(processed, targetRate);
  const baseName = (opts.fileName ?? 'voice-sample').replace(/\.[^.]+$/, '') || 'voice-sample';
  const copy = new Uint8Array(wavBytes.byteLength);
  copy.set(wavBytes);
  return {
    blob: new Blob([copy], { type: 'audio/wav' }),
    bytes: wavBytes.byteLength,
    durationSec,
    fileName: `${baseName}.wav`,
  };
}
