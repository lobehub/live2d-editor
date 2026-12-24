import type { RigPart } from '../core/types.ts';

/**
 * Which layers take part in the extra render passes (anime conventions, as used by commercial rigs):
 *  - stencil masks: the eyeball clips the iris / highlights / sparkles that move inside it
 *  - the bangs cast a soft shadow onto the face
 *  - "see-through" second pass: upper lashes and brows are drawn once more over the bangs so the expression reads through hair
 */
export interface PassPlan {
  /** eyeball part id → stencil reference */
  scleraRef: Map<string, number>;
  /** part id → stencil reference of the eyeball it is clipped to */
  clipTo: Map<string, number>;
  /** face base part id, if it can receive the bangs' shadow */
  face: string | null;
  /** bangs part ids that cast the shadow */
  bangs: string[];
  /** parts drawn again on top, with their alpha */
  overlay: Map<string, number>;
}

const SIDE_REF: Record<string, number> = { l: 1, r: 2 };
const BANG_RE = /^(front_hair|hair_bangs)$/i;
const OVERLAY_LASH_ALPHA = 0.28;
const OVERLAY_BROW_ALPHA = 0.26;

export function planPasses(parts: RigPart[]): PassPlan {
  const plan: PassPlan = { scleraRef: new Map(), clipTo: new Map(), face: null, bangs: [], overlay: new Map() };
  // eyeballs
  for (const p of parts) {
    const m = /^eye_([lr])_sclera$/i.exec(p.id);
    if (m) plan.scleraRef.set(p.id, SIDE_REF[m[1].toLowerCase()]);
  }
  // things that live inside an eyeball
  for (const p of parts) {
    const m = /^eye_([lr])_(iris|highlight\w*|starry)$/i.exec(p.id);
    if (!m) continue;
    const side = m[1].toLowerCase();
    const sclera = parts.find((q) => new RegExp(`^eye_${side}_sclera$`, 'i').test(q.id));
    if (!sclera) continue;
    // a "starry" layer that is a whole replacement eye (bigger than the eyeball) is not clipped
    if (/starry/i.test(m[2]) && (p.bounds.w > sclera.bounds.w * 1.3 || p.bounds.h > sclera.bounds.h * 1.6)) continue;
    plan.clipTo.set(p.id, SIDE_REF[side]);
  }
  // bangs shadow
  const face = parts.find((p) => /^(face|face_base)$/i.test(p.id));
  const bangs = parts.filter((p) => BANG_RE.test(p.id));
  if (face && bangs.length && bangs.every((b) => b.z > face.z)) {
    plan.face = face.id;
    plan.bangs = bangs.map((b) => b.id);
  }
  // see-through second pass: only worth it when something (hair) is drawn above them
  const topHairZ = Math.max(-Infinity, ...parts.filter((p) => /^(front_hair|hair_bangs|hair_side_[lr])$/i.test(p.id)).map((p) => p.z));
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
