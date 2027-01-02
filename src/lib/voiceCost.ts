import { CREDITS_PER_DOLLAR, type ModelPricing } from './imageCost.ts';
import type { SpeechOptions } from '../platform/contract.ts';

/** Live TTS pricing map keyed by LobeHub model id (`qwen3-tts-1.7b`, `speech-2.8-turbo`, etc.). */
export type TtsPricingMap = Record<string, ModelPricing>;

export const DEFAULT_SPEECH_MODEL = 'speech-2.8-turbo';

export const DEFAULT_SPEECH_MODEL_BY_VENDOR: Record<string, string> = {
  elevenlabs: 'eleven_v4',
  fishaudio: 's2.1-pro',
  minimax: 'speech-2.8-turbo',
  qwen3: 'qwen3-tts-1.7b',
};

/**
 * Fallback selling rates (USD per 1M characters) matching LobeHub Cloud managed TTS pricing
 * (`speech-2.8-turbo` $60 * 1.16 = $69.6, `s2.1-pro` $15 * 1.16 = $17.4, `eleven_v4` $80 * 1.16 = $92.8,
 * `qwen3-tts-1.7b` $60 selling). Live pricing from LobeHub's runtime state always takes precedence when present.
 */
const FALLBACK_TTS_RATE_PER_MILLION_USD: Record<string, number> = {
  'eleven_flash_v2_5': 46.4,
  'eleven_multilingual_v2': 92.8,
  'eleven_v4': 92.8,
  'qwen3-tts-1.7b': 60,
  's2.1-pro': 17.4,
  'speech-2.6-hd': 116,
  'speech-2.6-turbo': 69.6,
  'speech-2.8-turbo': 69.6,
};

/**
 * Fixed per-clone selling fees (USD) matching LobeHub Cloud `audioHooks` / `reservationEstimates`:
 * Qwen3-TTS $0.99, MiniMax $1.74, Fish Audio $0, ElevenLabs $0.
 */
export const QWEN3_VOICE_CLONE_FEE_USD = 0.99;
export const MINIMAX_VOICE_CLONE_FEE_USD = 1.74;

const HAN_PATTERN = /\p{Script=Han}/u;

const normalizeModelId = (model?: string): string => {
  const clean = model?.trim() ?? '';
  if (!clean) return '';
  const slash = clean.indexOf('/');
  return slash >= 0 ? clean.slice(slash + 1) : clean;
};

/** Resolves the managed LobeHub TTS model id used for synthesis, matching Studio's server mapping. */
export function resolveSpeechModel(speech?: Pick<SpeechOptions, 'model' | 'provider'> | null): string {
  const explicit = speech?.model?.trim();
  if (explicit) return explicit;
  const vendor = speech?.provider?.trim().toLowerCase();
  if (vendor && DEFAULT_SPEECH_MODEL_BY_VENDOR[vendor]) return DEFAULT_SPEECH_MODEL_BY_VENDOR[vendor];
  return DEFAULT_SPEECH_MODEL;
}

/** Whether a model uses MiniMax's Han=2 character weighting. */
export function isMiniMaxTtsModel(model?: string): boolean {
  const id = normalizeModelId(model).toLowerCase();
  return id.startsWith('speech-') || id.includes('minimax');
}

/** Fixed one-time cloning fee (USD) charged by LobeHub Cloud for a given TTS model (0 when clone creation is free). */
export function voiceCloneFixedFeeUsd(model?: string): number {
  const id = normalizeModelId(model).toLowerCase();
  if (!id) return 0;
  if (id.startsWith('qwen3-tts') || id.startsWith('qwen3-omni')) return QWEN3_VOICE_CLONE_FEE_USD;
  if (isMiniMaxTtsModel(id)) return MINIMAX_VOICE_CLONE_FEE_USD;
  return 0;
}

/**
 * Counts billable characters for a single line, matching LobeHub Cloud's reservation weighting:
 * MiniMax counts each Han character as 2 and all others as 1; other models count Unicode code points.
 */
export function countSpeechCharacters(text: string, model?: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  if (isMiniMaxTtsModel(model)) {
    let total = 0;
    for (const ch of trimmed) total += HAN_PATTERN.test(ch) ? 2 : 1;
    return total;
  }
  return [...trimmed].length;
}

/** Sums billable characters across a batch of lines. */
export function countLinesCharacters(lines: readonly string[], model?: string): number {
  let total = 0;
  for (const line of lines) total += countSpeechCharacters(line, model);
  return total;
}

