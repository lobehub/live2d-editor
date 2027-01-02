import { PARAMS } from './params.ts';
import { PART_NAMES } from './segmentation.ts';
import type { AnyPartId, Deformer, Layout, MeshData, Part, PartId, PhysicsDef, Rig, RigPart } from './types.ts';
import { faceRole } from './variants.ts';

/** parallax depth for head-turn: how far a layer sits in front of the face plane (negative = behind) */
export function depthOf(id: string): number {
  const k = id.toLowerCase();
  // the twin tails hang off the crown and are drawn over its edge: if they move much differently from the front hair
  // a gap opens between them when the head turns, so they sit close to it in depth (a little behind)
  if (k === 'back_hair' || k.startsWith('back_hair_')) return 0.1;
  if (k.startsWith('twintail')) return 0.75;
  if (k.startsWith('cat_ear')) return -0.15;
  if (k.startsWith('ear_')) return 0.3;
  if (k === 'face' || k === 'face_base') return 0.5;
  if (k === 'blush') return 0.55;
  if (k === 'nose' || k === 'nose_shadow') return 0.7;
  if (k.startsWith('eye_')) return 0.95;
  if (k.startsWith('brow_')) return 1.0;
  if (k.startsWith('mouth')) return 0.9;
  if (k === 'ahoge') return 1.0;
  if (k === 'headwear') return 1.25;
  if (/^acc_\w+_head_/.test(k)) return 1.15;
  if (k === 'hair_ornament') return 1.15;
  if (k.startsWith('hair_side')) return 1.1;
  if (k.startsWith('hair_tip')) return 0.6;
  if (k === 'front_hair' || k.startsWith('front_hair_') || k === 'hair_bangs') return 1.2;
  if (k.startsWith('fx_')) return 1.24;
  return 0;
}

const HEAD_RE = /^(acc_\w+_head_|headwear|back_hair|twintail_[lr]|hair_|front_hair|ahoge|cat_ear|ear_|face|blush|nose|eye_|brow_|mouth|fx_)/i;
export const HEAD_PARTS: PartId[] = ['back_hair', 'twintail_l', 'twintail_r', 'face', 'eye_l', 'eye_r', 'mouth', 'front_hair'];

export function isHeadPart(id: AnyPartId): boolean {
  return HEAD_RE.test(id);
}

interface SwayRule {
  re: RegExp;
  physics: string;
  name: string;
  gain: string;
  stiffness: number;
  damping: number;
  inertia: number;
  idle: number;
  weightPower: number;
  manual: string;
}

