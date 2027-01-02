import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { Controller } from '../src/core/controller.ts';
import {
  countSpeechCharacters,
  estimateSpeechCost,
  estimateVoiceCloneCost,
  formatRatePer1kCharsUsd,
  formatSpeechUsd,
  MINIMAX_VOICE_CLONE_FEE_USD,
  QWEN3_VOICE_CLONE_FEE_USD,
  ttsRatePerMillionCharsUsd,
  voiceCloneFixedFeeUsd,
} from '../src/lib/voiceCost.ts';
import { voiceSetupMode } from '../src/ui/components/TopBar.tsx';
import { setLang } from '../src/ui/i18n.ts';
import { PackDraft } from '../src/ui/packDraft.ts';
import { pickQuickTouchSampleLines, resolveBoundVoice } from '../src/ui/voiceGuidance.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

describe('voiceCost pricing & formatting', () => {
  it('returns exact LobeHub Cloud fixed clone fees across engines', () => {
    expect(voiceCloneFixedFeeUsd('qwen3-tts-1.7b')).toBe(QWEN3_VOICE_CLONE_FEE_USD);
    expect(voiceCloneFixedFeeUsd('qwen/qwen3-tts-1.7b')).toBe(QWEN3_VOICE_CLONE_FEE_USD);
    expect(voiceCloneFixedFeeUsd('speech-2.8-turbo')).toBe(MINIMAX_VOICE_CLONE_FEE_USD);
    expect(voiceCloneFixedFeeUsd('s2.1-pro')).toBe(0);
    expect(voiceCloneFixedFeeUsd('eleven_v4')).toBe(0);
  });

  it('weights Han characters as 2 for MiniMax and 1 for other models', () => {
    expect(countSpeechCharacters('你好hi', 'speech-2.8-turbo')).toBe(6);
    expect(countSpeechCharacters('你好hi', 'qwen3-tts-1.7b')).toBe(4);
    expect(countSpeechCharacters('你好hi', 's2.1-pro')).toBe(4);
    expect(countSpeechCharacters('   ', 'qwen3-tts-1.7b')).toBe(0);
  });

  it('prefers live LobeHub pricing over fallback rates when available', () => {
    const live = {
      'qwen3-tts-1.7b': {
        currency: 'USD',
        units: [{ name: 'textInput', rate: 80, strategy: 'fixed', unit: 'millionCharacters' }],
      },
    };
    expect(ttsRatePerMillionCharsUsd('qwen3-tts-1.7b')).toBe(60);
    expect(ttsRatePerMillionCharsUsd('qwen3-tts-1.7b', live)).toBe(80);
    expect(ttsRatePerMillionCharsUsd('speech-2.8-turbo')).toBe(69.6);
    expect(ttsRatePerMillionCharsUsd('s2.1-pro')).toBe(17.4);
    expect(ttsRatePerMillionCharsUsd('eleven_v4')).toBe(92.8);
  });

  it('estimates single-line, batch, and clone costs accurately', () => {
    const lineEst = estimateSpeechCost('你的手好暖，摸头最舒服了。', { model: 'qwen3-tts-1.7b', provider: 'lobehub' });
    expect(lineEst?.chars).toBe(13);
    expect(lineEst?.usd).toBeCloseTo((13 / 1_000_000) * 60, 8);
    expect(formatSpeechUsd(lineEst!.usd)).toBe('$0.0008');

    const cloneQwen = estimateVoiceCloneCost('qwen3-tts-1.7b');
    expect(cloneQwen.cloneFeeUsd).toBe(0.99);
    expect(cloneQwen.totalUsd).toBe(0.99);

    const cloneFish = estimateVoiceCloneCost('s2.1-pro', '你好世界');
    expect(cloneFish.cloneFeeUsd).toBe(0);
    expect(cloneFish.previewUsd).toBeGreaterThan(0);
    expect(cloneFish.totalUsd).toBeCloseTo(cloneFish.previewUsd, 10);
  });

  it('formats tiny per-line USD and per-1K-char rates cleanly', () => {
    expect(formatSpeechUsd(0)).toBe('$0');
    expect(formatSpeechUsd(0.00005)).toBe('< $0.0001');
    expect(formatSpeechUsd(0.0045)).toBe('$0.0045');
    expect(formatSpeechUsd(0.036)).toBe('$0.036');
    expect(formatSpeechUsd(0.99)).toBe('$0.99');
    expect(formatSpeechUsd(1.74)).toBe('$1.74');

    expect(formatRatePer1kCharsUsd(60)).toBe('$0.06');
    expect(formatRatePer1kCharsUsd(69.6)).toBe('$0.07');
    expect(formatRatePer1kCharsUsd(17.4)).toBe('$0.017');
    expect(formatRatePer1kCharsUsd(92.8)).toBe('$0.093');
  });
});

