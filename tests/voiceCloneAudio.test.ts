import { describe, expect, it } from 'vitest';

import {
  CLONE_MAX_CLIP_SEC,
  CLONE_TARGET_SAMPLE_RATE,
  MAX_CLONE_UPLOAD_BYTES,
  analyzeCloneClipQuality,
  clampClipRange,
  computeWaveformPeaks,
  downmixToMono,
  encodeMonoWav,
  estimateCloneWavBytes,
  findBestSpeechWindow,
  formatClipTime,
  generateVoiceSignatureBars,
  isSupportedCloneMediaFile,
  isVideoCloneMediaFile,
  normalizePeak,
  resampleLinear,
} from '../src/lib/voiceCloneAudio.ts';

describe('voiceCloneAudio', () => {
  it('accepts both audio and video file formats for voice cloning', () => {
    expect(isSupportedCloneMediaFile({ name: 'clip.mp3', type: 'audio/mpeg' })).toBe(true);
    expect(isSupportedCloneMediaFile({ name: 'clip.wav' })).toBe(true);
    expect(isSupportedCloneMediaFile({ name: 'clip.mp4', type: 'video/mp4' })).toBe(true);
    expect(isSupportedCloneMediaFile({ name: 'screen.mov' })).toBe(true);
    expect(isSupportedCloneMediaFile({ name: 'recording.webm', type: 'video/webm' })).toBe(true);
    expect(isSupportedCloneMediaFile({ name: 'readme.txt', type: 'text/plain' })).toBe(false);

    expect(isVideoCloneMediaFile({ name: 'clip.mp4', type: 'video/mp4' })).toBe(true);
    expect(isVideoCloneMediaFile({ name: 'clip.mov' })).toBe(true);
    expect(isVideoCloneMediaFile({ name: 'clip.mp3', type: 'audio/mpeg' })).toBe(false);
  });

  it('downmixes stereo channels to mono accurately', () => {
    const left = new Float32Array([0.5, -0.5, 1.0]);
    const right = new Float32Array([0.1, 0.5, 0.0]);
    const mono = downmixToMono([left, right]);
    expect(Array.from(mono).map((v) => Number(v.toFixed(3)))).toEqual([0.3, 0, 0.5]);
  });

  it('computes normalized waveform peaks in [0, 1]', () => {
    const samples = new Float32Array([0, 0, 0.5, -0.5, 1, -1, 0.25, -0.25]);
    const peaks = computeWaveformPeaks(samples, 4);
    expect(peaks).toHaveLength(4);
    expect(peaks[0]).toBe(0);
    expect(peaks[2]).toBe(1);
    expect(peaks[1]).toBeGreaterThan(peaks[3]);
  });

  it('automatically selects the active speech segment and skips long silence', () => {
    const sr = 1000;
    const totalSec = 60;
    const samples = new Float32Array(sr * totalSec);
    // Steady clean speech from 25s to 45s (20s duration)
    for (let i = 25 * sr; i < 45 * sr; i++) {
      samples[i] = 0.4 * Math.sin((2 * Math.PI * 220 * i) / sr);
    }

    const best = findBestSpeechWindow(samples, sr, { preferredDurationSec: 20 });
    expect(best.startSec).toBeGreaterThanOrEqual(24);
    expect(best.startSec).toBeLessThanOrEqual(26);
    expect(best.endSec - best.startSec).toBeCloseTo(20, 1);
  });

  it('prefers steady clean speech over heavily clipped segments', () => {
    const sr = 1000;
    const samples = new Float32Array(sr * 50);
    // Loud clipped noise from 0s to 20s
    for (let i = 0; i < 20 * sr; i++) {
      samples[i] = i % 2 === 0 ? 1.0 : -1.0;
    }
    // Clean unclipped speech from 25s to 45s
    for (let i = 25 * sr; i < 45 * sr; i++) {
      samples[i] = 0.5 * Math.sin((2 * Math.PI * 180 * i) / sr);
    }

    const best = findBestSpeechWindow(samples, sr, { preferredDurationSec: 20 });
    expect(best.startSec).toBeGreaterThanOrEqual(24);
    expect(best.endSec).toBeLessThanOrEqual(46);
  });

  it('keeps short recordings intact without over-trimming', () => {
    const sr = 1000;
    const samples = new Float32Array(sr * 8).fill(0.3);
    const best = findBestSpeechWindow(samples, sr);
    expect(best).toEqual({ endSec: 8, startSec: 0 });
  });

  it('resamples linearly to target sample rate', () => {
    const input = new Float32Array(48_000);
    for (let i = 0; i < input.length; i++) input[i] = Math.sin((2 * Math.PI * 440 * i) / 48_000);
    const out = resampleLinear(input, 48_000, 24_000);
    expect(out.length).toBe(24_000);
    expect(Math.abs(out[100] - input[200])).toBeLessThan(0.01);
  });

  it('normalizes quiet audio gently without blowing up silence', () => {
    const quiet = new Float32Array([0.1, -0.2, 0.15]);
    const boosted = normalizePeak(quiet, 0.89);
    // Capped at 4x (+12 dB), so max abs 0.2 -> 0.8
    expect(Math.max(...Array.from(boosted, Math.abs))).toBeCloseTo(0.8, 3);

    const silent = new Float32Array([0.001, -0.002, 0.0005]);
    const unchanged = normalizePeak(silent, 0.89);
    expect(Array.from(unchanged)).toEqual(Array.from(silent));
  });

  it('encodes valid 16-bit mono RIFF/WAVE header and stays under 3 MB at max 60s', () => {
    const samples = new Float32Array([0, 0.5, -0.5, 1, -1]);
    const wav = encodeMonoWav(samples, CLONE_TARGET_SAMPLE_RATE);
    const view = new DataView(wav.buffer);

    expect(String.fromCharCode(...wav.slice(0, 4))).toBe('RIFF');
    expect(String.fromCharCode(...wav.slice(8, 12))).toBe('WAVE');
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(CLONE_TARGET_SAMPLE_RATE);
    expect(view.getUint16(34, true)).toBe(16); // 16-bit
    expect(view.getUint32(40, true)).toBe(samples.length * 2);
    expect(wav.byteLength).toBe(44 + samples.length * 2);

    const maxBytes = estimateCloneWavBytes(CLONE_MAX_CLIP_SEC);
    expect(maxBytes).toBeLessThan(MAX_CLONE_UPLOAD_BYTES);
  });

  it('clamps clip ranges within valid duration and max span', () => {
    expect(clampClipRange({ endSec: 95, startSec: 10 }, 120)).toEqual({ endSec: 70, startSec: 10 });
    expect(clampClipRange({ endSec: 11, startSec: 10 }, 30)).toEqual({ endSec: 12, startSec: 10 });
    expect(formatClipTime(65.4)).toBe('1:05.4');
    expect(formatClipTime(4.2)).toBe('0:04.2');
  });

  it('analyzes clean vs clipped speech quality accurately', () => {
    const sr = 1000;
    const clean = new Float32Array(sr * 20);
    for (let i = 0; i < clean.length; i++) {
      // Natural speech cadence: 1.5s active, 0.25s breath pause
      const inPause = i % 1750 > 1500;
      clean[i] = inPause ? 0.004 * Math.sin(i) : 0.45 * Math.sin((2 * Math.PI * 210 * i) / sr);
    }
    const cleanMetrics = analyzeCloneClipQuality(clean, sr, { endSec: 20, startSec: 0 });
    expect(cleanMetrics.activeGrade).toBe('good');
    expect(cleanMetrics.snrGrade).toBe('good');
    expect(cleanMetrics.peakGrade).toBe('good');
    expect(cleanMetrics.durationGrade).toBe('good');
    expect(cleanMetrics.overall).toBe('good');
    expect(cleanMetrics.clippedFrames).toBe(0);
    expect(cleanMetrics.peakDbfs).toBeLessThan(0);

    const clipped = new Float32Array(sr * 6);
    for (let i = 0; i < clipped.length; i++) clipped[i] = i % 2 === 0 ? 1.0 : -1.0;
    const badMetrics = analyzeCloneClipQuality(clipped, sr, { endSec: 6, startSec: 0 });
    expect(badMetrics.clippedFrames).toBeGreaterThan(0);
    expect(badMetrics.peakGrade).toBe('poor');
    expect(badMetrics.overall).toBe('poor');
  });

  it('generates deterministic voice signature waveform bars', () => {
    const a = generateVoiceSignatureBars('voc_123', 14);
    const b = generateVoiceSignatureBars('voc_123', 14);
    const c = generateVoiceSignatureBars('voc_456', 14);
    expect(a).toHaveLength(14);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    for (const v of a) {
      expect(v).toBeGreaterThanOrEqual(0.22);
      expect(v).toBeLessThanOrEqual(0.95);
    }
  });
});
