import type { CharacterArtStyle, CharacterFraming, CharacterGender } from '../../../platform/index.ts';
import angelSailorCover from '../../assets/presets/angel-sailor.webp';
import bearPajamaCover from '../../assets/presets/bear-pajama.webp';
import cyberMaidCover from '../../assets/presets/cyber-maid.webp';
import gothButterflyCover from '../../assets/presets/goth-butterfly.webp';
import gothLordBoyCover from '../../assets/presets/goth-lord-boy.webp';
import guofengJadeCover from '../../assets/presets/guofeng-jade.webp';
import impastoWitchCover from '../../assets/presets/impasto-witch.webp';
import koreanIdolCover from '../../assets/presets/korean-idol.webp';
import streetWolfBoyCover from '../../assets/presets/street-wolf-boy.webp';

export type PresetGenderFilter = 'all' | CharacterGender;

export interface VisualCharacterPreset {
  artStyle: CharacterArtStyle;
  cover: string;
  framing: CharacterFraming;
  gender: CharacterGender;
  id: string;
  nameKey: string;
  promptKey: string;
  recommendedRatio: string;
  tagsKey: string;
}

export const PRESET_GENDER_FILTERS: readonly { id: PresetGenderFilter; labelKey: string }[] = [
  { id: 'all', labelKey: 'wb.preset.cat.all' },
  { id: 'girl', labelKey: 'wb.preset.gender.girl' },
  { id: 'boy', labelKey: 'wb.preset.gender.boy' },
  { id: 'chibi', labelKey: 'wb.preset.gender.chibi' },
];

/**
 * 9 commercial-grade Live2D character presets (3×3 grid, zero orphan cards) inspired by top LiblibAI & BOOTH archetypes:
 * covering female, male, and chibi desktop-pet styles with symmetrical front A-pose studio covers usable as style refs.
 */
export const VISUAL_CHARACTER_PRESETS: readonly VisualCharacterPreset[] = [
  {
    artStyle: 'korean_soft',
    cover: gothButterflyCover,
    framing: 'full',
    gender: 'girl',
    id: 'goth-butterfly',
    nameKey: 'wb.preset.gothButterfly.name',
    promptKey: 'wb.preset.gothButterfly.prompt',
    recommendedRatio: '3:4',
    tagsKey: 'wb.preset.gothButterfly.tags',
  },
  {
    artStyle: 'cel',
    cover: streetWolfBoyCover,
    framing: 'full',
    gender: 'boy',
    id: 'street-wolf-boy',
    nameKey: 'wb.preset.streetWolfBoy.name',
    promptKey: 'wb.preset.streetWolfBoy.prompt',
    recommendedRatio: '3:4',
    tagsKey: 'wb.preset.streetWolfBoy.tags',
  },
  {
    artStyle: 'cel',
    cover: angelSailorCover,
    framing: 'full',
    gender: 'girl',
    id: 'angel-sailor',
    nameKey: 'wb.preset.angelSailor.name',
    promptKey: 'wb.preset.angelSailor.prompt',
    recommendedRatio: '3:4',
    tagsKey: 'wb.preset.angelSailor.tags',
  },
  {
    artStyle: 'semi_impasto',
    cover: impastoWitchCover,
    framing: 'full',
    gender: 'girl',
    id: 'impasto-witch',
    nameKey: 'wb.preset.impastoWitch.name',
    promptKey: 'wb.preset.impastoWitch.prompt',
    recommendedRatio: '3:4',
    tagsKey: 'wb.preset.impastoWitch.tags',
  },
  {
    artStyle: 'semi_impasto',
    cover: gothLordBoyCover,
    framing: 'full',
    gender: 'boy',
    id: 'goth-lord-boy',
    nameKey: 'wb.preset.gothLordBoy.name',
    promptKey: 'wb.preset.gothLordBoy.prompt',
    recommendedRatio: '3:4',
    tagsKey: 'wb.preset.gothLordBoy.tags',
  },
  {
    artStyle: 'cyber',
    cover: cyberMaidCover,
    framing: 'full',
    gender: 'girl',
    id: 'cyber-maid',
    nameKey: 'wb.preset.cyberMaid.name',
    promptKey: 'wb.preset.cyberMaid.prompt',
    recommendedRatio: '3:4',
    tagsKey: 'wb.preset.cyberMaid.tags',
  },
  {
    artStyle: 'guofeng',
    cover: guofengJadeCover,
    framing: 'full',
    gender: 'girl',
    id: 'guofeng-jade',
    nameKey: 'wb.preset.guofengJade.name',
    promptKey: 'wb.preset.guofengJade.prompt',
    recommendedRatio: '3:4',
    tagsKey: 'wb.preset.guofengJade.tags',
  },
  {
    artStyle: 'korean_soft',
    cover: koreanIdolCover,
    framing: 'half',
    gender: 'girl',
    id: 'korean-idol',
    nameKey: 'wb.preset.koreanIdol.name',
    promptKey: 'wb.preset.koreanIdol.prompt',
    recommendedRatio: '3:4',
    tagsKey: 'wb.preset.koreanIdol.tags',
  },
  {
    artStyle: 'watercolor',
    cover: bearPajamaCover,
    framing: 'chibi',
    gender: 'chibi',
    id: 'bear-pajama',
    nameKey: 'wb.preset.bearPajama.name',
    promptKey: 'wb.preset.bearPajama.prompt',
    recommendedRatio: '3:4',
    tagsKey: 'wb.preset.bearPajama.tags',
  },
];

export const findVisualPreset = (id: string | null | undefined): VisualCharacterPreset | null =>
  id ? (VISUAL_CHARACTER_PRESETS.find((p) => p.id === id) ?? null) : null;
