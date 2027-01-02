import {
  type CharacterArtStyle,
  type CharacterFraming,
  DEFAULT_MODEL,
  type ImageModelOption,
  type ImageModelParamConstraint,
  type ImageModelParamsSchema,
  type Live2dPoseTemplate,
  type RecipeLoraWeight,
} from '../platform/contract.ts';
import type { ModelPricing } from './imageCost.ts';

/** LobeHub's own hosted provider id (billed to the signed-in account or workspace). */
export const LOBEHUB_IMAGE_PROVIDER = 'lobehub';

export const WAI_ILLUSTRIOUS_V17_ID = 'wai-illustrious-v17';
export const NETAYUME_LUMINA_V4_ID = 'netayume-lumina-v4';
export const GPT_IMAGE_FLAGSHIP_IDS = [
  'gpt-image-2.6-sunburst',
  'gpt-image-2.5-sunburst',
  'gpt-image-2',
] as const;

const ANIME_COMFY_MODEL_RE = /(?:illustrious|noobai|netayume|lumina)/i;

export const isAnimeComfyModel = (modelId: string): boolean => ANIME_COMFY_MODEL_RE.test(modelId);

/**
 * Returns the i18n tooltip key when the active character art style automatically attaches
 * curated Illustrious LoRA weights on the ComfyUI backend (`wai-illustrious-v17` or dual compare).
 */
export function styleLoraHintKey(
  modelId: string,
  artStyle: CharacterArtStyle,
  dualCompare = false,
): string | null {
  if (!dualCompare && modelId !== WAI_ILLUSTRIOUS_V17_ID) return null;
  if (artStyle === 'semi_impasto') return 'wb.style.loraSemiImpasto';
  if (artStyle === 'korean_soft') return 'wb.style.loraKoreanSoft';
  if (artStyle === 'guofeng') return 'wb.style.loraGuofeng';
  if (artStyle === 'retro') return 'wb.style.loraRetro';
  if (artStyle === 'watercolor') return 'wb.style.loraWatercolor';
  return null;
}

export interface CommercialLoraOption {
  defaultWeight: number;
  descKey: string;
  id: 'usnr_thin' | 'semi_realism' | 'micro_details' | 'yottea_wai' | 'screencap';
  labelKey: string;
  shortName: string;
}

/** 5 100% commercial-safe (`Rent`-verified on Civitai) Illustrious LoRAs hosted on the Modal ComfyUI worker. */
export const COMMERCIAL_STYLE_LORAS: readonly CommercialLoraOption[] = [
  {
    defaultWeight: 0.7,
    descKey: 'wb.lora.usnr_thin.desc',
    id: 'usnr_thin',
    labelKey: 'wb.lora.usnr_thin.label',
    shortName: 'USNR 薄涂',
  },
  {
    defaultWeight: 0.45,
    descKey: 'wb.lora.semi_realism.desc',
    id: 'semi_realism',
    labelKey: 'wb.lora.semi_realism.label',
    shortName: 'Semi-realism',
  },
  {
    defaultWeight: 0.3,
    descKey: 'wb.lora.micro_details.desc',
    id: 'micro_details',
    labelKey: 'wb.lora.micro_details.label',
    shortName: 'Micro Details',
  },
  {
    defaultWeight: 0.65,
    descKey: 'wb.lora.yottea_wai.desc',
    id: 'yottea_wai',
    labelKey: 'wb.lora.yottea_wai.label',
    shortName: '96YOTTEA',
  },
  {
    defaultWeight: 0.7,
    descKey: 'wb.lora.screencap.desc',
    id: 'screencap',
    labelKey: 'wb.lora.screencap.label',
    shortName: 'Anime Screencap',
  },
];

const COMMERCIAL_LORA_MAP = new Map<string, CommercialLoraOption>(
  COMMERCIAL_STYLE_LORAS.map((l) => [l.id, l]),
);

export const findCommercialLora = (id: string): CommercialLoraOption | undefined =>
  COMMERCIAL_LORA_MAP.get(id);