/** which parts hang loose and swing, and with which spring */
const SWAY: SwayRule[] = [
  { re: /^(front_hair|front_hair_c|hair_bangs)$/i, physics: 'hair_front', name: 'Front hair', gain: 'ParamPhysicsGain', stiffness: 70, damping: 5.5, inertia: 16, idle: 0.5, weightPower: 1.4, manual: 'ParamHairFront' },
  { re: /^front_hair_l$/i, physics: 'hair_front_l', name: 'Left bangs', gain: 'ParamPhysicsGain', stiffness: 62, damping: 4.8, inertia: 18, idle: 0.65, weightPower: 1.35, manual: 'ParamHairFront' },
  { re: /^front_hair_r$/i, physics: 'hair_front_r', name: 'Right bangs', gain: 'ParamPhysicsGain', stiffness: 64, damping: 5.0, inertia: 18, idle: 0.65, weightPower: 1.35, manual: 'ParamHairFront' },
  { re: /^back_hair$/i, physics: 'hair_back', name: 'Back hair', gain: 'ParamPhysicsGain', stiffness: 45, damping: 4, inertia: 20, idle: 0.7, weightPower: 1.2, manual: 'ParamHairBack' },
  { re: /^twintail_l$/i, physics: 'tail_l', name: 'Twintail L', gain: 'ParamTwintailSway', stiffness: 34, damping: 2.6, inertia: 26, idle: 1.2, weightPower: 1.0, manual: 'ParamHairTailL' },
  { re: /^twintail_r$/i, physics: 'tail_r', name: 'Twintail R', gain: 'ParamTwintailSway', stiffness: 34, damping: 2.6, inertia: 26, idle: 1.2, weightPower: 1.0, manual: 'ParamHairTailR' },
  { re: /^hair_side_l$/i, physics: 'hair_side_l', name: 'Side hair L', gain: 'ParamTwintailSway', stiffness: 40, damping: 3, inertia: 22, idle: 1.0, weightPower: 1.1, manual: 'ParamHairTailL' },
  { re: /^hair_side_r$/i, physics: 'hair_side_r', name: 'Side hair R', gain: 'ParamTwintailSway', stiffness: 40, damping: 3, inertia: 22, idle: 1.0, weightPower: 1.1, manual: 'ParamHairTailR' },
  { re: /^hair_side_l_low$/i, physics: 'hair_side_l_low', name: 'Side hair L (tip)', gain: 'ParamTwintailSway', stiffness: 26, damping: 2.2, inertia: 28, idle: 1.35, weightPower: 1.0, manual: '' },
  { re: /^hair_side_r_low$/i, physics: 'hair_side_r_low', name: 'Side hair R (tip)', gain: 'ParamTwintailSway', stiffness: 26, damping: 2.2, inertia: 28, idle: 1.35, weightPower: 1.0, manual: '' },
  { re: /^hair_tip_l$/i, physics: 'hair_tip_l', name: 'Hair tip L', gain: 'ParamTwintailSway', stiffness: 24, damping: 2.2, inertia: 30, idle: 1.4, weightPower: 1.0, manual: '' },
  { re: /^hair_tip_r$/i, physics: 'hair_tip_r', name: 'Hair tip R', gain: 'ParamTwintailSway', stiffness: 24, damping: 2.2, inertia: 30, idle: 1.4, weightPower: 1.0, manual: '' },
  { re: /^hair_tip_l_low$/i, physics: 'hair_tip_l_low', name: 'Hair tip L (end)', gain: 'ParamTwintailSway', stiffness: 19, damping: 1.9, inertia: 34, idle: 1.6, weightPower: 1.0, manual: '' },
  { re: /^hair_tip_r_low$/i, physics: 'hair_tip_r_low', name: 'Hair tip R (end)', gain: 'ParamTwintailSway', stiffness: 19, damping: 1.9, inertia: 34, idle: 1.6, weightPower: 1.0, manual: '' },
  { re: /^back_hair_low$/i, physics: 'hair_back_low', name: 'Back hair (tips)', gain: 'ParamPhysicsGain', stiffness: 30, damping: 2.8, inertia: 24, idle: 1.1, weightPower: 1.0, manual: '' },
  { re: /^back_hair_low_l$/i, physics: 'hair_back_low_l', name: 'Back hair L (tips)', gain: 'ParamPhysicsGain', stiffness: 26, damping: 2.5, inertia: 26, idle: 1.25, weightPower: 1.0, manual: '' },
  { re: /^back_hair_low_c$/i, physics: 'hair_back_low_c', name: 'Back hair C (tips)', gain: 'ParamPhysicsGain', stiffness: 31, damping: 2.8, inertia: 23, idle: 1.05, weightPower: 1.0, manual: '' },
  { re: /^back_hair_low_r$/i, physics: 'hair_back_low_r', name: 'Back hair R (tips)', gain: 'ParamPhysicsGain', stiffness: 27, damping: 2.5, inertia: 26, idle: 1.25, weightPower: 1.0, manual: '' },
  { re: /^twintail_l_low$/i, physics: 'tail_l_low', name: 'Twintail L (tip)', gain: 'ParamTwintailSway', stiffness: 22, damping: 2.0, inertia: 32, idle: 1.5, weightPower: 1.0, manual: '' },
  { re: /^twintail_r_low$/i, physics: 'tail_r_low', name: 'Twintail R (tip)', gain: 'ParamTwintailSway', stiffness: 22, damping: 2.0, inertia: 32, idle: 1.5, weightPower: 1.0, manual: '' },
  { re: /^tail$/i, physics: 'body_tail', name: 'Tail', gain: 'ParamSkirtSway', stiffness: 28, damping: 2.4, inertia: 26, idle: 1.3, weightPower: 1.0, manual: '' },
  { re: /^hair_ornament$/i, physics: 'hair_ornament', name: 'Hair ornaments', gain: 'ParamTwintailSway', stiffness: 30, damping: 2.3, inertia: 26, idle: 1.3, weightPower: 1.0, manual: '' },
  { re: /^waist_ornament$/i, physics: 'waist_ornament', name: 'Waist ornaments', gain: 'ParamSkirtSway', stiffness: 40, damping: 2.8, inertia: 14, idle: 0.7, weightPower: 1.1, manual: '' },
  { re: /^acc_soft_/i, physics: 'acc_soft', name: 'Loose accessories', gain: 'ParamSkirtSway', stiffness: 32, damping: 2.5, inertia: 22, idle: 1.1, weightPower: 1.1, manual: '' },
  { re: /^ahoge$/i, physics: 'ahoge', name: 'Ahoge', gain: 'ParamPhysicsGain', stiffness: 120, damping: 5, inertia: 22, idle: 0.9, weightPower: 1.0, manual: '' },
  { re: /^skirt_waist$/i, physics: 'skirt_waist', name: 'Skirt waist', gain: 'ParamSkirtSway', stiffness: 95, damping: 6.0, inertia: 3, idle: 0.1, weightPower: 1.0, manual: '' },
  { re: /^skirt_l$/i, physics: 'skirt_l', name: 'Skirt L', gain: 'ParamSkirtSway', stiffness: 52, damping: 3.4, inertia: 9, idle: 0.34, weightPower: 1.15, manual: '' },
  { re: /^skirt_c$/i, physics: 'skirt_c', name: 'Skirt C', gain: 'ParamSkirtSway', stiffness: 62, damping: 4.0, inertia: 7, idle: 0.26, weightPower: 1.1, manual: '' },
  { re: /^skirt_r$/i, physics: 'skirt_r', name: 'Skirt R', gain: 'ParamSkirtSway', stiffness: 54, damping: 3.5, inertia: 9, idle: 0.34, weightPower: 1.15, manual: '' },
  { re: /^skirt_back$/i, physics: 'skirt_back', name: 'Back skirt', gain: 'ParamSkirtSway', stiffness: 48, damping: 3.6, inertia: 10, idle: 0.3, weightPower: 1.15, manual: '' },
  { re: /^skirt(?!_(?:waist|l|c|r|back)$)/i, physics: 'skirt', name: 'Skirt', gain: 'ParamSkirtSway', stiffness: 60, damping: 4, inertia: 7, idle: 0.25, weightPower: 1.0, manual: '' },
  { re: /^(hip_pouch_ribbon_[lr]|ribbon_[lr]|ribbon_bow|strap_[lr])$/i, physics: 'ribbon', name: 'Ribbon / pouch', gain: 'ParamSkirtSway', stiffness: 55, damping: 3, inertia: 12, idle: 0.5, weightPower: 1.2, manual: '' },
];

