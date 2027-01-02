import type { CharacterArtStyle, CharacterFraming, CharacterGender } from '../../../platform/index.ts';
import angelSailorCover from '../../assets/presets/angel-sailor.webp';
import bearPajamaCover from '../../assets/presets/bear-pajama.webp';
import botanicalGirlCover from '../../assets/presets/botanical-girl.webp';
import cyberMaidCover from '../../assets/presets/cyber-maid.webp';
import gothButterflyCover from '../../assets/presets/goth-butterfly.webp';
import gothLordBoyCover from '../../assets/presets/goth-lord-boy.webp';
import guofengJadeCover from '../../assets/presets/guofeng-jade.webp';
import impastoWitchCover from '../../assets/presets/impasto-witch.webp';
import koreanIdolCover from '../../assets/presets/korean-idol.webp';
import mintEarsCoutureCover from '../../assets/presets/mint-ears-couture.webp';
import retroSailorCover from '../../assets/presets/retro-sailor.webp';
import streetWolfBoyCover from '../../assets/presets/street-wolf-boy.webp';

export type PresetGenderFilter = 'all' | CharacterGender;

export interface VisualCharacterPreset {
  artStyle: CharacterArtStyle;
  cover: string;
  /** Crisp English Danbooru-tag prompt automatically sent to SDXL/Illustrious engines (`wai-illustrious-v17`). */
  danbooruPrompt: string;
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
 * 12 commercial-grade Live2D character presets (3×4 grid, zero orphan cards) covering all 7 art styles
 * and all 5 commercial-verified WAI v17 LoRA presets, with bilingual UI copy + tested Danbooru prompts.
 */
export const VISUAL_CHARACTER_PRESETS: readonly VisualCharacterPreset[] = [
  {
    artStyle: 'korean_soft',
    cover: mintEarsCoutureCover,
    danbooruPrompt:
      '1girl, solo, mint-green fluffy short wolf-cut hair, small animal ears, round tortoiseshell glasses, floral hairband, bright warm amber anime eyes, pale milky porcelain skin, soft peach blush, gentle sweet smile, black and emerald haute couture corset lolita dress with gold floral embroidery, sheer black puffed sleeves, layered dark satin ruffled skirt with gold flower trim, crisp realistic satin folds',
    framing: 'half',
    gender: 'girl',
    id: 'mint-ears-couture',
    nameKey: 'wb.preset.mintEarsCouture.name',
    promptKey: 'wb.preset.mintEarsCouture.prompt',
    recommendedRatio: '3:4',
    tagsKey: 'wb.preset.mintEarsCouture.tags',
  },
  {
    artStyle: 'korean_soft',
    cover: gothButterflyCover,
    danbooruPrompt:
      '1girl, solo, snow white fluffy long twintails, small glossy black demon horns, translucent pink-and-black butterfly hairpins, rose red eyes with detailed lower lashes, white and black multi-layered lace gothic lolita dress, oversized black satin chest bow, sheer puffed sleeves, white lace thighhighs, mary janes',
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
    danbooruPrompt:
      '1boy, solo, male focus, messy silver-white short hair, wolf ears, sharp amber eyes, silver ear cuff, oversized off-white and charcoal techwear hoodie jacket, bright orange headphones around neck, black graphic tee, dark cargo pants with orange straps, chunky white and orange sneakers',
    framing: 'full',
    gender: 'boy',
    id: 'street-wolf-boy',
    nameKey: 'wb.preset.streetWolfBoy.name',
    promptKey: 'wb.preset.streetWolfBoy.prompt',
    recommendedRatio: '3:4',
    tagsKey: 'wb.preset.streetWolfBoy.tags',
  },
  {
    artStyle: 'semi_impasto',
    cover: impastoWitchCover,
    danbooruPrompt:
      '1girl, solo, long wavy silver-lavender hair, bright detailed violet eyes, black pupils, golden crescent moon hair ornament, midnight blue gothic witch dress, gold star embroidery, sheer black lace detached sleeves, crescent moon brooch, black thighhighs, lace-up ankle boots',
    framing: 'full',
    gender: 'girl',
    id: 'impasto-witch',
    nameKey: 'wb.preset.impastoWitch.name',
    promptKey: 'wb.preset.impastoWitch.prompt',
    recommendedRatio: '3:4',
    tagsKey: 'wb.preset.impastoWitch.tags',
  },
  {
    artStyle: 'guofeng',
    cover: guofengJadeCover,
    danbooruPrompt:
      '1girl, solo, jet black long hair, double bun hair style, celadon jade tassel hairpin, clear amber eyes, celadon and ivory gradient modern hanfu dress, gold thread cloud embroidery, flowing translucent silk sleeves, jade waist pendant with red tassel, embroidered flat shoes',
    framing: 'full',
    gender: 'girl',
    id: 'guofeng-jade',
    nameKey: 'wb.preset.guofengJade.name',
    promptKey: 'wb.preset.guofengJade.prompt',
    recommendedRatio: '3:4',
    tagsKey: 'wb.preset.guofengJade.tags',
  },
  {
    artStyle: 'retro',
    cover: retroSailorCover,
    danbooruPrompt:
      '1girl, solo, wavy honey blonde hair, red ribbon hairband, bright emerald eyes, gentle smile, vintage 1990s anime sailor school uniform, white sailor shirt, navy blue collar, red neckerchief, pleated navy skirt, white crew socks, brown leather loafers',
    framing: 'full',
    gender: 'girl',
    id: 'retro-sailor',
    nameKey: 'wb.preset.retroSailor.name',
    promptKey: 'wb.preset.retroSailor.prompt',
    recommendedRatio: '3:4',
    tagsKey: 'wb.preset.retroSailor.tags',
  },
  {
    artStyle: 'watercolor',
    cover: botanicalGirlCover,
    danbooruPrompt:
      '1girl, solo, soft chestnut hair, side braid, small white flower hairpins, warm hazel eyes, gentle smile, cream linen layered cottagecore dress, sage green lace-up corset bodice, delicate floral embroidery, sheer puffed sleeves, white lace ankle socks, brown strapped shoes',
    framing: 'full',
    gender: 'girl',
    id: 'botanical-girl',
    nameKey: 'wb.preset.botanicalGirl.name',
    promptKey: 'wb.preset.botanicalGirl.prompt',
    recommendedRatio: '3:4',
    tagsKey: 'wb.preset.botanicalGirl.tags',
  },
  {
    artStyle: 'semi_impasto',
    cover: gothLordBoyCover,
    danbooruPrompt:
      '1boy, solo, male focus, layered silver-ash hair, piercing crimson eyes, silver drop earring, obsidian black and crimson long trench coat with gold filigree embroidery, silver chest chains, white high-collar shirt, black cravat, black leather gloves, slim black trousers, buckled leather boots',
    framing: 'full',
    gender: 'boy',
    id: 'goth-lord-boy',
    nameKey: 'wb.preset.gothLordBoy.name',
    promptKey: 'wb.preset.gothLordBoy.prompt',
    recommendedRatio: '3:4',
    tagsKey: 'wb.preset.gothLordBoy.tags',
  },
  {
    artStyle: 'cel',
    cover: angelSailorCover,
    danbooruPrompt:
      '1girl, solo, icy-blue gradient wavy long hair, hair bows, golden angel halo, small white feathered wings, sapphire blue eyes, oversized white and sky-blue sailor hoodie dress with wide moe sleeves, blue satin ribbon tie, white knee-high socks with bows, pastel platform shoes',
    framing: 'full',
    gender: 'girl',
    id: 'angel-sailor',
    nameKey: 'wb.preset.angelSailor.name',
    promptKey: 'wb.preset.angelSailor.prompt',
    recommendedRatio: '3:4',
    tagsKey: 'wb.preset.angelSailor.tags',
  },
  {
    artStyle: 'cyber',
    cover: cyberMaidCover,
    danbooruPrompt:
      '1girl, solo, glossy black high twintails with cyan inner streaks, glowing cyan cyber maid headband, sharp amber-gold eyes, black and white tactical maid dress, translucent holographic pvc apron, detached cyber arm sleeves, thigh utility straps, dark thighhighs, chunky neon combat boots',
    framing: 'full',
    gender: 'girl',
    id: 'cyber-maid',
    nameKey: 'wb.preset.cyberMaid.name',
    promptKey: 'wb.preset.cyberMaid.prompt',
    recommendedRatio: '3:4',
    tagsKey: 'wb.preset.cyberMaid.tags',
  },
  {
    artStyle: 'korean_soft',
    cover: koreanIdolCover,
    danbooruPrompt:
      '1girl, solo, platinum-white wavy long hair with pastel pink inner highlights, pearl hairpins, rose-gold eyes, delicate silver choker, ivory off-shoulder organza ruffled stage dress with ribbon sashes, pearlescent translucent skin',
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
    danbooruPrompt:
      '1girl, solo, chibi, 2-head-tall super-deformed proportions, fluffy chestnut short hair, glossy caramel big eyes, pink blush cheeks, milk-tea brown teddy-bear hooded onesie pajama with round bear ears, cream belly patch, tiny bear buttons, plush bear pocket charm, fluffy bear slippers',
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
