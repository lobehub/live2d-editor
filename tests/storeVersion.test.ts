import { describe, expect, it } from 'vitest';

import {
  computeStoreCharge,
  formatUsdCents,
  isValidStorePriceCents,
  normalizeStoreSlug,
  parseUsdToCents,
} from '../src/core/storeVersion.ts';

describe('storeVersion pricing & slug helpers', () => {
  it('validates USD price cents and computes Stripe fee breakdown', () => {
    expect(isValidStorePriceCents(0)).toBe(true);
    expect(isValidStorePriceCents(199)).toBe(true);
    expect(isValidStorePriceCents(50_000)).toBe(true);
    expect(isValidStorePriceCents(198)).toBe(false);
    expect(isValidStorePriceCents(50_001)).toBe(false);
    expect(parseUsdToCents('4.99')).toBe(499);
    expect(parseUsdToCents('$19.99')).toBe(1999);
    expect(parseUsdToCents('4.999')).toBeNull();
    expect(formatUsdCents(499)).toBe('$4.99');
    expect(computeStoreCharge(499)).toEqual({ creditedCents: 454, feeCents: 45, totalCents: 499 });
  });

  it('normalizes store slugs to lobe-pet-admin character slug rules', () => {
    expect(normalizeStoreSlug('My_Cool_Char 01')).toBe('my-cool-char-01');
    expect(normalizeStoreSlug('ab')).toBe('');
    expect(normalizeStoreSlug('a'.repeat(60))).toHaveLength(40);
  });
});