/**
 * Grid lines along one axis, spaced by outline activity: `edge[i]` counts silhouette pixels in texture row/column i and
 * `solid[i]` the opaque ones. Lines crowd where the outline runs (edge) and thin out inside flat fill and empty space,
 * so a bend or squash has vertices where the contour is. Returns n + 1 increasing positions from 0 to `len`.
 */
function adaptiveLines(edge: Float32Array, solid: Float32Array, len: number, n: number): number[] {
  const win = Math.max(1, Math.round(len / n / 2));
  const sm = (a: Float32Array) => {
    const o = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      let t = 0;
      let c = 0;
      for (let j = Math.max(0, i - win); j <= Math.min(len - 1, i + win); j++) {
        t += a[j];
        c++;
      }
      o[i] = t / c;
    }
    return o;
  };
  const e = sm(edge);
  const so = sm(solid);
  let emax = 1e-6;
  for (let i = 0; i < len; i++) emax = Math.max(emax, e[i]);
  // weight: 3x denser at the outline than in the interior, and empty spans get only a trickle
  const cum = new Float32Array(len + 1);
  for (let i = 0; i < len; i++) {
    const w = (so[i] > 0 ? 1 : 0.15) + 3 * (e[i] / emax);
    cum[i + 1] = cum[i] + w;
  }
  const total = cum[len];
  const lines = [0];
  let j = 0;
  for (let k = 1; k < n; k++) {
    const target = (k / n) * total;
    while (j < len && cum[j + 1] < target) j++;
    const frac = (target - cum[j]) / Math.max(1e-6, cum[j + 1] - cum[j]);
    // never closer than one pixel to the previous line
    lines.push(Math.min(len - (n - k), Math.max(lines[k - 1] + 1, j + frac)));
  }
  lines.push(len);
  return lines;
}

/** contour-adaptive grid mesh: same row/column topology as a regular grid, but the lines follow the silhouette; empty cells are dropped */
export function buildMesh(part: Part): MeshData {
  const { width: w, height: h, data } = part.image;
  const cols = Math.max(3, Math.min(32, Math.round(w / 20)));
  const rows = Math.max(3, Math.min(32, Math.round(h / 20)));
  const exE = new Float32Array(w);
  const exS = new Float32Array(w);
  const eyE = new Float32Array(h);
  const eyS = new Float32Array(h);
  const rowStride = w * 4;
  const wMinus1 = w - 1;
  const hMinus1 = h - 1;
  for (let y = 0; y < h; y++) {
    const rowOff = y * rowStride + 3;
    const isBorderY = y === 0 || y === hMinus1;
    let rowSolid = 0;
    let rowEdge = 0;
    if (isBorderY) {
      for (let x = 0, a = rowOff; x < w; x++, a += 4) {
        if (data[a] <= 8) continue;
        exS[x]++;
        exE[x]++;
        rowSolid++;
        rowEdge++;
      }
    } else {
      if (data[rowOff] > 8) {
        exS[0]++;
        exE[0]++;
        rowSolid++;
        rowEdge++;
      }
      for (let x = 1, a = rowOff + 4; x < wMinus1; x++, a += 4) {
        if (data[a] <= 8) continue;
        exS[x]++;
        rowSolid++;
        if (
          data[a - 4] <= 8 || data[a + 4] <= 8 ||
          data[a - rowStride] <= 8 || data[a + rowStride] <= 8
        ) {
          exE[x]++;
          rowEdge++;
        }
      }
      if (wMinus1 > 0 && data[rowOff + wMinus1 * 4] > 8) {
        exS[wMinus1]++;
        exE[wMinus1]++;
        rowSolid++;
        rowEdge++;
      }
    }
    eyS[y] = rowSolid;
    eyE[y] = rowEdge;
  }
  const xs = adaptiveLines(exE, exS, w, cols);
  const ys = adaptiveLines(eyE, eyS, h, rows);
  const vertices: number[] = [];
  const uvs: number[] = [];
  for (let r = 0; r <= rows; r++) {
    for (let c = 0; c <= cols; c++) {
      uvs.push(xs[c], ys[r]);
      vertices.push(part.x + xs[c], part.y + ys[r]);
    }
  }
  const triangles: number[] = [];
  const stride = cols + 1;
  for (let r = 0; r < rows; r++) {
    const y0 = Math.floor(ys[r]);
    const y1 = Math.min(h, Math.ceil(ys[r + 1]));
    let bandHasSolid = false;
    for (let y = y0; y < y1; y++) {
      if (eyS[y] > 0) { bandHasSolid = true; break; }
    }
    if (!bandHasSolid) continue;
    for (let c = 0; c < cols; c++) {
      const x0 = Math.floor(xs[c]);
      const x1 = Math.min(w, Math.ceil(xs[c + 1]));
      let visible = false;
      for (let y = y0; y < y1 && !visible; y++) {
        if (eyS[y] === 0) continue;
        let a = (y * w + x0) * 4 + 3;
        const end = a + (x1 - x0) * 4;
        for (; a < end; a += 4) {
          if (data[a] > 8) {
            visible = true;
            break;
          }
        }
      }
      if (!visible) continue;
      const a = r * stride + c;
      const b = a + 1;
      const d = a + stride;
      const e = d + 1;
      triangles.push(a, b, d, b, e, d);
    }
  }
  return { cols, rows, vertices, uvs, triangles };
}

