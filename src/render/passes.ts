import type { RigPart } from '../core/types.ts';

/**
 * Which layers take part in the extra render passes (anime conventions, as used by commercial rigs):
 *  - stencil masks: the eyeball clips the iris / highlights / sparkles that move inside it,
 *    plus explicit Live2D `clippingId` masks targeting any part (face, skin, mouth cavity, clothing, etc.)
 *  - the bangs cast a soft shadow onto the face
 *  - "see-through" second pass: upper lashes and brows are drawn once more over the bangs so the expression reads through hair
 */
export interface PassPlan {
  /** eyeball part id → stencil reference (1 = left, 2 = right) */
  scleraRef: Map<string, number>;
  /** every mask-target part id (eyeballs, face, explicit clippingId targets) → stencil reference (1..127, or 128 for scratch-only) */
  maskRef: Map<string, number>;
  /** part id → stencil reference of the mask it is clipped to */
  clipTo: Map<string, number>;
  /** part id → target part id it is clipped to */
  clipTarget: Map<string, string>;
  /** face base part id, if it can receive the bangs' shadow */
  face: string | null;
  /** bangs part ids that cast the shadow */
  bangs: string[];
  /** parts drawn again on top, with their alpha */
  overlay: Map<string, number>;
}

const SIDE_REF: Record<string, number> = { l: 1, r: 2 };
const FACE_REF = 3;
const FIRST_DYNAMIC_REF = 4;
const MAX_STATIC_REF = 127; // bit 7 (0x80) is reserved for the WebGL2 on-demand scratch stencil mask
const SCRATCH_REF = 0x80;
const BANG_RE = /^(front_hair(?:_[lcr])?|hair_bangs)$/i;
const OVERLAY_LASH_ALPHA = 0.28;
const OVERLAY_BROW_ALPHA = 0.26;

export function planPasses(parts: RigPart[]): PassPlan {
  const plan: PassPlan = {
    scleraRef: new Map(),
    maskRef: new Map(),
    clipTo: new Map(),
    clipTarget: new Map(),
    face: null,
    bangs: [],
    overlay: new Map(),
  };
  const byId = new Map(parts.map((p) => [p.id, p]));
  let nextRef = FIRST_DYNAMIC_REF;

  const ensureMaskRef = (targetId: string): number => {
    const existing = plan.maskRef.get(targetId);
    if (existing !== undefined) return existing;
    let ref: number;
    if (/^(face|face_base)$/i.test(targetId)) {
      ref = FACE_REF;
    } else if (nextRef <= MAX_STATIC_REF) {
      ref = nextRef++;
    } else {
      ref = SCRATCH_REF;
    }
    plan.maskRef.set(targetId, ref);
    return ref;
  };

  // eyeballs
  for (const p of parts) {
    const m = /^eye_([lr])_sclera$/i.exec(p.id);
    if (m) {
      const ref = SIDE_REF[m[1].toLowerCase()];
      plan.scleraRef.set(p.id, ref);
      plan.maskRef.set(p.id, ref);
    }
  }

  // bangs shadow (skip dynamic shader pass when an explicit procedural/artist `hair_shadow_on_face` layer already exists)
  const face = parts.find((p) => /^(face|face_base)$/i.test(p.id));
  const bangs = parts.filter((p) => BANG_RE.test(p.id));
  const hasExplicitHairShadow = parts.some((p) => /^hair_shadow/i.test(p.id));
  if (face && bangs.length && bangs.every((b) => b.z > face.z)) {
    plan.face = face.id;
    if (!hasExplicitHairShadow) plan.bangs = bangs.map((b) => b.id);
    plan.maskRef.set(face.id, FACE_REF);
  }

  // explicit Live2D clipping masks + implicit eyeball clipping convention
  for (const p of parts) {
    if (p.clippingId && p.clippingId !== p.id && byId.has(p.clippingId)) {
      const ref = ensureMaskRef(p.clippingId);
      plan.clipTo.set(p.id, ref);
      plan.clipTarget.set(p.id, p.clippingId);
      continue;
    }
    const m = /^eye_([lr])_(iris|pupil|shadow|highlight\w*|starry)$/i.exec(p.id);
    if (!m) continue;
    const side = m[1].toLowerCase();
    const sclera = parts.find((q) => new RegExp(`^eye_${side}_sclera$`, 'i').test(q.id));
    if (!sclera) continue;
    // a "starry" layer that is a whole replacement eye (bigger than the eyeball) is not clipped
    if (/starry/i.test(m[2]) && (p.bounds.w > sclera.bounds.w * 1.3 || p.bounds.h > sclera.bounds.h * 1.6)) continue;
    const ref = SIDE_REF[side];
    plan.clipTo.set(p.id, ref);
    plan.clipTarget.set(p.id, sclera.id);
  }

  // see-through second pass: only worth it when something (hair) is drawn above them
  const topHairZ = Math.max(-Infinity, ...parts.filter((p) => /^(front_hair(?:_[lcr])?|hair_bangs|hair_side_[lr](?:_low)?)$/i.test(p.id)).map((p) => p.z));
  for (const p of parts) {
    const isLash = /^eye_[lr]_(lashes_upper|lashes)$/i.test(p.id);
    const isBrow = /^brow_[lr]$/i.test(p.id);
    if ((isLash || isBrow) && p.z < topHairZ) plan.overlay.set(p.id, isBrow ? OVERLAY_BROW_ALPHA : OVERLAY_LASH_ALPHA);
  }
  return plan;
}

/** where the bangs' shadow lands, as a canvas-pixel offset: it drops a little and slides with the head turn */
export function shadowOffset(v: { ParamAngleX?: number; ParamAngleY?: number }, faceW: number): [number, number] {
  const ax = (v.ParamAngleX ?? 0) / 30;
  const ay = (v.ParamAngleY ?? 0) / 30;
  return [ax * faceW * 0.025, faceW * 0.03 + ay * faceW * 0.02];
}
