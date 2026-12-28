import type { Values } from './params.ts';

/**
 * Parameter-driven visibility of alternative face layers (closed / smiling / starry eyes, mouth shapes).
 * Layer roles are recognised from part ids, so both the generator's own parts (`eye_l_closed`, `mouth_open` …)
 * and fine-grained Live2D layer sets (`eye_L_sclera`, `eye_R_closed`, `mouth_lip_open`, `mouth_pout` …) work.
 * A base layer only fades out when the layer that replaces it exists in the rig.
 */

export const VARIANT_IDS = ['eye_l_closed', 'eye_l_smile', 'eye_r_closed', 'eye_r_smile', 'mouth_open', 'mouth_o', 'mouth_smile'] as const;
export type VariantId = (typeof VARIANT_IDS)[number];

const c01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);
const ss = (t: number) => t * t * (3 - 2 * t);

export type Side = 'L' | 'R';

export type FxKind = 'tear' | 'sweat' | 'anger' | 'sparkle' | 'heart' | 'gloom';

export type FaceRole =
  | { kind: 'eyeBase'; side: Side }
  | { kind: 'eyeClosed'; side: Side }
  | { kind: 'eyeSmile'; side: Side }
  | { kind: 'eyeStarry'; side: Side }
  | { kind: 'eyeCrease'; side: Side }
  | { kind: 'mouthBase' }
  | { kind: 'mouthLipUpper' }
  | { kind: 'mouthLipLower' }
  | { kind: 'mouthOpen' }
  | { kind: 'mouthCavity' }
  | { kind: 'mouthA' }
  | { kind: 'mouthI' }
  | { kind: 'mouthTeeth' }
  | { kind: 'mouthTeethUpper' }
  | { kind: 'mouthTeethLower' }
  | { kind: 'mouthTongue' }
  | { kind: 'mouthPout' }
  | { kind: 'mouthSmile' }
  | { kind: 'fx'; fxKind: FxKind };

/** which face-layer role a part id plays (null = not a swappable face layer) */
export function faceRole(id: string): FaceRole | null {
  const m = /^eye_([lr])(?:_(.+))?$/i.exec(id);
  if (m) {
    const side = m[1].toUpperCase() as Side;
    const what = (m[2] ?? '').toLowerCase();
    if (what === 'closed') return { kind: 'eyeClosed', side };
    if (what === 'smile') return { kind: 'eyeSmile', side };
    if (what === 'starry') return { kind: 'eyeStarry', side };
    if (what === 'crease' || what === 'eyelid_crease') return { kind: 'eyeCrease', side };
    return { kind: 'eyeBase', side }; // eye_l, eye_L_sclera, iris, pupil, shadow, highlight_*, lashes_*
  }
  const lc = id.toLowerCase();
  if (lc.startsWith('fx_tear')) return { kind: 'fx', fxKind: 'tear' };
  if (lc === 'fx_sweat') return { kind: 'fx', fxKind: 'sweat' };
  if (lc === 'fx_anger') return { kind: 'fx', fxKind: 'anger' };
  if (lc === 'fx_sparkle') return { kind: 'fx', fxKind: 'sparkle' };
  if (lc === 'fx_heart') return { kind: 'fx', fxKind: 'heart' };
  if (lc === 'fx_gloom') return { kind: 'fx', fxKind: 'gloom' };
  switch (lc) {
    case 'mouth':
    case 'mouth_closed':
    case 'mouth_lip': return { kind: 'mouthBase' }; // the lips lie over the cavity and stay while the cavity fills in
    case 'mouth_lip_upper': return { kind: 'mouthLipUpper' };
    case 'mouth_lip_lower': return { kind: 'mouthLipLower' };
    case 'mouth_open':
    case 'mouth_lip_open': return { kind: 'mouthOpen' };
    case 'mouth_tongue': return { kind: 'mouthTongue' };
    case 'mouth_cavity': return { kind: 'mouthCavity' };
    case 'mouth_teeth': return { kind: 'mouthTeeth' };
    case 'mouth_teeth_upper': return { kind: 'mouthTeethUpper' };
    case 'mouth_teeth_lower': return { kind: 'mouthTeethLower' };
    case 'mouth_a': return { kind: 'mouthA' };
    case 'mouth_i': return { kind: 'mouthI' };
    case 'mouth_o':
    case 'mouth_pout': return { kind: 'mouthPout' };
    case 'mouth_smile': return { kind: 'mouthSmile' };
  }
  return null;
}