/** Returns the golden calibrated commercial LoRA stack for a given art style on `wai-illustrious-v17`. */
export function defaultLorasForArtStyle(artStyle: CharacterArtStyle): RecipeLoraWeight[] {
  switch (artStyle) {
    case 'korean_soft':
      return [
        { id: 'usnr_thin', weight: 0.7 },
        { id: 'semi_realism', weight: 0.35 },
        { id: 'micro_details', weight: 0.3 },
      ];
    case 'semi_impasto':
      return [
        { id: 'semi_realism', weight: 0.65 },
        { id: 'usnr_thin', weight: 0.45 },
        { id: 'micro_details', weight: 0.3 },
      ];
    case 'guofeng':
      return [
        { id: 'yottea_wai', weight: 0.65 },
        { id: 'micro_details', weight: 0.35 },
      ];
    case 'retro':
      return [{ id: 'screencap', weight: 0.7 }];
    case 'watercolor':
      return [
        { id: 'usnr_thin', weight: 0.55 },
        { id: 'yottea_wai', weight: 0.4 },
      ];
    default:
      return [];
  }
}

/** Compact display badge name for a character generation model id (for Community & Recipe cards). */
export function formatModelShortName(modelId: string | undefined | null): string {
  const id = (modelId ?? '').trim();
  if (!id) return 'WAI v17';
  if (id === WAI_ILLUSTRIOUS_V17_ID) return 'WAI v17';
  if (id === NETAYUME_LUMINA_V4_ID) return 'NetaYume v4';
  if (id === DEFAULT_MODEL.model || id.includes('nano-banana') || id.includes('gemini-3.1-flash-image')) return 'Nano Banana 3';
  if (id.startsWith('gpt-image-2.6')) return 'GPT Image 2.6';
  if (id.startsWith('gpt-image-2.5')) return 'GPT Image 2.5';
  if (id.startsWith('gpt-image')) return 'GPT Image';
  return id.length > 24 ? `${id.slice(0, 22)}…` : id;
}

export interface Live2dPoseTemplateMeta {
  defaultStrength: number;
  framing: CharacterFraming | null;
  id: Live2dPoseTemplate;
  labelKey: string;
  shortKey: string;
  tipKey: string;
}

export const LIVE2D_POSE_TEMPLATES: readonly Live2dPoseTemplateMeta[] = [
  {
    defaultStrength: 0.72,
    framing: null,
    id: 'none',
    labelKey: 'wb.pose.none',
    shortKey: 'wb.pose.none',
    tipKey: 'wb.pose.none.tip',
  },
  {
    defaultStrength: 0.72,
    framing: 'full',
    id: 'a_pose',
    labelKey: 'wb.pose.a_pose',
    shortKey: 'wb.pose.a_pose.short',
    tipKey: 'wb.pose.a_pose.tip',
  },
  {
    defaultStrength: 0.72,
    framing: 'half',
    id: 'half_live',
    labelKey: 'wb.pose.half_live',
    shortKey: 'wb.pose.half_live.short',
    tipKey: 'wb.pose.half_live.tip',
  },
  {
    defaultStrength: 0.7,
    framing: 'chibi',
    id: 'chibi_stand',
    labelKey: 'wb.pose.chibi_stand',
    shortKey: 'wb.pose.chibi_stand.short',
    tipKey: 'wb.pose.chibi_stand.tip',
  },
] as const;

const LIVE2D_POSE_SET = new Set<string>(LIVE2D_POSE_TEMPLATES.map((p) => p.id));

export const isLive2dPoseTemplate = (v: unknown): v is Live2dPoseTemplate =>
  typeof v === 'string' && LIVE2D_POSE_SET.has(v);

const COMFY_DIRECTIVE_RE = /\s*\[l2d:(?:style|loras|neg|hires|denoise|pose|pose_strength)=[^\]]*\]/gi;

/** Removes `[l2d:...]` worker control directives from a prompt string for display or translation. */
export const stripComfyDirectives = (prompt: string): string =>
  prompt.replace(COMFY_DIRECTIVE_RE, '').trim();

export interface ComfyDirectiveOptions {
  artStyle?: CharacterArtStyle;
  denoise?: number;
  hiresFix?: boolean;
  /** Pass explicit array (including `[]` to disable LoRAs), or `undefined` to let backend resolve from style. */
  loras?: readonly RecipeLoraWeight[];
  negativePrompt?: string;
  pose?: Live2dPoseTemplate;
  poseStrength?: number;
}

