import { describe, expect, it } from 'vitest';

import { describeImageModelPrice, formatCredits, formatUsd, imageCredits, imagePriceUsd } from '../src/lib/imageCost.ts';

describe('image price', () => {
  it('uses a fixed per-image price', () => {
    expect(imagePriceUsd({ units: [{ name: 'imageGeneration', rate: 0.04, strategy: 'fixed', unit: 'image' }] })).toBe(0.04);
  });
  it('looks the price up by resolution and multi-parameter keys', () => {
    const pricing = { units: [{ lookup: { prices: { '1K': 0.07, '2K': 0.1 }, pricingParams: ['resolution'] }, name: 'imageGeneration', strategy: 'lookup' }] };
    expect(imagePriceUsd(pricing, { resolution: '2K' })).toBe(0.1);
    expect(imagePriceUsd(pricing, { resolution: '1K' })).toBe(0.07);

    const gptPricing = {
      units: [{ lookup: { prices: { high_1024x1536: 0.19, low_1024x1024: 0.011 }, pricingParams: ['quality', 'size'] }, name: 'imageGeneration', strategy: 'lookup' }],
    };
    expect(imagePriceUsd(gptPricing, { quality: 'high', size: '1024x1536' })).toBe(0.19);
    expect(imagePriceUsd(gptPricing, { quality: 'low', size: '1024x1024' })).toBe(0.011);
    expect(describeImageModelPrice(gptPricing)).toBe('$0.011–$0.19');
  });
  it('summarizes fixed, range, and approximate model prices cleanly', () => {
    expect(describeImageModelPrice({ units: [{ name: 'imageGeneration', rate: 0.04, strategy: 'fixed', unit: 'image' }] })).toBe('$0.04');
    expect(describeImageModelPrice({ approximatePricePerImage: 0.0336, units: [] })).toBe('≈ $0.0336');
    expect(describeImageModelPrice(null)).toBeNull();
  });
  it('falls back to the approximate price for token-billed models', () => {
    expect(imagePriceUsd({ approximatePricePerImage: 0.0336, units: [{ name: 'imageOutput', rate: 30, strategy: 'fixed', unit: 'millionTokens' }] })).toBe(0.0336);
  });
  it('adds the reference-image fee once per generated image', () => {
    const pricing = { units: [{ name: 'imageGeneration', rate: 0.04, strategy: 'fixed', unit: 'image' }, { name: 'imageInput', rate: 0.01, strategy: 'fixed', unit: 'image' }] };
    expect(imagePriceUsd(pricing, { inputImages: 2 })).toBeCloseTo(0.06);
  });
  it('has no price when the model carries none', () => {
    expect(imagePriceUsd(null)).toBeUndefined();
    expect(imagePriceUsd({ units: [] })).toBeUndefined();
    expect(imageCredits({ units: [] })).toBeUndefined();
  });
  it('converts dollars to credits at one millionth of a dollar and rounds up', () => {
    expect(imageCredits({ units: [{ name: 'imageGeneration', rate: 0.0336, strategy: 'fixed', unit: 'image' }] })).toBe(33_600);
    expect(formatCredits(33_600)).toBe('33,600');
  });
  it('shows credits as dollars with at least two decimals', () => {
    expect(formatUsd(44_000)).toBe('$0.044');
    expect(formatUsd(100_000)).toBe('$0.10');
    expect(formatUsd(33_600)).toBe('$0.0336');
    expect(formatUsd(1_500_000)).toBe('$1.50');
  });
});