export const isVariant = (id: string): boolean => {
  const r = faceRole(id);
  return (
    !!r &&
    r.kind !== 'eyeBase' &&
    r.kind !== 'mouthBase' &&
    r.kind !== 'mouthLipUpper' &&
    r.kind !== 'mouthLipLower' &&
    id !== 'eye_l' &&
    id !== 'eye_r'
  );
};

export interface Visibility {
  /** closedness per eye (0 open … 1 closed) */
  closed: Record<Side, number>;
  smile: Record<Side, number>;
  starry: number;
  /** open-mouth layers (shown when the mouth opens without a rounded shape) */
  mouthOpen: number;
  /** the dark mouth interior: follows how far the mouth is open, whichever mouth shape is shown on top */
  cavity: number;
  /** wide-open 'ah' and teeth 'ee' mouths */
  mouthA: number;
  mouthI: number;
  /** rounded 'o' / pout layers */
  mouthPout: number;
  mouthSmile: number;
  mouthBase: number;
  teeth: number;
  has: ReadonlySet<string> | undefined;
}

/** compute the per-frame layer visibility; `has` = ids of the parts that exist in the rig */
export function visibility(v: Values, has?: ReadonlySet<string>): Visibility {
  const lc = has ? new Set([...has].map((i) => i.toLowerCase())) : null;
  const h = (id: string) => !lc || lc.has(id);
  const anyOf = (...ids: string[]) => !lc || ids.some((i) => lc.has(i));
  const side = (s: Side) => {
    const p = s.toLowerCase();
    const open = v[`ParamEye${s}Open`] ?? 1;
    const smileRaw = c01(v[`ParamEye${s}Smile`] ?? 0);
    const hasSmile = h(`eye_${p}_smile`);
    const hasClosed = h(`eye_${p}_closed`);
    // a smile layer shows by itself; without one a wide smile reads as closed eyes
    // narrow hand-over (0.3 → 0.55): a gentle smile (the "smug" preset, 0.2) keeps the open eye as is, with no half-faded smile arc re-pasted on top
    const smile = hasSmile ? c01((smileRaw - 0.3) / 0.25) : 0;
    // the closed layer takes over only once the open eye has bent shut (narrow hand-over window) rather than cross-fading over a wide range
    const ze = Math.max(c01((0.14 - open) / 0.08), hasSmile ? 0 : c01((smileRaw - 0.55) / 0.3));
    return { closed: hasClosed ? c01(ze) : 0, smile };
  };
  const L = side('L');
  const R = side('R');
  const open = c01(v.ParamMouthOpenY ?? 0);
  const form = v.ParamMouthForm ?? 0.25;
  const funnel = c01(v.ParamMouthFunnel ?? 0);
  const pucker = c01(v.ParamMouthPucker ?? 0);
  const la = c01(Math.max((pucker - 0.3) * 2.2, (funnel - 0.42) * 2.1));
  const da = ss(c01((open - 0.04) * 5));
  const hasOpen = anyOf('mouth_open', 'mouth_lip_open');
  const hasPout = anyOf('mouth_o', 'mouth_pout');
  const pout = hasPout ? da * la : 0;
  const hasA = !!lc && lc.has('mouth_a'); // only when the rig really has them
  const hasI = !!lc && lc.has('mouth_i');
  const rawOpen = hasOpen ? da * (1 - (hasPout ? la * 0.96 : 0)) : 0;
  // the wide 'ah' takes over from the medium mouth as it opens; the teeth 'ee' shows for a wide, half-open mouth
  // a narrow hand-over window: two different mouth drawings cross-faded over a wide range read as a doubled mouth (the "surprised" preset)
  const aAmt = hasA ? c01((open - 0.58) / 0.1) * (1 - la) : 0;
  const iAmt = hasI ? c01((form - 0.5) * 3) * c01((open - 0.1) * 8) * (1 - c01((open - 0.65) * 6)) * (1 - la) : 0;
  const openAmt = rawOpen * (1 - aAmt) * (1 - iAmt);
  const sm = !lc || lc.has('mouth_smile') ? ss(c01((form - 0.4) * 2)) * (1 - Math.max(openAmt, pout, aAmt, iAmt)) : 0;
  const closedFade = hasOpen || hasPout || hasA ? c01(1 - (open - 0.04) * 7) : 1;
  return {
    closed: { L: L.closed, R: R.closed },
    smile: { L: L.smile, R: R.smile },
    starry: c01(v.ParamEyeStarry ?? 0),
    mouthOpen: openAmt,
    // Complete visemes already include the mouth interior. Keep the fill for layered lips only.
    cavity: lc?.has('mouth_open') || aAmt > 0 || iAmt > 0 || (pout > 0 && lc?.has('mouth_o')) ? 0 : da,
    mouthA: aAmt,
    mouthI: iAmt,
    mouthPout: pout,
    mouthSmile: sm,
    mouthBase: closedFade * (1 - sm),
    teeth: Math.max(0.18, 1 - pucker * 0.65 - funnel * 0.35),
    has,
  };
}