export function buildPhysics(ids: Iterable<string>): PhysicsDef[] {
  const defs = new Map<string, PhysicsDef>();
  const all = [...ids];
  const hasSkirtWaist = all.some((i) => /^skirt_waist$/i.test(i));
  for (const id of all) {
    for (const r of SWAY) {
      if (r.re.test(id) && !defs.has(r.physics)) {
        const parent = r.physics.endsWith('_low')
          ? r.physics.replace(/_low$/, '')
          : /^hair_back_low_[lcr]$/.test(r.physics)
            ? 'hair_back'
            : /^skirt_(?:[lcr]|back)$/.test(r.physics) && hasSkirtWaist
              ? 'skirt_waist'
              : r.physics.startsWith('hair_tip_')
                ? r.physics.replace('hair_tip_', 'hair_side_')
                : undefined;
        defs.set(r.physics, { id: r.physics, name: r.name, gainParam: r.gain, stiffness: r.stiffness, damping: r.damping, inertia: r.inertia, idle: r.idle, ...(parent ? { parent } : {}) });
      }
    }
  }
  if (all.some((i) => /^arm_[lr](?:_upper)?$/i.test(i))) defs.set('arm', { id: 'arm', name: 'Arms', gainParam: 'ParamPhysicsGain', stiffness: 50, damping: 3.5, inertia: 10, idle: 0.3 });
  if (all.some((i) => /^arm_[lr]_(?:forearm|hand)$/i.test(i))) defs.set('arm_forearm', { id: 'arm_forearm', name: 'Forearms', gainParam: 'ParamPhysicsGain', stiffness: 36, damping: 2.8, inertia: 14, idle: 0.45, parent: 'arm' });
  if (all.some((i) => /^cat_ear_/i.test(i))) defs.set('cat_ear', { id: 'cat_ear', name: 'Cat ears', gainParam: 'ParamPhysicsGain', stiffness: 80, damping: 3.5, inertia: 14, idle: 0.4 });
  if (all.some((i) => /^(body|jacket_torso)$/i.test(i))) defs.set('bust', { id: 'bust', name: 'Bust', gainParam: 'ParamBustSway', stiffness: 90, damping: 4, inertia: 1, idle: 0.02 });
  // parents are simulated before their children
  return [...defs.values()].sort((a, b) => Number(!!a.parent) - Number(!!b.parent));
}

/** whether the renderer will clip this part with its eyeball's stencil mask (see render/passes.ts) */
function clippedByEyeball(id: string, parts: Part[]): boolean {
  const me = parts.find((q) => q.id === id);
  if (!me) return false;
  if (me.clippingId && /^eye_[lr]_sclera$/i.test(me.clippingId) && parts.some((q) => q.id === me.clippingId)) return true;
  const m = /^eye_([lr])_(iris|pupil|shadow|highlight\w*|starry)$/i.exec(id);
  if (!m) return false;
  const side = m[1].toLowerCase();
  const sclera = parts.find((q) => new RegExp(`^eye_${side}_sclera$`, 'i').test(q.id));
  if (!sclera) return false;
  if (/starry/i.test(m[2]) && (me.image.width > sclera.image.width * 1.3 || me.image.height > sclera.image.height * 1.6)) return false;
  return true;
}

const MAX_HEAD_ROLL = Math.PI / 4;

/** Rest-pose head roll angle (radians, clockwise positive in canvas coords) from left-eye center to right-eye center. */
export function headRollFromEyes(eyeL: { x: number; y: number }, eyeR: { x: number; y: number }): number {
  const dx = eyeR.x - eyeL.x;
  const dy = eyeR.y - eyeL.y;
  if (dx <= 1) return 0;
  const a = Math.atan2(dy, dx);
  if (Math.abs(a) < 0.008) return 0;
  return Math.max(-MAX_HEAD_ROLL, Math.min(MAX_HEAD_ROLL, a));
}

/**
 * Computes the rest-pose eye centers and head roll angle of an assembled rig, preferring actual open-eye
 * deformer pivots / part bounds over heuristic layout boxes so even previously saved tilted rigs deform cleanly.
 */
