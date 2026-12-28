import type { Values } from './params.ts';

export interface PartEffects {
  /** emissive LED glow on cyan / lime pixels (cat ears) */
  led: number;
  /** brightening of eye sparkles (highlights, starry eyes) */
  sparkle: number;
}

const NONE: PartEffects = { led: 0, sparkle: 0 };

/** shader-side effects of a part for the given parameters (ported from the reference studio's fragment shader inputs) */
export function partEffects(id: string, v: Values): PartEffects {
  const k = id.toLowerCase();
  if (k.startsWith('cat_ear')) return { led: Math.max(0, ((v.ParamCatEarGlow ?? 0.9) - 0.45) * 0.95), sparkle: 0 };
  if (/highlight|starry|fx_sparkle/.test(k)) {
    const smile = ((v.ParamEyeLSmile ?? 0) + (v.ParamEyeRSmile ?? 0)) * 0.35;
    return { led: 0, sparkle: 0.7 + smile + (v.ParamEyeStarry ?? 0) * 0.45 + (v.ParamFxSparkle ?? 0) * 0.35 };
  }
  return NONE;
}