/** opacity of a part for the given parameter values */
export function partAlpha(id: string, v: Values, vis: Visibility = visibility(v)): number {
  const r = faceRole(id);
  if (!r) return 1;
  switch (r.kind) {
    case 'eyeClosed': return vis.closed[r.side] * (1 - vis.smile[r.side]);
    case 'eyeSmile': return vis.smile[r.side];
    // sparkles only show on an open eye: a smiling or closed eye must not get a ghost of them on top
    case 'eyeStarry': return vis.starry * Math.max(0, 1 - vis.closed[r.side] * 1.2) * (1 - vis.smile[r.side]);
    case 'eyeCrease': return Math.max(0.28, 1 - vis.closed[r.side] * 0.7) * (1 - vis.smile[r.side]);
    case 'eyeBase': return Math.max(0, 1 - Math.max(vis.closed[r.side], vis.smile[r.side]));
    case 'mouthBase':
    case 'mouthLipUpper':
    case 'mouthLipLower': return vis.mouthBase;
    case 'mouthOpen': return vis.mouthOpen;
    case 'mouthCavity': return vis.cavity;
    case 'mouthA': return vis.mouthA;
    case 'mouthI': return vis.mouthI;
    case 'mouthTeeth': return vis.mouthOpen * vis.teeth;
    case 'mouthTeethUpper': return vis.cavity * vis.teeth;
    case 'mouthTeethLower': return vis.cavity * vis.teeth * c01(((v.ParamMouthOpenY ?? 0) - 0.32) / 0.35);
    case 'mouthTongue':
      return vis.mouthOpen > 0
        ? vis.mouthOpen
        : vis.cavity * c01(((v.ParamMouthOpenY ?? 0) - 0.12) / 0.32);
    case 'mouthPout': return vis.mouthPout;
    case 'mouthSmile': return vis.mouthSmile;
    case 'fx':
      switch (r.fxKind) {
        case 'tear': return c01(v.ParamFxTear ?? 0);
        case 'sweat': return c01(v.ParamFxSweat ?? 0);
        case 'anger': return c01(v.ParamFxAnger ?? 0);
        case 'sparkle': return c01(v.ParamFxSparkle ?? 0);
        case 'heart': return c01(v.ParamFxHeart ?? 0);
        case 'gloom': return c01(v.ParamFxGloom ?? 0);
      }
  }
}