/**
 * Encodes structured Liblib-style generation controls as clean `[l2d:...]` directives at the tail
 * of the prompt so they survive LobeHub's standard OpenAI image proxy and are parsed & stripped
 * cleanly by the Modal ComfyUI worker before CLIP encoding.
 */
export function encodeComfyDirectives(prompt: string, opts: ComfyDirectiveOptions): string {
  const base = stripComfyDirectives(prompt);
  const tags: string[] = [];
  if (opts.artStyle) {
    tags.push(`[l2d:style=${opts.artStyle}]`);
  }
  if (opts.loras !== undefined) {
    const clean = opts.loras
      .filter((l) => COMMERCIAL_LORA_MAP.has(l.id) && Number.isFinite(l.weight))
      .slice(0, 3)
      .map((l) => `${l.id}:${Math.max(0.05, Math.min(1.2, l.weight)).toFixed(2)}`);
    tags.push(`[l2d:loras=${clean.length > 0 ? clean.join(',') : 'none'}]`);
  }
  if (typeof opts.hiresFix === 'boolean') {
    tags.push(`[l2d:hires=${opts.hiresFix ? 'on' : 'off'}]`);
  }
  if (typeof opts.denoise === 'number' && Number.isFinite(opts.denoise)) {
    tags.push(`[l2d:denoise=${Math.max(0.25, Math.min(0.95, opts.denoise)).toFixed(2)}]`);
  }
  if (opts.pose && opts.pose !== 'none' && isLive2dPoseTemplate(opts.pose)) {
    tags.push(`[l2d:pose=${opts.pose}]`);
    if (typeof opts.poseStrength === 'number' && Number.isFinite(opts.poseStrength)) {
      tags.push(`[l2d:pose_strength=${Math.max(0.25, Math.min(1.0, opts.poseStrength)).toFixed(2)}]`);
    }
  }
  const cleanNeg = (opts.negativePrompt ?? '').replaceAll('[', '').replaceAll(']', '').replaceAll(/\s+/g, ' ').trim();
  if (cleanNeg) {
    tags.push(`[l2d:neg=${cleanNeg.slice(0, 400)}]`);
  }
  return tags.length > 0 ? `${base} ${tags.join(' ')}` : base;
}

/** Appends a user negative prompt cleanly for natural-language image models (Nano Banana 3 / GPT Image). */
export function appendNaturalNegativePrompt(prompt: string, negativePrompt: string): string {
  const cleanNeg = negativePrompt.trim();
  if (!cleanNeg) return prompt;
  return `${prompt.trim()} Avoid: ${cleanNeg}.`;
}

export interface CharacterEngineMeta {
  badgeKey: string;
  bestForKey: string;
  descKey: string;
  isAnimeComfy: boolean;
  isPrimaryRecommended?: boolean;
  traitKeys: readonly string[];
}

/** Curated metadata for the proven anime / Live2D character-generation engines. */
export function describeCharacterEngine(model: Pick<ImageModelOption, 'id'>): CharacterEngineMeta | null {
  if (model.id === WAI_ILLUSTRIOUS_V17_ID) {
    return {
      badgeKey: 'wb.engine.badge.waiV17',
      bestForKey: 'wb.engine.bestFor.waiV17',
      descKey: 'wb.engine.desc.waiV17',
      isAnimeComfy: true,
      isPrimaryRecommended: true,
      traitKeys: ['wb.engine.trait.wai1', 'wb.engine.trait.wai2', 'wb.engine.trait.wai3'],
    };
  }
  if (model.id === NETAYUME_LUMINA_V4_ID) {
    return {
      badgeKey: 'wb.engine.badge.netayumeV4',
      bestForKey: 'wb.engine.bestFor.netayumeV4',
      descKey: 'wb.engine.desc.netayumeV4',
      isAnimeComfy: true,
      traitKeys: ['wb.engine.trait.neta1', 'wb.engine.trait.neta2', 'wb.engine.trait.neta3'],
    };
  }
  if (model.id === DEFAULT_MODEL.model) {
    return {
      badgeKey: 'wb.engine.badge.nanoBanana3',
      bestForKey: 'wb.engine.bestFor.nanoBanana3',
      descKey: 'wb.engine.desc.nanoBanana3',
      isAnimeComfy: false,
      traitKeys: ['wb.engine.trait.nb1', 'wb.engine.trait.nb2', 'wb.engine.trait.nb3'],
    };
  }
  if ((GPT_IMAGE_FLAGSHIP_IDS as readonly string[]).includes(model.id)) {
    return {
      badgeKey: 'wb.engine.badge.gptFlagship',
      bestForKey: 'wb.engine.bestFor.gptFlagship',
      descKey: 'wb.engine.desc.gptFlagship',
      isAnimeComfy: false,
      traitKeys: ['wb.engine.trait.gpt1', 'wb.engine.trait.gpt2', 'wb.engine.trait.gpt3'],
    };
  }
  if (isAnimeComfyModel(model.id)) {
    return {
      badgeKey: 'wb.engine.badge.anime',
      bestForKey: 'wb.engine.bestFor.anime',
      descKey: 'wb.engine.desc.anime',
      isAnimeComfy: true,
      traitKeys: ['wb.engine.trait.wai2', 'wb.engine.trait.neta2'],
    };
  }
  return null;
}

