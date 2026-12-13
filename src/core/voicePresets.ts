import { assetsBase } from '../config.ts';
/**
 * The two voices LobePet ships (src/voicepacks/generic-female, generic-male): their recordings are bundled in public/voices, and the same
 * voices can record new lines with LobeHub's text-to-speech. `credit` goes into the exported pack's voice manifest.
 */
export type VoicePresetId = 'female' | 'male';

export interface VoicePreset { credit: string; id: VoicePresetId; model: string; provider: string; voice: string }

export const VOICE_PRESETS: Record<VoicePresetId, VoicePreset> = {
  female: { credit: '语音由 AI 合成：MiniMax 甜美女性（female-tianmei）', id: 'female', model: 'speech-2.8-turbo', provider: 'minimax', voice: 'female-tianmei' },
  male: { credit: '语音由 AI 合成：MiniMax 青涩青年（male-qn-qingse）', id: 'male', model: 'speech-2.8-turbo', provider: 'minimax', voice: 'male-qn-qingse' },
};

/** where a preset's bundled recordings are served from */
export const presetBase = (id: VoicePresetId): string => `${assetsBase()}voices/generic-${id}/`;