/** Reads the USD-per-1M-characters rate for a TTS model, preferring live LobeHub pricing over fallback rates. */
export function ttsRatePerMillionCharsUsd(model?: string, livePricing?: TtsPricingMap | null): number | undefined {
  const raw = model?.trim() ?? '';
  const id = normalizeModelId(raw);
  const pricing = (raw ? livePricing?.[raw] : undefined) ?? (id ? livePricing?.[id] : undefined);
  if (pricing) {
    const unit = pricing.units.find(
      (u) => (u.unit === 'millionCharacters' || u.name === 'textInput') && typeof u.rate === 'number',
    );
    if (unit && typeof unit.rate === 'number' && unit.unit === 'millionCharacters') {
      return unit.rate;
    }
  }
  if (id && id in FALLBACK_TTS_RATE_PER_MILLION_USD) {
    return FALLBACK_TTS_RATE_PER_MILLION_USD[id];
  }
  return undefined;
}

export interface SpeechCostEstimate {
  chars: number;
  credits: number;
  model: string;
  ratePerMillionUsd: number;
  usd: number;
}

/** Estimates synthesis cost for one line or a batch of lines under the given character speech settings. */
export function estimateSpeechCost(
  input: string | readonly string[],
  speech?: Pick<SpeechOptions, 'model' | 'provider'> | null,
  livePricing?: TtsPricingMap | null,
): SpeechCostEstimate | undefined {
  const model = resolveSpeechModel(speech);
  const ratePerMillionUsd = ttsRatePerMillionCharsUsd(model, livePricing);
  if (ratePerMillionUsd === undefined) return undefined;
  const lines = typeof input === 'string' ? [input] : input;
  const chars = countLinesCharacters(lines, model);
  const usd = (chars / 1_000_000) * ratePerMillionUsd;
  return {
    chars,
    credits: Math.ceil(usd * CREDITS_PER_DOLLAR),
    model,
    ratePerMillionUsd,
    usd,
  };
}

export interface VoiceCloneCostEstimate {
  cloneFeeUsd: number;
  model: string;
  previewChars: number;
  previewUsd: number;
  ratePerMillionUsd: number | undefined;
  totalUsd: number;
}

/** Estimates total cost of cloning a voice (fixed clone fee + optional preview synthesis text). */
export function estimateVoiceCloneCost(
  model: string,
  previewText?: string,
  livePricing?: TtsPricingMap | null,
): VoiceCloneCostEstimate {
  const cloneFeeUsd = voiceCloneFixedFeeUsd(model);
  const ratePerMillionUsd = ttsRatePerMillionCharsUsd(model, livePricing);
  const preview = previewText?.trim() ? estimateSpeechCost(previewText, { model }, livePricing) : undefined;
  const previewUsd = preview?.usd ?? 0;
  return {
    cloneFeeUsd,
    model,
    previewChars: preview?.chars ?? 0,
    previewUsd,
    ratePerMillionUsd,
    totalUsd: cloneFeeUsd + previewUsd,
  };
}

/** Formats USD for tiny per-line TTS estimates as well as dollar-scale clone fees (`$0`, `< $0.0001`, `$0.0007`, `$0.036`, `$0.99`). */
export function formatSpeechUsd(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return '$0';
  if (usd < 0.0001) return '< $0.0001';
  if (usd < 0.01) {
    const fixed = usd.toFixed(4).replace(/0+$/, '');
    return `$${fixed}`;
  }
  if (usd < 0.1) {
    const fixed = usd.toFixed(3).replace(/0+$/, '');
    const [whole, frac = ''] = fixed.split('.');
    return `$${whole}.${frac.padEnd(2, '0')}`;
  }
  return `$${usd.toFixed(2)}`;
}

/** Formats per-1K-characters rate concisely for engine cards and hints (`$0.06`, `$0.07`, `$0.017`, `$0.093`). */
export function formatRatePer1kCharsUsd(ratePerMillionUsd: number): string {
  const per1k = ratePerMillionUsd / 1000;
  if (per1k <= 0) return '$0';
  if (per1k < 0.05) {
    return `$${per1k.toFixed(3).replace(/0+$/, '')}`;
  }
  const rounded = Math.round(per1k * 1000) / 1000;
  const fixed = rounded.toFixed(3).replace(/0+$/, '');
  const [whole, frac = ''] = fixed.split('.');
  return `$${whole}.${frac.padEnd(2, '0')}`;
}
