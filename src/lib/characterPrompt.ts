import type { CharacterArtStyle, CharacterFraming } from '../platform/contract.ts';
import { askAssistant } from '../platform/index.ts';

export const CHARACTER_FRAMINGS: readonly CharacterFraming[] = ['full', 'half', 'chibi'];

export interface ArtStylePreset {
  gradient: string;
  id: CharacterArtStyle;
  labelKey: string;
}

export const CHARACTER_ART_STYLES: readonly ArtStylePreset[] = [
  { gradient: 'linear-gradient(135deg, #60a5fa, #f472b6)', id: 'cel', labelKey: 'wb.style.cel' },
  { gradient: 'linear-gradient(135deg, #c084fc, #fb923c)', id: 'semi_impasto', labelKey: 'wb.style.semi_impasto' },
  { gradient: 'linear-gradient(135deg, #fbcfe8, #fde68a)', id: 'korean_soft', labelKey: 'wb.style.korean_soft' },
  { gradient: 'linear-gradient(135deg, #38bdf8, #a7f3d0)', id: 'guofeng', labelKey: 'wb.style.guofeng' },
  { gradient: 'linear-gradient(135deg, #22d3ee, #6366f1)', id: 'cyber', labelKey: 'wb.style.cyber' },
  { gradient: 'linear-gradient(135deg, #fca5a5, #93c5fd)', id: 'retro', labelKey: 'wb.style.retro' },
  { gradient: 'linear-gradient(135deg, #a7f3d0, #bfdbfe)', id: 'watercolor', labelKey: 'wb.style.watercolor' },
];

export const CHARACTER_TRAIT_IDS = [
  'kemonomimi',
  'heterochromia',
  'twintails',
  'silver_hair',
  'gothic_lace',
  'academy',
  'techwear',
  'glasses',
] as const;

export type CharacterTraitId = (typeof CHARACTER_TRAIT_IDS)[number];

/** Quick one-click negative prompt exclusions (Liblib-style "do not include" chips). */
export const NEGATIVE_TRAIT_IDS = [
  'glasses',
  'hat',
  'weapon',
  'wings',
  'complex_bg',
  'realistic_3d',
] as const;

export type NegativeTraitId = (typeof NEGATIVE_TRAIT_IDS)[number];

/** Appends a quick character trait phrase cleanly without duplicating an existing mention. */
export function appendCharacterTrait(current: string, trait: string, separator = ', '): string {
  const cleanTrait = trait.trim();
  if (!cleanTrait) return current;
  const trimmed = current.trim();
  if (!trimmed) return cleanTrait;
  if (trimmed.toLowerCase().includes(cleanTrait.toLowerCase())) return current;
  const needsSep = !/[，,。.!！;；\s]$/.test(trimmed);
  return `${trimmed}${needsSep ? separator : ''}${cleanTrait}`;
}

export const POLISH_CHARACTER_PROMPT_SCHEMA = {
  additionalProperties: false,
  properties: {
    prompt: {
      description: 'Vivid, concrete English character design description (hair, eyes, outfit, accessories, colours) ready for anime Live2D character illustration.',
      type: 'string',
    },
  },
  required: ['prompt'],
  type: 'object',
} as const;

export interface PolishPromptInput {
  artStyle: CharacterArtStyle;
  description: string;
  /** Output style: natural English visual prose (default) or comma-separated Danbooru tags for SDXL/Illustrious. */
  format?: 'prose' | 'danbooru';
  framing: CharacterFraming;
  hasCharacterRef?: boolean;
  hasStyleRef?: boolean;
}

const CJK_RE = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;

/** Returns true when text contains Chinese, Japanese, or Korean characters (which SDXL CLIP cannot read natively). */
export const hasCjkText = (text: string): boolean => CJK_RE.test(text);

const FRAMING_CONTEXT: Record<CharacterFraming, string> = {
  chibi: 'chibi 2-head-tall standing character',
  full: 'full-body standing character (include shoes/legwear)',
  half: 'upper-body VTuber portrait from head to hips',
};

const STYLE_CONTEXT: Record<CharacterArtStyle, string> = {
  cel: 'clean cel-shaded anime style',
  cyber: 'sharp modern cyber-techwear anime illustration style',
  guofeng: 'refined modern Chinese guofeng anime illustration with delicate silk and ink-wash accents',
  korean_soft: 'soft luminous Korean painterly anime style',
  retro: 'classic 1990s retro anime aesthetic',
  semi_impasto: 'high-detail semi-impasto gacha game illustration style',
  watercolor: 'delicate storybook watercolour anime style',
};

/** Builds structured chat messages asking the LobeHub assistant model to expand/translate a character idea into crisp English art direction. */
export function buildPolishMessages(
  input: PolishPromptInput,
): { content: string; role: 'system' | 'user' }[] {
  const refNotes: string[] = [];
  if (input.hasCharacterRef) refNotes.push('A character reference image is attached; focus on requested outfit/detail modifications while preserving character identity.');
  if (input.hasStyleRef) refNotes.push('A style reference image is attached; describe the new character design clearly without conflicting style jargon.');

  const systemContent =
    input.format === 'danbooru'
      ? [
          'You are an expert Illustrious-XL / Danbooru tag prompt engineer.',
          'Translate the user\'s character description into concise, comma-separated English Danbooru tags (25–55 words) optimised for WAI Illustrious SDXL.',
          'Start with `1girl, solo` (or `1boy, solo, male focus` for male characters), then hair colour/style (use `double bun`, never `twin buns`), eye colour, expression, outfit, trims, accessories, and footwear.',
          'Do NOT include camera framing, white background, lighting, symmetrical pose, or negative phrases like "no watermark" — the studio handles those automatically.',
          'Return JSON matching the schema with a single `prompt` string.',
        ].join(' ')
      : [
          'You are a senior Live2D VTuber character art director.',
          'Rewrite and enrich the user\'s character idea into one concise, vivid English visual description (40–90 words) optimised for high-precision anime character generation.',
          'Specify concrete visual traits: hairstyle & hair colour/highlights, eye colour & vibe, outfit silhouette, layers, trims, fabrics, colour palette, and distinctive accessories.',
          'Do NOT mention camera angle, A-pose, white background, lighting, watermark, or "no text" — the studio appends those automatically.',
          'Return JSON matching the schema with a single `prompt` string.',
        ].join(' ');

  return [
    {
      content: systemContent,
      role: 'system',
    },
    {
      content: [
        `Target framing: ${FRAMING_CONTEXT[input.framing]}.`,
        `Target style: ${STYLE_CONTEXT[input.artStyle]}.`,
        ...refNotes,
        `User idea: ${input.description.trim()}`,
      ].join('\n'),
      role: 'user',
    },
  ];
}

/** Uses the signed-in LobeHub chat model to translate/expand a character idea into a clean English character description. */
export async function polishCharacterPrompt(input: PolishPromptInput): Promise<string> {
  const raw = await askAssistant(buildPolishMessages(input), POLISH_CHARACTER_PROMPT_SCHEMA);
  const prompt = (raw as { prompt?: unknown } | null)?.prompt;
  if (typeof prompt !== 'string' || !prompt.trim()) {
    throw new Error('AI prompt polish returned an empty description');
  }
  return prompt.trim();
}
