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
import modelAbyssWhaleCover from '../../assets/presets/model-abyss-whale.webp';
import modelCrimsonVampCover from '../../assets/presets/model-crimson-vamp.webp';
import modelLunarLobeCover from '../../assets/presets/model-lunar-lobe.webp';
import modelObsidianMaidCover from '../../assets/presets/model-obsidian-maid.webp';
import modelPorcelainFanCover from '../../assets/presets/model-porcelain-fan.webp';
import modelStarlightNekoCover from '../../assets/presets/model-starlight-neko.webp';
import modelSunflowerOracleCover from '../../assets/presets/model-sunflower-oracle.webp';
import modelVioletDragonCover from '../../assets/presets/model-violet-dragon.webp';
import retroSailorCover from '../../assets/presets/retro-sailor.webp';
import streetWolfBoyCover from '../../assets/presets/street-wolf-boy.webp';

export type PresetCollection = 'ai_models';
export type PresetGenderFilter = 'all' | PresetCollection | CharacterGender;

export interface VisualCharacterPreset {
  artStyle: CharacterArtStyle;
  collection?: PresetCollection;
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
  { id: 'ai_models', labelKey: 'wb.preset.cat.aiModels' },
  { id: 'girl', labelKey: 'wb.preset.gender.girl' },
  { id: 'boy', labelKey: 'wb.preset.gender.boy' },
  { id: 'chibi', labelKey: 'wb.preset.gender.chibi' },
];

export const COMMUNITY_GENDER_FILTERS: readonly { id: 'all' | CharacterGender; labelKey: string }[] = [
  { id: 'all', labelKey: 'wb.preset.cat.all' },
  { id: 'girl', labelKey: 'wb.preset.gender.girl' },
  { id: 'boy', labelKey: 'wb.preset.gender.boy' },
  { id: 'chibi', labelKey: 'wb.preset.gender.chibi' },
];

/**
 * 20 commercial-grade Live2D character presets (5×4 grid, zero orphan cards):
 * - 8 original "AI Companion" Live2D full-body A-Pose personas (2×4 grid under the AI Companion filter)
 * - 12 signature haute-couture / boy / chibi presets covering all 7 art styles & 5 commercial WAI v17 LoRAs
 */
