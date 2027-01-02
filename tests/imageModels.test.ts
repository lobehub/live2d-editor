import { describe, expect, it } from 'vitest';

import {
  appendNaturalNegativePrompt,
  buildImageGenerateParams,
  COMMERCIAL_STYLE_LORAS,
  curateCharacterImageModels,
  DEFAULT_IMAGE_MODEL_KEY,
  defaultLorasForArtStyle,
  deriveImageModels,
  describeCharacterEngine,
  encodeComfyDirectives,
  estimatePreviewAspectRatio,
  extractImageParamDefaults,
  FALLBACK_IMAGE_MODEL,
  findDualComparePair,
  formatModelShortName,
  imageModelKey,
  isAnimeComfyModel,
  pickDefaultImageModel,
  referenceCapability,
  stripComfyDirectives,
  styleLoraHintKey,
  visibleImageParams,
} from '../src/lib/imageModels.ts';

describe('image model catalog derivation & defaults', () => {
  it('filters visible image models, puts Nano Banana 3 first, then LobeHub hosted, then custom providers', () => {
    const models = deriveImageModels({
      enabledAiModels: [
        { displayName: 'GPT-5', id: 'gpt-5', providerId: 'lobehub', type: 'chat' },
        { displayName: 'Hidden Img', id: 'hidden-img', providerId: 'lobehub', type: 'image', visible: false },
        { displayName: 'Flux Pro', id: 'flux-pro', providerId: 'fal', type: 'image' },
        { displayName: 'GPT Image 1.5', id: 'gpt-image-1.5', providerId: 'lobehub', type: 'image' },
        { displayName: 'Nano Banana 3', id: 'gemini-nano-banana-3:image', providerId: 'lobehub', type: 'image' },
        { displayName: 'Seedream 5', id: 'seedream-5-0-260128', providerId: 'lobehub', type: 'image' },
      ],
      enabledImageAiProviders: [
        { id: 'fal', name: 'Fal AI' },
        { id: 'lobehub', name: 'LobeHub' },
      ],
    });

    expect(models.map(imageModelKey)).toEqual([
      DEFAULT_IMAGE_MODEL_KEY,
      'lobehub/gpt-image-1.5',
      'lobehub/seedream-5-0-260128',
      'fal/flux-pro',
    ]);
    expect(models[3].providerName).toBe('Fal AI');
  });

  it('picks preferred model when available, prefers WAI Illustrious v17 by default, else Nano Banana 3 or fallback', () => {
    const models = [
      { displayName: 'GPT Image 1.5', id: 'gpt-image-1.5', providerId: 'lobehub' },
      { displayName: 'Nano Banana 3', id: 'gemini-nano-banana-3:image', providerId: 'lobehub' },
    ];
    expect(imageModelKey(pickDefaultImageModel(models, 'lobehub/gpt-image-1.5'))).toBe('lobehub/gpt-image-1.5');
    expect(imageModelKey(pickDefaultImageModel(models, 'lobehub/removed-model'))).toBe(DEFAULT_IMAGE_MODEL_KEY);
    expect(pickDefaultImageModel([])).toEqual(FALLBACK_IMAGE_MODEL);

    const withAnime = [
      ...models,
      { displayName: 'WAI Illustrious v17', id: 'wai-illustrious-v17', providerId: 'lobehub' },
    ];
    expect(imageModelKey(pickDefaultImageModel(withAnime))).toBe('lobehub/wai-illustrious-v17');
  });

  it('curates LobeHub character models to top 4 proven engines while preserving custom providers and safe fallback', () => {
    const raw = [
      { displayName: 'Nano Banana 3', id: 'gemini-nano-banana-3:image', providerId: 'lobehub' },
      { displayName: 'Nano Banana 2 Lite', id: 'gemini-3.1-flash-lite-image:image', providerId: 'lobehub' },
      { displayName: 'Nano Banana Pro', id: 'gemini-3-pro-image-preview:image', providerId: 'lobehub' },
      { displayName: 'GPT Image 1', id: 'gpt-image-1', providerId: 'lobehub' },
      { displayName: 'GPT Image 2', id: 'gpt-image-2', providerId: 'lobehub' },
      { displayName: 'GPT Image 2.6 Sunburst', id: 'gpt-image-2.6-sunburst', providerId: 'lobehub' },
      { displayName: 'FLUX.1 Pro', id: 'flux-pro', providerId: 'lobehub' },
      { displayName: 'Seedream 5', id: 'seedream-5-0-260128', providerId: 'lobehub' },
      { displayName: 'NetaYume Lumina v4', id: 'netayume-lumina-v4', providerId: 'lobehub' },
      { displayName: 'WAI Illustrious v17', id: 'wai-illustrious-v17', providerId: 'lobehub' },
      { displayName: 'Custom Fal', id: 'flux-dev', providerId: 'fal', providerName: 'Fal AI' },
    ];

    const curated = curateCharacterImageModels(raw);
    expect(curated.map(imageModelKey)).toEqual([
      'lobehub/wai-illustrious-v17',
      'lobehub/netayume-lumina-v4',
      'lobehub/gemini-nano-banana-3:image',
      'lobehub/gpt-image-2.6-sunburst',
      'fal/flux-dev',
    ]);

    const pair = findDualComparePair(curated);
    expect(pair?.map((m) => m.id)).toEqual(['wai-illustrious-v17', 'netayume-lumina-v4']);
    expect(isAnimeComfyModel('wai-illustrious-v17')).toBe(true);
    expect(isAnimeComfyModel('netayume-lumina-v4')).toBe(true);
    expect(isAnimeComfyModel('gemini-nano-banana-3:image')).toBe(false);
    const waiMeta = describeCharacterEngine({ id: 'wai-illustrious-v17' });
    expect(waiMeta?.isPrimaryRecommended).toBe(true);
    expect(waiMeta?.traitKeys.length).toBeGreaterThanOrEqual(2);
    expect(waiMeta?.bestForKey).toBe('wb.engine.bestFor.waiV17');
    expect(describeCharacterEngine({ id: 'netayume-lumina-v4' })?.traitKeys.length).toBeGreaterThanOrEqual(2);
    expect(describeCharacterEngine({ id: 'gemini-nano-banana-3:image' })?.traitKeys.length).toBeGreaterThanOrEqual(2);
    expect(describeCharacterEngine({ id: 'gpt-image-2.6-sunburst' })?.traitKeys.length).toBeGreaterThanOrEqual(2);
    expect(describeCharacterEngine({ id: 'flux-pro' })).toBeNull();
    expect(styleLoraHintKey('wai-illustrious-v17', 'semi_impasto')).toBe('wb.style.loraSemiImpasto');
    expect(styleLoraHintKey('wai-illustrious-v17', 'korean_soft')).toBe('wb.style.loraKoreanSoft');
    expect(styleLoraHintKey('wai-illustrious-v17', 'guofeng')).toBe('wb.style.loraGuofeng');
    expect(styleLoraHintKey('wai-illustrious-v17', 'retro')).toBe('wb.style.loraRetro');
    expect(styleLoraHintKey('wai-illustrious-v17', 'watercolor')).toBe('wb.style.loraWatercolor');
    expect(styleLoraHintKey('wai-illustrious-v17', 'cel')).toBeNull();
    expect(styleLoraHintKey('wai-illustrious-v17', 'cyber')).toBeNull();
    expect(styleLoraHintKey('netayume-lumina-v4', 'semi_impasto')).toBeNull();
    expect(styleLoraHintKey('netayume-lumina-v4', 'semi_impasto', true)).toBe('wb.style.loraSemiImpasto');
    expect(styleLoraHintKey('netayume-lumina-v4', 'retro', true)).toBe('wb.style.loraRetro');

    // Falls back to original list if no curated LobeHub models exist
    const nonCuratedOnly = [{ displayName: 'Legacy', id: 'legacy-img', providerId: 'lobehub' }];
    expect(curateCharacterImageModels(nonCuratedOnly)).toEqual(nonCuratedOnly);
  });
});