export function eyeAxisOfRig(rig: Pick<Rig, 'deformers' | 'layout' | 'parts'>): {
  eyeL: { x: number; y: number };
  eyeR: { x: number; y: number };
  roll: number;
} {
  let lPivot: { x: number; y: number } | null = null;
  let rPivot: { x: number; y: number } | null = null;
  for (const d of rig.deformers) {
    if (d.type !== 'eyeOpen' || !d.pivot) continue;
    const r = faceRole(d.part);
    if (!r || !('side' in r)) continue;
    if (r.side === 'L' && !lPivot) lPivot = d.pivot;
    if (r.side === 'R' && !rPivot) rPivot = d.pivot;
  }
  if (!lPivot || !rPivot) {
    const boxes: Record<'L' | 'R', { x0: number; y0: number; x1: number; y1: number } | null> = { L: null, R: null };
    for (const p of rig.parts) {
      const r = faceRole(p.id);
      if (!r || (r.kind !== 'eyeBase' && r.kind !== 'eyeStarry' && r.kind !== 'eyeCrease')) continue;
      const b = boxes[r.side] ?? { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      b.x0 = Math.min(b.x0, p.bounds.x);
      b.y0 = Math.min(b.y0, p.bounds.y);
      b.x1 = Math.max(b.x1, p.bounds.x + p.bounds.w);
      b.y1 = Math.max(b.y1, p.bounds.y + p.bounds.h);
      boxes[r.side] = b;
    }
    if (!lPivot && boxes.L) lPivot = { x: (boxes.L.x0 + boxes.L.x1) / 2, y: (boxes.L.y0 + boxes.L.y1) / 2 };
    if (!rPivot && boxes.R) rPivot = { x: (boxes.R.x0 + boxes.R.x1) / 2, y: (boxes.R.y0 + boxes.R.y1) / 2 };
  }
  const L = rig.layout;
  const eyeL = lPivot ?? { x: L.eyeL.x + L.eyeL.w / 2, y: L.eyeL.y + L.eyeL.h / 2 };
  const eyeR = rPivot ?? { x: L.eyeR.x + L.eyeR.w / 2, y: L.eyeR.y + L.eyeR.h / 2 };
  return { eyeL, eyeR, roll: headRollFromEyes(eyeL, eyeR) };
}

/** Cheek blush centers and radius in canvas coordinates, aligned to the character's rest-pose head tilt. */
export function blushCenters(
  rig: Pick<Rig, 'deformers' | 'layout' | 'parts'>,
  faceBounds: { x: number; y: number; w: number; h: number },
): { centers: [[number, number], [number, number]]; radius: number } {
  const { eyeL, eyeR, roll } = eyeAxisOfRig(rig);
  const eyeDist = Math.hypot(eyeR.x - eyeL.x, eyeR.y - eyeL.y);
  if (eyeDist <= 8) {
    return {
      centers: [
        [rig.layout.axisX - faceBounds.w * 0.27, faceBounds.y + faceBounds.h * 0.72],
        [rig.layout.axisX + faceBounds.w * 0.27, faceBounds.y + faceBounds.h * 0.72],
      ],
      radius: faceBounds.w * 0.17,
    };
  }
  const ct = Math.cos(roll);
  const st = Math.sin(roll);
  // Drop along face-down (-st, ct) directly onto the upper cheekbone beneath each eye
  const drop = eyeDist * 0.34;
  return {
    centers: [
      [eyeL.x - drop * st, eyeL.y + drop * ct],
      [eyeR.x - drop * st, eyeR.y + drop * ct],
    ],
    radius: Math.min(faceBounds.w * 0.16, Math.max(faceBounds.w * 0.11, eyeDist * 0.3)),
  };
}

/** Oriented bounding box of one or more parts along local axes u=(cos,sin) and v=(-sin,cos). */
function orientedBounds(parts: Part[], cos: number, sin: number, pivotVFrac: number): { h: number; pivot: { x: number; y: number }; w: number } | null {
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const p of parts) {
    const { width: pw, height: ph, data } = p.image;
    const step = Math.max(1, Math.floor(Math.max(pw, ph) / 96));
    let any = false;
    for (let y = 0; y < ph; y += step) {
      const gy = p.y + y;
      for (let x = 0; x < pw; x += step) {
        if (data[(y * pw + x) * 4 + 3] <= 16) continue;
        any = true;
        const gx = p.x + x;
        const u = gx * cos + gy * sin;
        const v = -gx * sin + gy * cos;
        if (u < minU) minU = u;
        if (u > maxU) maxU = u;
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }
    }
    if (!any) {
      for (const [gx, gy] of [[p.x, p.y], [p.x + pw, p.y], [p.x, p.y + ph], [p.x + pw, p.y + ph]]) {
        const u = gx * cos + gy * sin;
        const v = -gx * sin + gy * cos;
        if (u < minU) minU = u;
        if (u > maxU) maxU = u;
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }
    }
  }
  if (!(maxU >= minU && maxV >= minV)) return null;
  const midU = (minU + maxU) / 2;
  const pivV = minV + (maxV - minV) * pivotVFrac;
  return {
    h: Math.max(1, maxV - minV),
    pivot: { x: midU * cos - pivV * sin, y: midU * sin + pivV * cos },
    w: Math.max(1, maxU - minU),
  };
}

