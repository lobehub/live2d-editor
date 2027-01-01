export const VERSION_RE = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;
/** Matches lobe-pet-admin CATEGORY_RULES.characters limits so valid form inputs never fail server validation. */
export const STORE_SLUG_RE = /^[a-z0-9][a-z0-9-]{2,39}$/;
export const STORE_NAME_MAX = 40;
export const STORE_DESCRIPTION_MAX = 200;
export const STORE_CREDIT_MAX = 60;

export const STORE_PRICE_MIN_CENTS = 199;
export const STORE_PRICE_MAX_CENTS = 50_000;
export const STORE_PRICE_PRESETS_CENTS = [199, 499, 999, 1999] as const;
const STRIPE_FEE_RATE_BPS = 290;
const STRIPE_FEE_FIXED_CENTS = 30;

export const isValidStorePriceCents = (cents: number): boolean =>
  Number.isSafeInteger(cents) && (cents === 0 || (cents >= STORE_PRICE_MIN_CENTS && cents <= STORE_PRICE_MAX_CENTS));

export const parseUsdToCents = (raw: string): number | null => {
  const clean = raw.trim().replace(/^\$/, '');
  if (!clean) return 0;
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  const n = Number(clean);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
};

export const formatUsdCents = (cents: number): string => (cents <= 0 ? '$0.00' : `$${(cents / 100).toFixed(2)}`);

export const computeStoreCharge = (totalCents: number): { creditedCents: number; feeCents: number; totalCents: number } => {
  if (!Number.isSafeInteger(totalCents) || totalCents <= 0) return { creditedCents: 0, feeCents: 0, totalCents: 0 };
  const pct = Math.floor((totalCents * STRIPE_FEE_RATE_BPS + 9999) / 10_000);
  const feeCents = Math.min(totalCents, pct + STRIPE_FEE_FIXED_CENTS);
  return { creditedCents: Math.max(0, totalCents - feeCents), feeCents, totalCents };
};

export const normalizeStoreSlug = (raw: string): string => {
  const s = raw.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return STORE_SLUG_RE.test(s) ? s : '';
};

/** the next patch version after the highest one already submitted under an id (1.0.0 for a new one) */
export const nextVersion = (mine: { versions: { version: string }[] } | undefined): string => {
  const all = (mine?.versions ?? [])
    .map((v) => v.version)
    .filter((v) => VERSION_RE.test(v))
    .map((v) => v.split('.').map(Number) as [number, number, number]);
  if (!all.length) return '1.0.0';
  const top = all.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]).at(-1)!;
  return `${top[0]}.${top[1]}.${top[2] + 1}`;
};
