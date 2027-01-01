/** One LobeHub credit is one millionth of a US dollar (the same unit the account's balance and spend logs use). */
export const CREDITS_PER_DOLLAR = 1_000_000;

interface PricingUnit {
  lookup?: { prices?: Record<string, number>; pricingParams?: string[] };
  name: string;
  rate?: number;
  strategy: string;
  tiers?: { rate: number; upTo: number | 'infinity' }[];
  unit?: string;
}

export interface ModelPricing {
  approximatePricePerImage?: number;
  currency?: string;
  units: PricingUnit[];
}

export type ImagePriceParams = Record<string, unknown> & {
  inputImages?: number;
  resolution?: string;
};

/**
 * What one generated image costs in US dollars, read the way LobeHub's own billing reads it: a fixed per-image price,
 * a lookup keyed by generation parameters (for example resolution, quality, or size), or the model's approximate price
 * when it is billed by tokens. Reference images sent with the request can add an input fee. Undefined when the model has
 * no usable price.
 */
export function imagePriceUsd(pricing: ModelPricing | null | undefined, params: ImagePriceParams = {}): number | undefined {
  if (!pricing) return undefined;
  const gen = pricing.units.find((u) => u.name === 'imageGeneration');
  let price: number | undefined;
  if (gen?.strategy === 'fixed' && gen.unit === 'image' && typeof gen.rate === 'number') price = gen.rate;
  else if (gen?.strategy === 'lookup') {
    const keys = gen.lookup?.pricingParams ?? [];
    const values = keys.map((k) => {
      const v = params[k];
      return v === undefined || v === null || v === '' ? undefined : String(v);
    });
    if (keys.length && values.every((v) => v !== undefined)) {
      const found = gen.lookup?.prices?.[values.join('_')];
      if (typeof found === 'number') price = found;
    }
  }
  price ??= typeof pricing.approximatePricePerImage === 'number' ? pricing.approximatePricePerImage : undefined;
  if (price === undefined) return undefined;
  const input = pricing.units.find((u) => u.name === 'imageInput' && u.strategy === 'fixed' && u.unit === 'image');
  if (input && typeof input.rate === 'number' && params.inputImages) price += input.rate * params.inputImages;
  return price;
}

export const imageCredits = (pricing: ModelPricing | null | undefined, params: ImagePriceParams = {}): number | undefined => {
  const usd = imagePriceUsd(pricing, params);
  return usd === undefined ? undefined : Math.ceil(usd * CREDITS_PER_DOLLAR);
};

const CURRENCY_SYMBOL: Record<string, string> = { CNY: '¥', EUR: '€', USD: '$' };

const formatShortMoney = (value: number, currency?: string): string => {
  const symbol = CURRENCY_SYMBOL[currency ?? 'USD'] ?? `${currency} `;
  const text = value >= 10 ? String(Math.round(value * 100) / 100) : String(Number(value.toPrecision(3)));
  return `${symbol}${text}`;
};

/** Compact per-image price summary for model pickers (e.g. `$0.04`, `$0.03–$0.12`, `≈ $0.034`), or null when unknown. */
export function describeImageModelPrice(pricing?: ModelPricing | null): string | null {
  if (!pricing) return null;
  const unit = pricing.units?.find((u) => u.name === 'imageGeneration');
  let rates: number[] = [];
  if (unit?.strategy === 'fixed' && typeof unit.rate === 'number') rates = [unit.rate];
  else if (unit?.strategy === 'lookup') rates = Object.values(unit.lookup?.prices ?? {}).filter((v): v is number => typeof v === 'number');
  else if (unit?.strategy === 'tiered') rates = (unit.tiers ?? []).map((t) => t.rate).filter((v): v is number => typeof v === 'number');

  if (unit && unit.unit !== 'millionTokens' && rates.length > 0) {
    const low = Math.min(...rates);
    const high = Math.max(...rates);
    const lo = formatShortMoney(low, pricing.currency);
    const hi = formatShortMoney(high, pricing.currency);
    return low === high ? lo : `${lo}–${hi}`;
  }
  if (typeof pricing.approximatePricePerImage === 'number') {
    return `≈ ${formatShortMoney(pricing.approximatePricePerImage, pricing.currency)}`;
  }
  return null;
}

/** `134000` → "134,000" (the unit LobeHub shows for balances). */
export const formatCredits = (credits: number): string => credits.toLocaleString('en-US');

/** `44000` credits → "$0.044": two decimals at least, more only when the price needs them. */
export const formatUsd = (credits: number): string => {
  const usd = credits / CREDITS_PER_DOLLAR;
  const text = usd.toFixed(4).replace(/0+$/, '');
  const [whole, frac = ''] = text.split('.');
  return `$${whole}.${frac.padEnd(2, '0')}`;
};