/** Build the rig (meshes, deformer chains, physics): every part gets deformers according to the role its id plays. */
export function buildRig(parts: Part[], layout: Layout, canvas: { width: number; height: number }): Rig {
  const sorted = [...parts].sort((a, b) => a.z - b.z);
  const ids = sorted.map((p) => p.id);
  const idSet = new Set(ids.map((i) => i.toLowerCase()));
  const deformers: Deformer[] = [
    { id: 'headTurn', type: 'headTurn', paramX: 'ParamAngleX', paramY: 'ParamAngleY', paramZ: 'ParamAngleZ' },
    { id: 'breath', type: 'breath', param: 'ParamBreath' },
    { id: 'bodyRotate', type: 'bodyRotate', paramX: 'ParamBodyAngleX', paramZ: 'ParamBodyAngleZ' },
  ];
  const own: Record<string, string[]> = {};
  const add = (partId: string, d: Deformer) => {
    deformers.push(d);
    (own[partId] ??= []).push(d.id);
  };
  const hasBrows = ids.some((i) => /^brow_/i.test(i));

  // eyes: anchor eyeball bounds/pivot on core open-eye structure (sclera, iris, pupil, lashes, or whole eye) so oversized
  // variant/highlight bounding boxes never inflate `eyeW` and push the iris outside the sclera on gaze
  const EYE_CORE_RE = /^eye_[lr](?:_(?:sclera|iris|pupil|shadow|lashes(?:_upper|_lower)?))?$/i;
  const eyeUnion: Record<'L' | 'R', { x0: number; y0: number; x1: number; y1: number } | null> = { L: null, R: null };
  const eyePartsBySide: Record<'L' | 'R', Part[]> = { L: [], R: [] };
  const addEyeBound = (side: 'L' | 'R', p: Part) => {
    eyePartsBySide[side].push(p);
    const u = eyeUnion[side] ?? { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    u.x0 = Math.min(u.x0, p.x);
    u.y0 = Math.min(u.y0, p.y);
    u.x1 = Math.max(u.x1, p.x + p.image.width);
    u.y1 = Math.max(u.y1, p.y + p.image.height);
    eyeUnion[side] = u;
  };
  for (const p of sorted) {
    const r = faceRole(p.id);
    if (!r || r.kind !== 'eyeBase' || !EYE_CORE_RE.test(p.id)) continue;
    addEyeBound(r.side, p);
  }
  for (const p of sorted) {
    const r = faceRole(p.id);
    if (!r || (r.kind !== 'eyeBase' && r.kind !== 'eyeStarry' && r.kind !== 'eyeCrease')) continue;
    if (eyePartsBySide[r.side].length === 0) addEyeBound(r.side, p);
  }
  const eyeCenterL = eyeUnion.L ? { x: (eyeUnion.L.x0 + eyeUnion.L.x1) / 2, y: (eyeUnion.L.y0 + eyeUnion.L.y1) / 2 } : { x: layout.eyeL.x + layout.eyeL.w / 2, y: layout.eyeL.y + layout.eyeL.h / 2 };
  const eyeCenterR = eyeUnion.R ? { x: (eyeUnion.R.x0 + eyeUnion.R.x1) / 2, y: (eyeUnion.R.y0 + eyeUnion.R.y1) / 2 } : { x: layout.eyeR.x + layout.eyeR.w / 2, y: layout.eyeR.y + layout.eyeR.h / 2 };
  const headRoll = headRollFromEyes(eyeCenterL, eyeCenterR);
  const cosR = Math.cos(headRoll);
  const sinR = Math.sin(headRoll);
  const tiltField = headRoll !== 0 ? { tilt: headRoll } : {};
  const eyeOBB: Record<'L' | 'R', { h: number; pivot: { x: number; y: number }; w: number } | null> = {
    L: eyePartsBySide.L.length && headRoll !== 0 ? orientedBounds(eyePartsBySide.L, cosR, sinR, 0.45) : null,
    R: eyePartsBySide.R.length && headRoll !== 0 ? orientedBounds(eyePartsBySide.R, cosR, sinR, 0.45) : null,
  };

  // Shared mouth union bounds/pivot across base lip layers (`mouth`, `mouth_lip`, `mouth_lip_upper`, `mouth_lip_lower`)
  // so upper and lower lips deform around the exact same center/axes and never shear or crack apart on smile/open.
  const mouthBaseParts = sorted.filter((p) => {
    const r = faceRole(p.id);
    return !!r && (r.kind === 'mouthBase' || r.kind === 'mouthLipUpper' || r.kind === 'mouthLipLower');
  });
  let mouthUnion: { x0: number; y0: number; x1: number; y1: number } | null = null;
  for (const p of mouthBaseParts) {
    mouthUnion ??= { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    mouthUnion.x0 = Math.min(mouthUnion.x0, p.x);
    mouthUnion.y0 = Math.min(mouthUnion.y0, p.y);
    mouthUnion.x1 = Math.max(mouthUnion.x1, p.x + p.image.width);
    mouthUnion.y1 = Math.max(mouthUnion.y1, p.y + p.image.height);
  }
  const mouthOBB =
    mouthBaseParts.length > 0 && headRoll !== 0
      ? orientedBounds(mouthBaseParts, cosR, sinR, 0.35)
      : mouthUnion
        ? {
            h: Math.max(1, mouthUnion.y1 - mouthUnion.y0),
            pivot: { x: (mouthUnion.x0 + mouthUnion.x1) / 2, y: mouthUnion.y0 + (mouthUnion.y1 - mouthUnion.y0) * 0.35 },
            w: Math.max(1, mouthUnion.x1 - mouthUnion.x0),
          }
        : null;

  const partById = new Map(sorted.map((p) => [p.id.toLowerCase(), p]));
  const armShoulderOf = (side: 'l' | 'r'): { x: number; y: number } | undefined => {
    const up = partById.get(`arm_${side}_upper`);
    if (!up) return undefined;
    return up.pivot ?? { x: up.x + up.image.width / 2, y: up.y + up.image.height * 0.08 };
  };
  const armElbowOf = (side: 'l' | 'r'): { x: number; y: number } | undefined => {
    const fa = partById.get(`arm_${side}_forearm`);
    if (!fa) return undefined;
    return fa.pivot ?? { x: fa.x + fa.image.width / 2, y: fa.y + fa.image.height * 0.08 };
  };
  const legHipOf = (side: 'l' | 'r'): { x: number; y: number } | undefined => {
    const th = partById.get(`leg_${side}_thigh`);
    if (!th) return undefined;
    return th.pivot ?? { x: th.x + th.image.width / 2, y: th.y + th.image.height * 0.06 };
  };
  const legKneeOf = (side: 'l' | 'r'): { x: number; y: number } | undefined => {
    const cf = partById.get(`leg_${side}_calf`);
    if (!cf) return undefined;
    return cf.pivot ?? { x: cf.x + cf.image.width / 2, y: cf.y + cf.image.height * 0.08 };
  };

  for (const p of sorted) {
    const id = p.id;
    const k = id.toLowerCase();
    const role = faceRole(id);
    if (/^(body|body_inner|neck|chin_shadow_on_neck)$/i.test(id)) add(id, { id: `neck_${id}`, type: 'neck' });
    if (role && (role.kind === 'eyeBase' || role.kind === 'eyeStarry' || role.kind === 'eyeCrease')) {
      const u = eyeUnion[role.side]!;
      const obb = eyeOBB[role.side];
      const whole = /^eye_[lr]$/i.test(id);
      const isPupil = /pupil/.test(k);
      const isLowerLash = /lashes_lower/.test(k);
      const gazeGain = isPupil ? 1.08 : whole || /iris|highlight|starry/.test(k) ? 1 : 0;
      add(id, {
        id: `eye_${id}`, type: 'eyeOpen', param: `ParamEye${role.side}Open`, smile: `ParamEye${role.side}Smile`, gazeX: 'ParamEyeBallX', gazeY: 'ParamEyeBallY',
        brow: hasBrows ? '' : 'ParamBrowY', masked: clippedByEyeball(id, parts), jelly: /highlight/i.test(id), part: id,
        pivot: obb ? obb.pivot : { x: (u.x0 + u.x1) / 2, y: u.y0 + (u.y1 - u.y0) * 0.45 },
        eyeW: obb ? obb.w : u.x1 - u.x0,
        gazeGain,
        ...(isLowerLash ? { lidRole: 'lower' as const } : {}),
        ...tiltField,
      });
    } else if (role && (role.kind === 'mouthBase' || role.kind === 'mouthLipUpper' || role.kind === 'mouthLipLower')) {
      const obb = mouthOBB ?? (headRoll !== 0 ? orientedBounds([p], cosR, sinR, 0.3) : null);
      const lipRole = role.kind === 'mouthLipUpper' ? 'upper' : role.kind === 'mouthLipLower' ? 'lower' : undefined;
      add(id, {
        id: `m_${id}`, type: 'mouthOpen', param: 'ParamMouthOpenY', form: 'ParamMouthForm', part: 'mouth',
        ...(obb ? { h: obb.h, pivot: obb.pivot, w: obb.w } : {}),
        ...(lipRole ? { lipRole } : {}),
        ...tiltField,
      });
    } else if (role && (role.kind === 'mouthOpen' || role.kind === 'mouthCavity' || role.kind === 'mouthA' || role.kind === 'mouthI' || role.kind === 'mouthTeeth' || role.kind === 'mouthTeethUpper' || role.kind === 'mouthTeethLower' || role.kind === 'mouthTongue' || role.kind === 'mouthPout' || role.kind === 'mouthSmile')) {
      const kind =
        role.kind === 'mouthCavity'
          ? 'cavity'
          : role.kind === 'mouthTeethUpper'
            ? 'teethUpper'
            : role.kind === 'mouthTeethLower'
              ? 'teethLower'
              : role.kind === 'mouthTongue'
                ? 'tongue'
                : role.kind === 'mouthPout'
                  ? 'o'
                  : role.kind === 'mouthSmile' || role.kind === 'mouthI'
                    ? 'smile'
                    : 'open';
      const obb =
        (kind === 'cavity' || kind === 'teethUpper' || kind === 'teethLower' || kind === 'tongue') && mouthOBB
          ? mouthOBB
          : headRoll !== 0
            ? orientedBounds([p], cosR, sinR, 0.15)
            : null;
      add(id, {
        id: `mv_${id}`, type: 'mouthVariant', param: 'ParamMouthOpenY', form: 'ParamMouthForm', kind,
        ...(obb ? { h: obb.h, pivot: obb.pivot, w: obb.w } : {}),
        ...tiltField,
      });
    } else if (role && role.kind === 'fx') {
      add(id, { id: `fx_${id}`, type: 'fxFloat', kind: role.fxKind });
    } else if (/^brow_/i.test(id)) {
      const cxp = p.x + p.image.width / 2;
      add(id, { id: `brow_${id}`, type: 'brow', y: 'ParamBrowY', angle: 'ParamBrowAngle', sign: cxp < layout.axisX ? 1 : -1, ...tiltField });
    } else if (/^cat_ear_[lr]$/i.test(id)) {
      add(id, { id: `ear_${id}`, type: 'catEar', physics: 'cat_ear', sign: p.x + p.image.width / 2 > layout.axisX ? 1 : -1 });
    } else if (/^leg_([lr])(?:_(thigh|calf|foot))?$/i.test(id)) {
      const lm = /^leg_([lr])(?:_(thigh|calf|foot))?$/i.exec(id)!;
      const side = lm[1].toLowerCase() as 'l' | 'r';
      const seg = lm[2]?.toLowerCase();
      const param = `ParamLeg${side.toUpperCase()}`;
      const thigh = partById.get(`leg_${side}_thigh`) ?? p;
      const sign: 1 | -1 = thigh.x + thigh.image.width / 2 > layout.axisX ? -1 : 1;
      const hipPivot = legHipOf(side);
      const kneePivot = legKneeOf(side);
      if (seg === 'foot') {
        const anklePivot = p.pivot ?? { x: p.x + p.image.width / 2, y: p.y + p.image.height * 0.12 };
        add(id, { id: `ankle_${id}`, type: 'legJoint', param, sign, pivot: anklePivot, gain: 0.3 });
        if (kneePivot) add(id, { id: `knee_${id}`, type: 'legJoint', param, sign, pivot: kneePivot, gain: 0.55 });
        add(id, { id: `leg_${id}`, type: 'legSwing', param, sign, ...(hipPivot ? { pivot: hipPivot } : {}) });
      } else if (seg === 'calf') {
        const kp = kneePivot ?? { x: p.x + p.image.width / 2, y: p.y + p.image.height * 0.08 };
        add(id, { id: `knee_${id}`, type: 'legJoint', param, sign, pivot: kp, gain: 0.55 });
        add(id, { id: `leg_${id}`, type: 'legSwing', param, sign, ...(hipPivot ? { pivot: hipPivot } : {}) });
      } else {
        add(id, { id: `leg_${id}`, type: 'legSwing', param, sign, ...(hipPivot ? { pivot: hipPivot } : {}) });
      }
    } else if (/^arm_([lr])(?:_(upper|forearm|hand))?$/i.test(id)) {
      const am = /^arm_([lr])(?:_(upper|forearm|hand))?$/i.exec(id)!;
      const side = am[1].toLowerCase() as 'l' | 'r';
      const seg = am[2]?.toLowerCase();
      const param = `ParamArm${side.toUpperCase()}`;
      const upper = partById.get(`arm_${side}_upper`) ?? p;
      const sign: 1 | -1 = upper.x + upper.image.width / 2 > layout.axisX ? -1 : 1;
      const shoulderPivot = armShoulderOf(side);
      const elbowPivot = armElbowOf(side);
      if (seg === 'hand') {
        const wristPivot = p.pivot ?? { x: p.x + p.image.width / 2, y: p.y + p.image.height * 0.1 };
        add(id, { id: `wrist_${id}`, type: 'armJoint', param, sign, physics: 'arm_forearm', pivot: wristPivot, gain: 0.35 });
        if (elbowPivot) add(id, { id: `elbow_${id}`, type: 'armJoint', param, sign, physics: 'arm_forearm', pivot: elbowPivot, gain: 0.55 });
        add(id, { id: `arm_${id}`, type: 'armSwing', param, sign, physics: 'arm', ...(shoulderPivot ? { pivot: shoulderPivot } : {}) });
      } else if (seg === 'forearm') {
        const ep = elbowPivot ?? { x: p.x + p.image.width / 2, y: p.y + p.image.height * 0.1 };
        add(id, { id: `elbow_${id}`, type: 'armJoint', param, sign, physics: 'arm_forearm', pivot: ep, gain: 0.55 });
        add(id, { id: `arm_${id}`, type: 'armSwing', param, sign, physics: 'arm', ...(shoulderPivot ? { pivot: shoulderPivot } : {}) });
      } else {
        add(id, { id: `arm_${id}`, type: 'armSwing', param, sign, physics: 'arm', ...(shoulderPivot ? { pivot: shoulderPivot } : {}) });
      }
    }
    for (const r of SWAY) {
      if (r.re.test(id)) add(id, { id: `sway_${id}`, type: 'hairSway', physics: r.physics, manual: r.manual, part: id, weightPower: r.weightPower });
    }
    // a tip segment rides on its parent: its own swing first, then the parent's (so the tip swings more than the root)
    const low = /^(.+)_low(?:_[lcr])?$/i.exec(id);
    if (low && idSet.has(low[1].toLowerCase())) (own[id] ??= []).push(`sway_${ids.find((i) => i.toLowerCase() === low[1].toLowerCase())}`);
    if (/^(body|jacket_torso)$/i.test(id) && !(k === 'body' && idSet.has('jacket_torso'))) add(id, { id: `bust_${id}`, type: 'bust', physics: 'bust', part: id });
  }

  const byId = new Map(sorted.map((p) => [p.id, p]));
  const resolveHead = (p: Part): boolean => {
    if (p.head !== undefined) return p.head;
    if (isHeadPart(p.id)) return true;
    const seen = new Set<string>([p.id]);
    let cur = p.parentId ? byId.get(p.parentId) : undefined;
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      if (cur.head !== undefined) return cur.head;
      if (isHeadPart(cur.id)) return true;
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    if (p.clippingId) {
      const target = byId.get(p.clippingId);
      if (target) return target.head ?? isHeadPart(target.id);
    }
    return false;
  };

  const rigParts: RigPart[] = sorted.map((p) => {
    const head = resolveHead(p);
    const chain = [...(own[p.id] ?? [])];
    if (head) chain.push('headTurn');
    chain.push('breath', 'bodyRotate');
    const bw = p.image.width;
    const bh = p.image.height;
    const role = faceRole(p.id);
    const centred = !!role || /^brow_/i.test(p.id);
    const anchor = p.pivot ?? (centred ? { x: p.x + bw / 2, y: p.y + bh / 2 } : { x: p.x + bw / 2, y: p.y + bh * 0.04 });
    return {
      id: p.id,
      name: PART_NAMES[p.id as PartId] ?? p.name ?? p.id,
      texture: `parts/${p.id}.png`,
      bounds: { x: p.x, y: p.y, w: bw, h: bh },
      z: p.z,
      depth: p.depth ?? depthOf(p.id),
      anchor,
      mesh: buildMesh(p),
      deformers: chain,
      head,
      ...(p.nameZh ? { nameZh: p.nameZh } : {}),
      ...(p.group ? { group: p.group } : {}),
      ...(p.clippingId ? { clippingId: p.clippingId } : {}),
      ...(p.blendMode && p.blendMode !== 'normal' ? { blendMode: p.blendMode } : {}),
      ...(p.parentId ? { parentId: p.parentId } : {}),
    };
  });

  return {
    format: 'lobehub-live2d-studio/rig@1',
    generator: 'lobehub-live2d-studio',
    canvas,
    layout,
    parameters: PARAMS,
    parts: rigParts,
    deformers,
    physics: buildPhysics(ids),
  };
}