describe('image model parameter schemas & reference capability', () => {
  it('distinguishes multi-image (imageUrls), single-image (imageUrl), and text-only models', () => {
    expect(referenceCapability({ imageUrls: { maxCount: 4 }, prompt: { default: '' } })).toEqual({
      key: 'imageUrls',
      max: 4,
      required: false,
    });
    expect(referenceCapability({ imageUrl: { required: true }, prompt: { default: '' } })).toEqual({
      key: 'imageUrl',
      max: 1,
      required: true,
    });
    expect(referenceCapability({ aspectRatio: { enum: ['1:1', '3:4'] }, prompt: { default: '' } })).toBeNull();
    expect(referenceCapability(undefined)).toBeNull();
  });

  it('preserves compatible user choices across model switches and drops unsupported params', () => {
    const gptImageSchema = {
      imageUrls: { maxCount: 4 },
      prompt: { default: '' },
      quality: { default: 'medium', enum: ['low', 'medium', 'high'] },
      size: { default: '1024x1536', enum: ['auto', '1024x1024', '1024x1536', '1536x1024'] },
    };
    const defaults = extractImageParamDefaults(gptImageSchema, { aspectRatio: '3:4', quality: 'high', resolution: '4K' });
    expect(defaults).toEqual({ quality: 'high', size: '1024x1536' });

    const payload = buildImageGenerateParams(gptImageSchema, { ...defaults, aspectRatio: '3:4', resolution: '4K' }, 'https://cdn.test/ref.png');
    expect(payload).toEqual({
      imageUrls: ['https://cdn.test/ref.png'],
      quality: 'high',
      size: '1024x1536',
    });
  });

  it('maps single-image reference to imageUrl and omits reference for text-to-image only models', () => {
    const singleRefSchema = { aspectRatio: { default: '1:1', enum: ['1:1', '3:4'] }, imageUrl: {}, prompt: { default: '' } };
    expect(buildImageGenerateParams(singleRefSchema, { aspectRatio: '3:4' }, 'https://cdn.test/ref.png')).toEqual({
      aspectRatio: '3:4',
      imageUrl: 'https://cdn.test/ref.png',
    });

    const textOnlySchema = { aspectRatio: { default: '1:1', enum: ['1:1', '3:4'] }, prompt: { default: '' } };
    expect(buildImageGenerateParams(textOnlySchema, { aspectRatio: '3:4' }, 'https://cdn.test/ref.png')).toEqual({
      aspectRatio: '3:4',
    });
  });

  it('partitions primary vs advanced params and derives preview aspect ratios', () => {
    const schema = {
      aspectRatio: { default: '1:1', enum: ['1:1', '3:4', '16:9'] },
      cfg: { default: 5, max: 10, min: 1, step: 0.5 },
      prompt: { default: '' },
      resolution: { default: '2K', enum: ['1K', '2K'] },
      seed: {},
      watermark: { default: false },
    };
    const params = visibleImageParams(schema);
    expect(params.filter((p) => !p.advanced).map((p) => p.key)).toEqual(['aspectRatio', 'resolution']);
    expect(params.filter((p) => p.advanced).map((p) => p.key)).toEqual(['cfg', 'seed', 'watermark']);

    expect(estimatePreviewAspectRatio({ aspectRatio: '16:9' })).toBe('16 / 9');
    expect(estimatePreviewAspectRatio({ size: '1024x1536' })).toBe('1024 / 1536');
    expect(estimatePreviewAspectRatio({ height: 1280, width: 768 })).toBe('768 / 1280');
    expect(estimatePreviewAspectRatio({ aspectRatio: 'auto' })).toBe('3 / 4');
  });

  it('encodes & strips Liblib ComfyUI directives, maps style LoRA defaults, and formats short engine names', () => {
    expect(COMMERCIAL_STYLE_LORAS.map((l) => l.id)).toEqual([
      'usnr_thin',
      'semi_realism',
      'micro_details',
      'yottea_wai',
      'screencap',
    ]);
    expect(defaultLorasForArtStyle('korean_soft')).toEqual([
      { id: 'usnr_thin', weight: 0.7 },
      { id: 'semi_realism', weight: 0.35 },
      { id: 'micro_details', weight: 0.3 },
    ]);
    expect(defaultLorasForArtStyle('cel')).toEqual([]);

    const encoded = encodeComfyDirectives('1girl, solo, silver hair', {
      artStyle: 'korean_soft',
      denoise: 0.62,
      hiresFix: false,
      loras: [
        { id: 'usnr_thin', weight: 0.75 },
        { id: 'unknown_bad', weight: 0.9 },
        { id: 'micro_details', weight: 0.3 },
      ],
      negativePrompt: 'glasses, [hat]',
      pose: 'a_pose',
      poseStrength: 0.76,
    });
    expect(encoded).toContain('[l2d:style=korean_soft]');
    expect(encoded).toContain('[l2d:loras=usnr_thin:0.75,micro_details:0.30]');
    expect(encoded).toContain('[l2d:hires=off]');
    expect(encoded).toContain('[l2d:denoise=0.62]');
    expect(encoded).toContain('[l2d:pose=a_pose]');
    expect(encoded).toContain('[l2d:pose_strength=0.76]');
    expect(encoded).toContain('[l2d:neg=glasses, hat]');
    expect(stripComfyDirectives(encoded)).toBe('1girl, solo, silver hair');

    // `pose: 'none'` never emits OpenPose directives
    expect(encodeComfyDirectives('1girl', { pose: 'none', poseStrength: 0.8 })).not.toContain('[l2d:pose');

    // Explicit empty LoRA list encodes `none` so backend disables style LoRAs
    expect(encodeComfyDirectives('1girl', { loras: [] })).toContain('[l2d:loras=none]');

    expect(appendNaturalNegativePrompt('1girl, dress', 'glasses, hat')).toBe('1girl, dress Avoid: glasses, hat.');
    expect(formatModelShortName('wai-illustrious-v17')).toBe('WAI v17');
    expect(formatModelShortName('netayume-lumina-v4')).toBe('NetaYume v4');
    expect(formatModelShortName('gemini-nano-banana-3:image')).toBe('Nano Banana 3');
    expect(formatModelShortName('gpt-image-2.6-sunburst')).toBe('GPT Image 2.6');
  });
});