describe('bound voice setup mode & quick touch line guidance', () => {
  it('switches TopBar voice setup modal to bound mode when a cloned/custom voice is active', () => {
    setLang('zh');
    const customSpeech = {
      credit: '语音由 AI 声音克隆合成（Qwen3-TTS：阿无）',
      model: 'qwen3-tts-1.7b',
      provider: 'lobehub',
      voice: 'qwen3_awu_001',
    };
    expect(resolveBoundVoice(null, customSpeech)).toEqual({ custom: true, label: '阿无', preset: null });
    expect(resolveBoundVoice(null, { credit: 'AI cloned voice (Qwen3-TTS: Awu)', voice: 'qwen3_awu_001' })).toEqual({
      custom: true,
      label: 'Awu',
      preset: null,
    });
    expect(voiceSetupMode(null, customSpeech)).toBe('bound');

    // Generic presets or empty speech stay on the default voice-pack setup flow
    expect(voiceSetupMode('female', { provider: 'minimax', voice: 'female-tianmei' })).toBe('default');
    expect(voiceSetupMode(null, {})).toBe('default');
  });

  it('picks up to 6 distinct unrecorded touch lines across primary zones at the active tier', () => {
    const draft = new PackDraft(new Controller());
    const quick = pickQuickTouchSampleLines(draft.get(), 'mid', 6);
    expect(quick).toHaveLength(6);
    expect(new Set(quick).size).toBe(6);
    expect(quick[0]).toBe(draft.get().touchLines.head?.mid?.[0]);
    expect(quick[1]).toBe(draft.get().touchLines.face?.mid?.[0]);
    expect(quick[2]).toBe(draft.get().touchLines.chest?.mid?.[0]);

    // Already-recorded lines are skipped in favor of unrecorded ones
    draft.addLine(quick[0], new Blob(['a']), 'ogg');
    const quickAfter = pickQuickTouchSampleLines(draft.get(), 'mid', 6);
    expect(quickAfter).not.toContain(quick[0]);
    expect(quickAfter).toHaveLength(6);
  });

  it('wires cost indicators, stop control, and bound-voice guidance into VoiceCloneForm, VoicePane, and TopBar', () => {
    const cloneForm = readFileSync(resolve(ROOT, 'src/ui/components/pack/VoiceCloneForm.tsx'), 'utf8');
    const voicePane = readFileSync(resolve(ROOT, 'src/ui/components/pack/VoicePane.tsx'), 'utf8');
    const topBar = readFileSync(resolve(ROOT, 'src/ui/components/TopBar.tsx'), 'utf8');

    expect(cloneForm).toContain('data-testid={`clone-engine-price-${eng.value}`}');
    expect(cloneForm).toContain('data-testid="clone-cost-summary"');
    expect(cloneForm).toContain('data-testid="audition-cost-hint"');

    expect(voicePane).toContain('data-testid="voice-speak-cost"');
    expect(voicePane).toContain('data-testid="voice-batch-cost"');
    expect(voicePane).toContain('data-testid="voice-quick-record"');
    expect(voicePane).toContain('onCancel={stopBatch}');

    expect(topBar).toContain('data-testid="voice-setup-bound-modal"');
    expect(topBar).toContain('data-testid="setup-quick-record"');
    expect(topBar).toContain('data-testid="setup-touch-record"');
    expect(topBar).toContain('data-testid="setup-generic-fallback-toggle"');
  });
});