/**
 * Curates the LobeHub-hosted image model catalog down to models that excel at Live2D / anime character art:
 *   1. WAI Illustrious v17 — sharpest commercial anime illustration & fastest ComfyUI engine
 *   2. NetaYume Lumina v4  — highest multi-detail / natural-language prompt adherence & clean cel shading
 *   3. Nano Banana 3       — multi-reference editing, 2K/4K output, same lineage as AI layer split
 *   4. Latest GPT Image 2+ flagship (single best available) — stylized / chibi / complex props
 *
 * Legacy variants, redundant tiers, and photorealistic-biased models (FLUX, Imagen, Grok, Wanxiang, etc.)
 * are filtered out of LobeHub-hosted choices so creators pick confidently without guesswork.
 * User-configured custom providers (BYOK) are always preserved after curated LobeHub models.
 * Falls back to the full list if none of the curated LobeHub models exist in the current environment.
 */
export function curateCharacterImageModels(models: ImageModelOption[]): ImageModelOption[] {
  const lobehubModels = models.filter((m) => m.providerId === LOBEHUB_IMAGE_PROVIDER);
  const customModels = models.filter((m) => m.providerId !== LOBEHUB_IMAGE_PROVIDER);

  if (lobehubModels.length === 0) return models;

  const byId = new Map(lobehubModels.map((m) => [m.id, m]));
  const curated: ImageModelOption[] = [];

  for (const id of [WAI_ILLUSTRIOUS_V17_ID, NETAYUME_LUMINA_V4_ID, DEFAULT_MODEL.model]) {
    const found = byId.get(id);
    if (found) curated.push(found);
  }

  const gptFlagship = GPT_IMAGE_FLAGSHIP_IDS.map((id) => byId.get(id)).find(
    (m): m is ImageModelOption => Boolean(m),
  );
  if (gptFlagship) curated.push(gptFlagship);

  if (curated.length === 0) return models;
  return [...curated, ...customModels];
}

/** Returns `[WAI Illustrious v17, NetaYume Lumina v4]` when both anime ComfyUI engines are available. */
export function findDualComparePair(
  models: ImageModelOption[],
): [ImageModelOption, ImageModelOption] | null {
  const wai = models.find(
    (m) => m.providerId === LOBEHUB_IMAGE_PROVIDER && m.id === WAI_ILLUSTRIOUS_V17_ID,
  );
  const netayume = models.find(
    (m) => m.providerId === LOBEHUB_IMAGE_PROVIDER && m.id === NETAYUME_LUMINA_V4_ID,
  );
  return wai && netayume ? [wai, netayume] : null;
}

export const imageModelKey = (m: Pick<ImageModelOption, 'id' | 'providerId'>): string =>
  `${m.providerId}/${m.id}`;

export const DEFAULT_IMAGE_MODEL_KEY = `${DEFAULT_MODEL.provider}/${DEFAULT_MODEL.model}`;

