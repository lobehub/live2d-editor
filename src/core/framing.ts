import { autoZones } from './touchZones.ts';
import type { Rig } from './types.ts';
import { fitViewFor, type View } from '../render/types.ts';

/** 取景: 全身 shows her head to feet; 半身 shows her head to her waist, the cut on the bottom edge (LobePet's two framings) */
export type Framing = 'full' | 'half';
export const FRAMINGS: readonly Framing[] = ['full', 'half'];
export const isFraming = (v: unknown): v is Framing => v === 'full' || v === 'half';

/** air above her head in 半身, as a share of the canvas (LobePet core/framing.js HALF.margin) */
const HALF_MARGIN = 0.04;
/** where the waist is when the parts do not say: share of her height from the top of her head */
const WAIST_DEFAULT = 0.55;

/**
 * Where the cut is in 半身: the share (0..1) of her visible height, from the top of her head down to her waist. It is the bottom of the
 * belly zone worked out from the parts (touchZones.ts), so what the touch zones call belly ends where the picture is cut.
 */
export function waistShare(rig: Rig): number {
  const zones = autoZones(rig.parts.map((p) => ({ h: p.bounds.h, id: String(p.id), w: p.bounds.w, x: p.bounds.x, y: p.bounds.y })));
  const belly = zones.belly?.[0];
  const v = belly ? belly[3] : WAIST_DEFAULT;
  return Math.min(0.9, Math.max(0.25, v));
}

/**
 * Where she goes in a canvas of cssW × cssH. 全身 is the usual fit, `fill` being the share of the canvas height she is fitted to (the
 * default 0.86 is the plain fit). 半身 scales her up so her head-to-waist band fills the canvas, centred on her; never smaller than 全身.
 */
export function framedView(rig: Rig | null, cssW: number, cssH: number, mode: Framing = 'full', fill = 0.86): View {
  const view = fitViewFor(rig, cssW, cssH);
  if (!rig) return view;
  if (fill !== 0.86) {
    const k = fill / 0.86;
    const cx = cssW / 2;
    const cy = cssH / 2;
    view.scale *= k;
    view.tx = cx + (view.tx - cx) * k;
    view.ty = cy + (view.ty - cy) * k;
  }
  if (mode !== 'half') return view;
  const b = rig.layout.bounds;
  const bottom = b.y + b.h * waistShare(rig);
  const s = Math.max(view.scale, cssH / ((bottom - b.y) / (1 - HALF_MARGIN)));
  return { scale: s, tx: cssW / 2 - (b.x + b.w / 2) * s, ty: cssH - bottom * s };
}
