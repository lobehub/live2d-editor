import type { CharacterArtStyle, CharacterFraming } from '../../../platform/index.ts';
import celAcademyCover from '../../assets/presets/cel-academy.webp';
import chibiFoxCover from '../../assets/presets/chibi-fox.webp';
import cyberTechwearCover from '../../assets/presets/cyber-techwear.webp';
import guofengJadeCover from '../../assets/presets/guofeng-jade.webp';
import impastoWitchCover from '../../assets/presets/impasto-witch.webp';
import koreanIdolCover from '../../assets/presets/korean-idol.webp';

export type PresetCategory = 'all' | 'cel' | 'semi_impasto' | 'korean_soft' | 'guofeng' | 'cyber' | 'chibi';

export interface VisualCharacterPreset {
  artStyle: CharacterArtStyle;
  category: Exclude<PresetCategory, 'all'>;
  cover: string;
  framing: CharacterFraming;
  id: string;
  nameKey: string;
  promptKey: string;
  recommendedRatio: string;
  tagsKey: string;
}

export const PRESET_CATEGORIES: readonly { id: PresetCategory; labelKey: string }[] = [
  { id: 'all', labelKey: 'wb.preset.cat.all' },
  { id: 'semi_impasto', labelKey: 'wb.style.semi_impasto' },
  { id: 'cel', labelKey: 'wb.style.cel' },
  { id: 'korean_soft', labelKey: 'wb.style.korean_soft' },
  { id: 'guofeng', labelKey: 'wb.style.guofeng' },
  { id: 'cyber', labelKey: 'wb.style.cyber' },
  { id: 'chibi', labelKey: 'wb.preset.cat.chibi' },
];

/** Curated Live2D-ready visual character presets with real A-pose reference covers and one-click remix recipes. */
export const VISUAL_CHARACTER_PRESETS: readonly VisualCharacterPreset[] = [
  {
    artStyle: 'semi_impasto',
    category: 'semi_impasto',
    cover: impastoWitchCover,
    framing: 'full',
    id: 'impasto-witch',
    nameKey: 'wb.preset.impastoWitch.name',
    promptKey: 'wb.preset.impastoWitch.prompt',
    recommendedRatio: '3:4',
    tagsKey: 'wb.preset.impastoWitch.tags',
  },
  {
    artStyle: 'cel',
    category: 'cel',
    cover: celAcademyCover,
    framing: 'full',
    id: 'cel-academy',
    nameKey: 'wb.preset.celAcademy.name',
    promptKey: 'wb.preset.celAcademy.prompt',
    recommendedRatio: '3:4',
    tagsKey: 'wb.preset.celAcademy.tags',
  },
  {
    artStyle: 'korean_soft',
    category: 'korean_soft',
    cover: koreanIdolCover,
    framing: 'half',
    id: 'korean-idol',
    nameKey: 'wb.preset.koreanIdol.name',
    promptKey: 'wb.preset.koreanIdol.prompt',
    recommendedRatio: '3:4',
    tagsKey: 'wb.preset.koreanIdol.tags',
  },
  {
    artStyle: 'guofeng',
    category: 'guofeng',
    cover: guofengJadeCover,
    framing: 'full',
    id: 'guofeng-jade',
    nameKey: 'wb.preset.guofengJade.name',
    promptKey: 'wb.preset.guofengJade.prompt',
    recommendedRatio: '3:4',
    tagsKey: 'wb.preset.guofengJade.tags',
  },
  {
    artStyle: 'cyber',
    category: 'cyber',
    cover: cyberTechwearCover,
    framing: 'full',
    id: 'cyber-techwear',
    nameKey: 'wb.preset.cyberTechwear.name',
    promptKey: 'wb.preset.cyberTechwear.prompt',
    recommendedRatio: '3:4',
    tagsKey: 'wb.preset.cyberTechwear.tags',
  },
  {
    artStyle: 'watercolor',
    category: 'chibi',
    cover: chibiFoxCover,
    framing: 'chibi',
    id: 'chibi-fox',
    nameKey: 'wb.preset.chibiFox.name',
    promptKey: 'wb.preset.chibiFox.prompt',
    recommendedRatio: '3:4',
    tagsKey: 'wb.preset.chibiFox.tags',
  },
];

export const findVisualPreset = (id: string | null | undefined): VisualCharacterPreset | null =>
  id ? (VISUAL_CHARACTER_PRESETS.find((p) => p.id === id) ?? null) : null;