export const FALLBACK_IMAGE_MODEL: ImageModelOption = {
  displayName: 'Nano Banana 3',
  id: DEFAULT_MODEL.model,
  parameters: {
    aspectRatio: { default: '3:4', enum: ['3:4', '2:3', '1:1'] },
    imageUrls: { maxCount: 4 },
    prompt: { default: '' },
    resolution: { default: '2K', enum: ['1K', '2K', '4K'] },
  },
  providerId: DEFAULT_MODEL.provider,
  providerName: 'LobeHub',
};

export interface RuntimeImageModelInput {
  displayName?: string | null;
  id: string;
  parameters?: ImageModelParamsSchema | null;
  pricing?: ModelPricing | null;
  providerId: string;
  type?: string | null;
  visible?: boolean | null;
}

export interface RuntimeImageStateInput {
  enabledAiModels?: RuntimeImageModelInput[] | null;
  enabledImageAiProviders?: { id: string; name?: string | null }[] | null;
}

/**
 * Extracts selectable image models from LobeHub's `aiProvider.getAiProviderRuntimeState` payload.
 * Mirrors `studio.lobehub.com`: LobeHub-hosted models come first (with Nano Banana 3 pinned first),
 * followed by any user-configured image providers in LobeHub's order.
 */
export function deriveImageModels(state: RuntimeImageStateInput | null | undefined): ImageModelOption[] {
  const providerName = new Map(
    (state?.enabledImageAiProviders ?? []).map((p) => [p.id, p.name || p.id]),
  );
  const seen = new Set<string>();
  const list: ImageModelOption[] = [];

  for (const m of state?.enabledAiModels ?? []) {
    if (m.type !== 'image' || m.visible === false) continue;
    const key = `${m.providerId}/${m.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    list.push({
      displayName: m.displayName || m.id,
      id: m.id,
      ...(m.parameters ? { parameters: m.parameters } : {}),
      ...(m.pricing ? { pricing: m.pricing } : {}),
      providerId: m.providerId,
      providerName: providerName.get(m.providerId) ?? (m.providerId === LOBEHUB_IMAGE_PROVIDER ? 'LobeHub' : m.providerId),
    });
  }

  return list.sort((a, b) => {
    const aDef = Number(a.providerId === DEFAULT_MODEL.provider && a.id === DEFAULT_MODEL.model);
    const bDef = Number(b.providerId === DEFAULT_MODEL.provider && b.id === DEFAULT_MODEL.model);
    if (aDef !== bDef) return bDef - aDef;
    return Number(b.providerId === LOBEHUB_IMAGE_PROVIDER) - Number(a.providerId === LOBEHUB_IMAGE_PROVIDER);
  });
}

/** Picks the active model: preferred key if still available, else WAI Illustrious v17, else Nano Banana 3, else first model, else fallback. */
export function pickDefaultImageModel(
  models: ImageModelOption[],
  preferredKey?: string | null,
): ImageModelOption {
  if (preferredKey) {
    const preferred = models.find((m) => imageModelKey(m) === preferredKey);
    if (preferred) return preferred;
  }
  const wai = models.find(
    (m) => m.providerId === LOBEHUB_IMAGE_PROVIDER && m.id === WAI_ILLUSTRIOUS_V17_ID,
  );
  if (wai) return wai;
  const def = models.find(
    (m) => m.providerId === DEFAULT_MODEL.provider && m.id === DEFAULT_MODEL.model,
  );
  return def ?? models[0] ?? FALLBACK_IMAGE_MODEL;
}

export interface ReferenceCapability {
  key: 'imageUrl' | 'imageUrls';
  max: number;
  required: boolean;
}

/**
 * Whether this model accepts a reference image for image-to-image generation, derived from its schema.
 * Returns null for text-to-image only models so the UI hides reference upload and never sends unsupported fields.
 */
export function referenceCapability(schema?: ImageModelParamsSchema): ReferenceCapability | null {
  if (!schema) return null;
  if (schema.imageUrls) {
    return {
      key: 'imageUrls',
      max: Math.max(1, schema.imageUrls.maxCount ?? 1),
      required: Boolean(schema.imageUrls.required),
    };
  }
  if (schema.imageUrl) {
    return {
      key: 'imageUrl',
      max: 1,
      required: Boolean(schema.imageUrl.required),
    };
  }
  return null;
}

const COMPOSER_KEYS = new Set([
  'prompt',
  'imageUrl',
  'imageUrls',
  'endImageUrl',
  'referenceAudioUrl',
  'image',
  'mask',
  'maskUrl',
]);

export type ImageParamControl = 'chips' | 'number' | 'seed' | 'slider' | 'text' | 'toggle';

export interface VisibleImageParam {
  advanced: boolean;
  constraint: ImageModelParamConstraint;
  control: ImageParamControl;
  key: string;
  labelKey?: string;
  unit?: string;
}

interface ParamMeta {
  advanced?: boolean;
  control: ImageParamControl;
  labelKey: string;
  unit?: string;
}

const PARAM_META: Record<string, ParamMeta> = {
  aspectRatio: { control: 'chips', labelKey: 'wb.ratio' },
  size: { control: 'chips', labelKey: 'wb.param.size' },
  resolution: { control: 'chips', labelKey: 'wb.quality' },
  quality: { control: 'chips', labelKey: 'wb.param.quality' },
  width: { control: 'slider', labelKey: 'wb.param.width', unit: 'px' },
  height: { control: 'slider', labelKey: 'wb.param.height', unit: 'px' },
  outputFormat: { advanced: true, control: 'chips', labelKey: 'wb.param.outputFormat' },
  promptExtend: { advanced: true, control: 'chips', labelKey: 'wb.param.promptExtend' },
  cfg: { advanced: true, control: 'slider', labelKey: 'wb.param.cfg' },
  steps: { advanced: true, control: 'slider', labelKey: 'wb.param.steps' },
  seed: { advanced: true, control: 'seed', labelKey: 'wb.param.seed' },
  watermark: { advanced: true, control: 'toggle', labelKey: 'wb.param.watermark' },
  webSearch: { advanced: true, control: 'toggle', labelKey: 'wb.param.webSearch' },
};

const PARAM_ORDER = Object.keys(PARAM_META);

const hasEnum = (c: ImageModelParamConstraint): boolean => Array.isArray(c.enum) && c.enum.length > 0;
const hasRange = (c: ImageModelParamConstraint): boolean => typeof c.min === 'number' && typeof c.max === 'number';

const inferControl = (c: ImageModelParamConstraint): ImageParamControl => {
  if (hasEnum(c)) return 'chips';
  if (typeof c.default === 'boolean') return 'toggle';
  if (hasRange(c)) return 'slider';
  if (typeof c.default === 'number' || typeof c.min === 'number' || typeof c.max === 'number') return 'number';
  return 'text';
};

const controlFits = (control: ImageParamControl, c: ImageModelParamConstraint): boolean => {
  if (hasEnum(c)) return control === 'chips';
  switch (control) {
    case 'chips':
      return false;
    case 'slider':
      return hasRange(c);
    case 'toggle':
      return typeof c.default === 'boolean';
    case 'text':
      return c.default === null || c.default === undefined || typeof c.default === 'string';
    default:
      return true;
  }
};

/** Returns the editable parameters for a model, ordered and partitioned into primary vs advanced controls. */
export function visibleImageParams(schema?: ImageModelParamsSchema): VisibleImageParam[] {
  if (!schema) return [];
  return Object.entries(schema)
    .filter(([key, constraint]) => !COMPOSER_KEYS.has(key) && constraint && typeof constraint === 'object')
    .map(([key, constraint]): VisibleImageParam => {
      const meta = PARAM_META[key];
      const control = meta && controlFits(meta.control, constraint) ? meta.control : inferControl(constraint);
      return {
        advanced: meta ? Boolean(meta.advanced) : true,
        constraint,
        control,
        key,
        ...(meta ? { labelKey: meta.labelKey, ...(meta.unit ? { unit: meta.unit } : {}) } : {}),
      };
    })
    .sort((a, b) => {
      const ai = PARAM_ORDER.indexOf(a.key);
      const bi = PARAM_ORDER.indexOf(b.key);
      return (ai === -1 ? PARAM_ORDER.length : ai) - (bi === -1 ? PARAM_ORDER.length : bi);
    });
}

const isValidValue = (value: unknown, c: ImageModelParamConstraint): boolean => {
  if (value === undefined || value === null || value === '') return false;
  if (hasEnum(c)) return c.enum!.includes(value as string | number);
  if (typeof c.default === 'boolean') return typeof value === 'boolean';
  if (typeof c.min === 'number' || typeof c.max === 'number' || typeof c.default === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) return false;
    if (typeof c.min === 'number' && value < c.min) return false;
    if (typeof c.max === 'number' && value > c.max) return false;
    return true;
  }
  return typeof value === 'string';
};

/**
 * Computes initial parameter values for a model schema, preserving compatible user choices from `prev`.
 * For character illustration framing, prefers `3:4` aspect ratio and `2K` resolution when available and no
 * explicit prior choice exists.
 */
export function extractImageParamDefaults(
  schema?: ImageModelParamsSchema,
  prev?: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!schema) return out;

  for (const [key, c] of Object.entries(schema)) {
    if (COMPOSER_KEYS.has(key) || !c || typeof c !== 'object') continue;
    if (prev && key !== 'seed' && isValidValue(prev[key], c)) {
      out[key] = prev[key];
      continue;
    }
    if (key === 'aspectRatio' && hasEnum(c) && c.enum!.includes('3:4')) {
      out[key] = '3:4';
      continue;
    }
    if (key === 'resolution' && hasEnum(c) && c.enum!.includes('2K')) {
      out[key] = '2K';
      continue;
    }
    if ('default' in c && c.default !== undefined) {
      out[key] = c.default;
      continue;
    }
    if (hasEnum(c)) {
      out[key] = c.enum![0];
    }
  }
  return out;
}

/** Formats an enum value for display (e.g. `1024x1536` -> `1024 × 1536`, `png` -> `PNG`). */
export function formatParamChoice(key: string, value: string | number, autoLabel = 'Auto'): string {
  if (value === 'auto' || value === 'adaptive') return autoLabel;
  if (key === 'size' && typeof value === 'string') return value.replace('x', ' × ');
  if (key === 'outputFormat' && typeof value === 'string') return value.toUpperCase();
  if (typeof value === 'string' && /^[a-z]/.test(value)) return value.charAt(0).toUpperCase() + value.slice(1);
  return String(value);
}

/** Humanizes an unknown camelCase schema key for fallback labels. */
export const humanizeParamKey = (key: string): string =>
  key.replaceAll(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());

/**
 * Builds the exact `params` object to send to LobeHub's `image.createImage` endpoint:
 * only includes keys supported by the model's schema, omitting unset values, and maps reference images
 * onto `imageUrls` or `imageUrl` according to model capability.
 */
export function buildImageGenerateParams(
  schema: ImageModelParamsSchema | undefined,
  values: Record<string, unknown>,
  referenceUrls?: string | string[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (schema) {
    for (const [key, value] of Object.entries(values)) {
      if (COMPOSER_KEYS.has(key) || !(key in schema)) continue;
      if (value === undefined || value === null || value === '') continue;
      out[key] = value;
    }
  } else {
    if (typeof values.aspectRatio === 'string' && values.aspectRatio) out.aspectRatio = values.aspectRatio;
    if (typeof values.resolution === 'string' && values.resolution) out.resolution = values.resolution;
  }

  const urls = Array.isArray(referenceUrls)
    ? referenceUrls.filter(Boolean)
    : referenceUrls
      ? [referenceUrls]
      : [];
  if (urls.length > 0) {
    const cap = referenceCapability(schema);
    if (cap?.key === 'imageUrls') out.imageUrls = urls.slice(0, cap.max);
    else if (cap?.key === 'imageUrl') out.imageUrl = urls[0];
  }
  return out;
}

/** Computes CSS `aspect-ratio` string for the preview container from active generation parameters. */
export function estimatePreviewAspectRatio(values: Record<string, unknown>): string {
  const ar = values.aspectRatio;
  if (typeof ar === 'string' && /^\d+\s*:\s*\d+$/.test(ar)) {
    return ar.replace(':', ' / ');
  }
  const size = values.size;
  if (typeof size === 'string') {
    const m = /^(\d+)\s*[x×]\s*(\d+)$/i.exec(size.trim());
    if (m) return `${m[1]} / ${m[2]}`;
  }
  const w = values.width;
  const h = values.height;
  if (typeof w === 'number' && typeof h === 'number' && w > 0 && h > 0) {
    return `${w} / ${h}`;
  }
  return '3 / 4';
}