export const VISUAL_CHARACTER_PRESETS: readonly VisualCharacterPreset[] = [
  {
    artStyle: 'korean_soft',
    collection: 'ai_models',
    cover: modelVioletDragonCover,
    danbooruPrompt:
      '1girl, solo, gentle warm smile, long flowing silver-white wavy hair, small translucent pastel-lavender curved dragon horns, delicate pointed elf ears, bright sparkling violet-amethyst anime eyes, pale milky porcelain skin, soft peach blush, ivory-white and soft-lavender layered lace off-shoulder fairy gown, sheer ruffled sleeves, lavender satin waist ribbons and chest bow, pearl drop accents, white lace strapped heels, crisp satin and lace folds',
    framing: 'full',
    gender: 'girl',
    id: 'model-violet-dragon',
    nameKey: 'wb.preset.modelVioletDragon.name',
    promptKey: 'wb.preset.modelVioletDragon.prompt',
    recommendedRatio: '3:4',
    tagsKey: 'wb.preset.modelVioletDragon.tags',
  },
  {
    artStyle: 'korean_soft',
    collection: 'ai_models',
    cover: modelStarlightNekoCover,
    danbooruPrompt:
      '1girl, solo, bright cheerful smile, periwinkle-blue to lavender-purple gradient wavy twintails, fluffy violet-blue cat ears, iridescent four-point star hairpin, sparkling heterochromia anime eyes with one golden-amber and one rose-pink eye, pale milky porcelain skin, soft blush, midnight-indigo and lavender ruffled off-shoulder starlight idol dress, golden four-point star constellation embroidery, layered starry pleated skirt, frilled navy knee socks, indigo Mary Jane shoes',
    framing: 'full',
    gender: 'girl',
    id: 'model-starlight-neko',
    nameKey: 'wb.preset.modelStarlightNeko.name',
    promptKey: 'wb.preset.modelStarlightNeko.prompt',
    recommendedRatio: '3:4',
    tagsKey: 'wb.preset.modelStarlightNeko.tags',
  },
  {
    artStyle: 'korean_soft',
    collection: 'ai_models',
    cover: modelObsidianMaidCover,
    danbooruPrompt:
      '1girl, solo, calm confident slight smile, sleek long flowing jet-black hair, delicate white-lace gothic maid headdress, silver geometric diamond hair clip on bangs, luminous crimson-ruby anime eyes, pale milky porcelain skin, obsidian-black and crisp-white layered haute-couture gothic maid dress, tailored corset bodice, sapphire-blue diamond chest brooch, black satin bows on white-cuffed sleeves, tiered lace ruffled skirt, white over-knee stockings, black buckled heels',
    framing: 'full',
    gender: 'girl',
    id: 'model-obsidian-maid',
    nameKey: 'wb.preset.modelObsidianMaid.name',
    promptKey: 'wb.preset.modelObsidianMaid.prompt',
    recommendedRatio: '3:4',
    tagsKey: 'wb.preset.modelObsidianMaid.tags',
  },
  {
    artStyle: 'korean_soft',
    collection: 'ai_models',
    cover: modelAbyssWhaleCover,
    danbooruPrompt:
      '1girl, solo, gentle sweet smile, flowing deep ocean-blue hair with aqua-white inner highlights, cute ahoge, translucent blue-and-white aquatic whale-fin ear ornaments, white-lace headband with sky-blue satin bow, clear sparkling sapphire-blue anime eyes, pale milky porcelain skin, deep-navy and crisp-white nautical puff-sleeve maid dress, pearl-accented sailor-lace collar, sapphire teardrop brooch, navy waist bow, ruffled white apron with sea-wave trim, white frilled socks, navy ribbon Mary Janes',
    framing: 'full',
    gender: 'girl',
    id: 'model-abyss-whale',
    nameKey: 'wb.preset.modelAbyssWhale.name',
    promptKey: 'wb.preset.modelAbyssWhale.prompt',
    recommendedRatio: '3:4',
    tagsKey: 'wb.preset.modelAbyssWhale.tags',
  },
  {
    artStyle: 'korean_soft',
    collection: 'ai_models',
    cover: modelSunflowerOracleCover,
    danbooruPrompt:
      '1girl, solo, kind gentle warm smile, long silky sunset-orange hair flowing past waist, ornate golden sunflower and black velvet ribbon hair ornament, bright warm amber-honey anime eyes, pale milky porcelain skin, soft peach blush, ivory-cream modern-kimono high-waist dress adorned with terracotta-orange botanical sunburst flower patterns, wide airy cream sleeves, neat black satin waist sash with gold trim, sheer ivory stockings, warm cream lace-up ankle boots',
    framing: 'full',
    gender: 'girl',
    id: 'model-sunflower-oracle',
    nameKey: 'wb.preset.modelSunflowerOracle.name',
    promptKey: 'wb.preset.modelSunflowerOracle.prompt',
    recommendedRatio: '3:4',
    tagsKey: 'wb.preset.modelSunflowerOracle.tags',
  },
  {
    artStyle: 'guofeng',
    collection: 'ai_models',
    cover: modelPorcelainFanCover,
    danbooruPrompt:
      '1girl, solo, composed graceful smile, rich cobalt-blue long hair with delicate side braid, white porcelain-blossom hair ornament with pearl drops, soft periwinkle-violet anime eyes, pale milky porcelain skin, white-and-cobalt blue-and-white porcelain patterned modern Chinese guofeng hanfu dress, mandarin collar, silver-blue cloud and floral embroidery, airy wide pleated sleeves, cobalt silk waist sash with carved jade tassel pendant, embroidered white flat shoes',
    framing: 'full',
    gender: 'girl',
    id: 'model-porcelain-fan',
    nameKey: 'wb.preset.modelPorcelainFan.name',
    promptKey: 'wb.preset.modelPorcelainFan.prompt',
    recommendedRatio: '3:4',
    tagsKey: 'wb.preset.modelPorcelainFan.tags',
  },
  {
    artStyle: 'semi_impasto',
    collection: 'ai_models',
    cover: modelCrimsonVampCover,
    danbooruPrompt:
      '1girl, solo, cute confident slight smirk, bright golden-blonde high twintails tied with black satin ribbons, miniature black-and-gold gothic crown with ruby gem, tiny pointed elf ears, clear sparkling sky-blue anime eyes, pale porcelain skin, velvet-black and deep-crimson gothic lolita dress with gold filigree trim, ruby heart choker, layered crimson-and-black lace petticoat skirt, black lace thigh-high stockings, black gothic platform shoes',
    framing: 'full',
    gender: 'girl',
    id: 'model-crimson-vamp',
    nameKey: 'wb.preset.modelCrimsonVamp.name',
    promptKey: 'wb.preset.modelCrimsonVamp.prompt',
    recommendedRatio: '3:4',
    tagsKey: 'wb.preset.modelCrimsonVamp.tags',
  },
  {
    artStyle: 'korean_soft',
    collection: 'ai_models',
    cover: modelLunarLobeCover,
    danbooruPrompt:
      '1girl, solo, gentle serene smile, long wavy silver-white hair with starry-indigo inner gradient and black satin side ribbons, delicate silver crescent-moon halo tiara with pearl chains, radiant sparkling cyan-blue anime eyes, pale milky porcelain skin, soft peach blush, obsidian-black and midnight-indigo celestial constellation ruffled dress with sheer starry puff sleeves, pearl chest chains, crescent moon bow brooch, white lace-trimmed knee socks, black Mary Jane shoes with silver crescent buckles',
    framing: 'full',
    gender: 'girl',
    id: 'model-lunar-lobe',
    nameKey: 'wb.preset.modelLunarLobe.name',
    promptKey: 'wb.preset.modelLunarLobe.prompt',
    recommendedRatio: '3:4',
    tagsKey: 'wb.preset.modelLunarLobe.tags',
  },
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
      '1girl, solo, gentle sweet mischievous smile, snow white fluffy long wavy twintails, small glossy black curved demon horns, translucent pink-and-black butterfly wings behind back, butterfly hairpins, bright sparkling rose-red anime eyes with delicate lower lashes, pale milky porcelain skin, soft peach blush, ivory and black multi-layered haute couture gothic lolita corset dress, oversized black satin chest bow, sheer white puffed lace sleeves, white lace thighhighs, crisp realistic satin and lace folds',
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
      '1boy, solo, male focus, cool relaxed slight smile, messy fluffy chestnut-brown layered hair, soft fluffy wolf ears, thin round glasses, warm golden-amber sparkling anime eyes, pale clean skin, oversized cream-and-charcoal technical streetwear hooded jacket over black graphic tee, bright orange headphones around neck, orange tactical crossbody chest bag, dark multi-pocket cargo pants with straps, crisp realistic cloth folds',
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
      '1girl, solo, gentle enchanting smile, long flowing silver-lavender wavy hair, ornate golden crescent moon hairpin, celestial star earrings, bright sparkling violet-blue anime eyes, pale milky porcelain skin, soft peach blush, midnight-blue velvet haute couture gothic corset dress with intricate gold constellation embroidery, sheer black floral lace detached sleeves, golden crescent brooch, dark sheer thighhighs, crisp rich velvet and lace folds',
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
      '1girl, solo, serene gentle warm smile, glossy jet-black long flowing hair, half-up double bun hair style with ornate celadon-jade and crimson-tassel hairpins, bright clear warm amber anime eyes, pale milky porcelain skin, soft peach blush, porcelain-blue and ivory silk modern couture hanfu dress with intricate gold cloud embroidery, sheer flowing translucent silk sleeves, carved celadon jade waist pendant with red silk tassel, crisp luminous silk fabric folds',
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
      '1girl, solo, bright charming cheerful smile, voluminous wavy honey-blonde hair, glossy red satin ribbon hairband, big sparkling emerald-green 1990s anime eyes with star highlights, soft rosy blush, classic vintage 1990s Japanese sailor school uniform blouse with navy blue collar and crisp white stripes, crimson silk neckerchief, high-waisted pleated navy skirt, crisp fabric folds',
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
      '1girl, solo, gentle warm fairy-tale smile, soft ash-chestnut hair with loose side braid woven with tiny white daisies and sage ribbon, luminous warm hazel anime eyes, soft peach blush, milky porcelain skin, ivory linen eyelet-lace puffed-sleeve blouse, sage-green and brown leather lace-up botanical corset bodice, layered olive-green skirt with delicate white wildflower embroidery, crisp fabric folds',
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
      '1boy, solo, male focus, cool composed slight smirk, windswept layered silver-ash hair, piercing glowing crimson-ruby anime eyes, delicate silver cross drop earring, refined sharp anime male features, pale porcelain skin, tailored obsidian-black and deep-crimson haute couture long trench coat with gold filigree embroidery, silver chest chains, white high-collar shirt with black silk cravat, fitted black leather gloves, crisp dramatic tailored wool and satin folds',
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
      '1girl, solo, sweet healing gentle smile, silky icy-blue gradient wavy long hair with twin white satin bows, glowing floating golden halo, soft white feathered angel wings behind shoulders, sparkling sapphire-blue anime eyes, pale milky porcelain skin, soft pink blush, oversized sky-blue and pure-white couture sailor hoodie dress with wide moe sleeves, layered blue satin ribbon tie, delicate sheer white lace trim, crisp soft cloth folds',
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
      '1girl, solo, confident playful smirk, glossy jet-black high twintails with luminous cyan inner streaks, sleek glowing cyan cyber maid headband, sharp sparkling golden-amber anime eyes, pale milky porcelain skin, soft peach blush, black-and-white tailored haute couture tactical maid dress, translucent iridescent holo-PVC apron, glossy patent leather corset belt with cyan accents, detached cyber arm sleeves, thigh utility garter straps, crisp specular leather and satin highlights',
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
      '1girl, solo, dreamy radiant idol smile, platinum-white wavy long hair with soft sakura-pink inner highlights, delicate pearl and crystal hairpins, sparkling rose-gold anime eyes, pearlescent porcelain skin, soft peach blush, delicate silver pearl choker, ivory off-shoulder organza ruffled haute couture stage dress with layered satin ribbons and pearl chains, luminous airy silk folds',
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
      '1girl, solo, chibi, 2-head-tall adorable chibi proportions, super cute happy sweet smile, fluffy chestnut-brown bob hair, giant sparkling glossy caramel anime eyes, soft pink blush cheeks, fluffy plush milk-tea brown teddy-bear hooded onesie pajama with fuzzy round bear ears, cream belly patch with tiny bear buttons, mini plush teddy bear peeking from pocket, fuzzy bear slippers, soft cozy plush fabric texture',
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
