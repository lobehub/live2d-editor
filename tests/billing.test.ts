import { describe, expect, it } from 'vitest';
import { creditsUrl, isInsufficientCredits } from '../src/lib/billing.ts';

describe('billing', () => {
  it('spots credit failures', () => {
    expect(isInsufficientCredits('LobeHub did not start the generation (check your credits)')).toBe(true);
    expect(isInsufficientCredits('Insufficient credits')).toBe(true);
    expect(isInsufficientCredits('额度不足')).toBe(true);
    expect(isInsufficientCredits('network down')).toBe(false);
    expect(isInsufficientCredits(null)).toBe(false);
  });
  it('builds the top-up link', () => {
    expect(creditsUrl('https://lobehub.com/', null)).toBe('https://lobehub.com/settings/credits');
    expect(creditsUrl('https://lobehub.com', 'acme')).toBe('https://lobehub.com/acme/settings/credits');
  });
});
