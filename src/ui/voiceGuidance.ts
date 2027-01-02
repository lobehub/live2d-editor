import { TOUCH_TIERS, TOUCH_ZONE_IDS, type TouchZoneId } from '../core/characterPack.ts';
import type { VoicePresetId } from '../core/voicePresets.ts';
import type { SpeechOptions } from '../platform/contract.ts';
import { t } from './i18n.ts';
import type { PackState, Tier } from './packDraft.ts';

export interface BoundVoiceInfo {
  /** True when the character has a non-generic custom or cloned voice bound (`speech.voice` set, not a bundled preset). */
  custom: boolean;
  /** Human-readable voice label (`阿无`, `通用女声`, `默认`, etc.). */
  label: string;
  preset: VoicePresetId | null;
}

/** Extracts a concise display label and custom-voice flag for the character's current speech configuration. */
export function resolveBoundVoice(
  preset: VoicePresetId | null,
  speech: Pick<SpeechOptions, 'credit' | 'voice'>,
): BoundVoiceInfo {
  if (preset === 'female') return { custom: false, label: t('pack.genVoice.female'), preset };
  if (preset === 'male') return { custom: false, label: t('pack.genVoice.male'), preset };
  if (speech.voice?.trim()) {
    const match = speech.credit?.match(/[：:（(]\s*([^：:（(）)]+)[）)]$/);
    return { custom: true, label: match?.[1]?.trim() || t('voice.customActive'), preset: null };
  }
  return { custom: false, label: t('pack.genVoice.default'), preset: null };
}

/** Primary touch zones checked first when picking a quick voice audition batch so common pokes immediately speak. */
const QUICK_SAMPLE_ZONE_ORDER: readonly TouchZoneId[] = [
  'head',
  'face',
  'chest',
  'hands',
  'belly',
  'legs',
  'butt',
  'feet',
  'tail',
];

/**
 * Picks up to `maxCount` unrecorded touch lines (one per touch zone, preferring the active stage `touchTier`),
 * so users with a bound custom voice can quickly make their character speak across primary zones before recording all lines.
 */
export function pickQuickTouchSampleLines(
  state: Pick<PackState, 'lines' | 'streak' | 'touchLines'>,
  preferredTier: Tier = 'mid',
  maxCount = 6,
): string[] {
  if (maxCount <= 0) return [];
  const recorded = new Set(state.lines.map((l) => l.text.trim()).filter(Boolean));
  const picked: string[] = [];
  const seen = new Set<string>();
  const tierOrder: Tier[] = [preferredTier, ...TOUCH_TIERS.filter((tier) => tier !== preferredTier)];

  const tryAdd = (raw: string | undefined): boolean => {
    const clean = raw?.trim();
    if (!clean || recorded.has(clean) || seen.has(clean)) return false;
    seen.add(clean);
    picked.push(clean);
    return true;
  };

  // Pass 1: one unrecorded line per distinct zone at the active touch tier (falls back to nearest tier)
  for (const zone of QUICK_SAMPLE_ZONE_ORDER) {
    if (picked.length >= maxCount) return picked;
    const tiers = state.touchLines[zone];
    if (!tiers) continue;
    for (const tier of tierOrder) {
      const candidate = (tiers[tier] ?? []).find((line) => {
        const clean = line.trim();
        return clean && !recorded.has(clean) && !seen.has(clean);
      });
      if (tryAdd(candidate)) break;
    }
  }

  // Pass 2: if still under maxCount (e.g. character only has a few zones), top up from remaining touch lines
  for (const zone of TOUCH_ZONE_IDS) {
    const tiers = state.touchLines[zone];
    if (!tiers) continue;
    for (const tier of tierOrder) {
      for (const line of tiers[tier] ?? []) {
        if (picked.length >= maxCount) return picked;
        tryAdd(line);
      }
    }
  }

  for (const line of [...state.streak.annoyed, ...state.streak.angry]) {
    if (picked.length >= maxCount) return picked;
    tryAdd(line);
  }

  return picked;
}

/** Dispatches a lightweight UI event when a voice is bound so VoicePane can pivot to unrecorded lines. */
export function notifyVoiceBound(voiceName: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('studio:voice-bound', { detail: { voiceName } }));
}

/** Opens the left-panel Voice tab, optionally focusing a specific lines sub-tab (`recorded` | `todo`). */
export function openVoiceEditor(tab?: 'recorded' | 'todo'): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('studio:edit-voice', { detail: tab ? { tab } : undefined }));
}
