import { describe, expect, it } from 'vitest';

import {
  buildImageGenerateParams,
  DEFAULT_IMAGE_MODEL_KEY,
  deriveImageModels,
  estimatePreviewAspectRatio,
  extractImageParamDefaults,
  FALLBACK_IMAGE_MODEL,
  imageModelKey,
  pickDefaultImageModel,
  referenceCapability,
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

  it('picks preferred model when available and falls back to Nano Banana 3 or fallback model', () => {
    const models = [
      { displayName: 'GPT Image 1.5', id: 'gpt-image-1.5', providerId: 'lobehub' },
      { displayName: 'Nano Banana 3', id: 'gemini-nano-banana-3:image', providerId: 'lobehub' },
    ];
    expect(imageModelKey(pickDefaultImageModel(models, 'lobehub/gpt-image-1.5'))).toBe('lobehub/gpt-image-1.5');
    expect(imageModelKey(pickDefaultImageModel(models, 'lobehub/removed-model'))).toBe(DEFAULT_IMAGE_MODEL_KEY);
    expect(pickDefaultImageModel([])).toEqual(FALLBACK_IMAGE_MODEL);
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
});
