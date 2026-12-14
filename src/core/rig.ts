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
  if (k === 'nose') return 0.7;
  if (k.startsWith('eye_')) return 0.95;
  if (k.startsWith('brow_')) return 1.0;
  if (k.startsWith('mouth')) return 0.9;
  if (k === 'ahoge') return 1.0;
  if (k.startsWith('hair_side') || k.startsWith('hair_tip')) return 1.1;
  if (k === 'front_hair' || k === 'hair_bangs') return 1.2;
  return 0;
}

const HEAD_RE = /^(back_hair|twintail_[lr]|hair_|front_hair|ahoge|cat_ear|ear_|face|nose|eye_|brow_|mouth)/i;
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
  /** physics chain this one rides on (simulated first) when the name alone does not say */
  parent?: string;
}

/** which parts hang loose and swing, and with which spring */
const SWAY: SwayRule[] = [
  { re: /^(front_hair|hair_bangs)$/i, physics: 'hair_front', name: 'Front hair', gain: 'ParamPhysicsGain', stiffness: 70, damping: 5.5, inertia: 16, idle: 0.5, weightPower: 1.4, manual: 'ParamHairFront' },
  { re: /^back_hair$/i, physics: 'hair_back', name: 'Back hair', gain: 'ParamPhysicsGain', stiffness: 45, damping: 4, inertia: 20, idle: 0.7, weightPower: 1.2, manual: 'ParamHairBack' },
  { re: /^twintail_l$/i, physics: 'tail_l', name: 'Twintail L', gain: 'ParamTwintailSway', stiffness: 34, damping: 2.6, inertia: 26, idle: 1.2, weightPower: 1.0, manual: 'ParamHairTailL' },
  { re: /^twintail_r$/i, physics: 'tail_r', name: 'Twintail R', gain: 'ParamTwintailSway', stiffness: 34, damping: 2.6, inertia: 26, idle: 1.2, weightPower: 1.0, manual: 'ParamHairTailR' },
  { re: /^back_hair_low$/i, physics: 'hair_back_low', name: 'Back hair (tips)', gain: 'ParamPhysicsGain', stiffness: 30, damping: 2.8, inertia: 24, idle: 1.1, weightPower: 1.0, manual: '' },
  { re: /^twintail_l_low$/i, physics: 'tail_l_low', name: 'Twintail L (tip)', gain: 'ParamTwintailSway', stiffness: 22, damping: 2.0, inertia: 32, idle: 1.5, weightPower: 1.0, manual: '' },
  { re: /^twintail_r_low$/i, physics: 'tail_r_low', name: 'Twintail R (tip)', gain: 'ParamTwintailSway', stiffness: 22, damping: 2.0, inertia: 32, idle: 1.5, weightPower: 1.0, manual: '' },
  // the hair blocks of the hair tier (HAIR_BLOCKS in lib/splitPlan.ts): each block has its own spring, softer and slower from the
  // bangs to the side locks to the tips, and a tip rides on the side lock above it so it swings more than its root
  { re: /^hair_side_l$/i, physics: 'hair_side_l', name: 'Side hair L', gain: 'ParamPhysicsGain', stiffness: 40, damping: 3.2, inertia: 24, idle: 1.0, weightPower: 1.1, manual: 'ParamHairTailL' },
  { re: /^hair_side_r$/i, physics: 'hair_side_r', name: 'Side hair R', gain: 'ParamPhysicsGain', stiffness: 40, damping: 3.2, inertia: 24, idle: 1.0, weightPower: 1.1, manual: 'ParamHairTailR' },
  { re: /^hair_tip_l$/i, physics: 'hair_tip_l', name: 'Hair tips L', gain: 'ParamPhysicsGain', stiffness: 24, damping: 2.2, inertia: 30, idle: 1.4, weightPower: 1.0, manual: '', parent: 'hair_side_l' },
  { re: /^hair_tip_r$/i, physics: 'hair_tip_r', name: 'Hair tips R', gain: 'ParamPhysicsGain', stiffness: 24, damping: 2.2, inertia: 30, idle: 1.4, weightPower: 1.0, manual: '', parent: 'hair_side_r' },
  // accessories of the full tier (BODY_BLOCKS in lib/splitPlan.ts): loose ones swing a little, a back accessory (wings, cape) lags behind
  { re: /^acc_head$/i, physics: 'acc_head', name: 'Head accessories', gain: 'ParamPhysicsGain', stiffness: 80, damping: 5, inertia: 14, idle: 0.5, weightPower: 1.2, manual: '' },
  { re: /^acc_ear_l$/i, physics: 'acc_ear_l', name: 'Earring L', gain: 'ParamPhysicsGain', stiffness: 36, damping: 2.4, inertia: 26, idle: 1.1, weightPower: 1.0, manual: '' },
  { re: /^acc_ear_r$/i, physics: 'acc_ear_r', name: 'Earring R', gain: 'ParamPhysicsGain', stiffness: 36, damping: 2.4, inertia: 26, idle: 1.1, weightPower: 1.0, manual: '' },
  { re: /^acc_back$/i, physics: 'acc_back', name: 'Back accessory', gain: 'ParamPhysicsGain', stiffness: 38, damping: 3.2, inertia: 20, idle: 0.8, weightPower: 1.1, manual: '' },
  { re: /^acc_hang$/i, physics: 'acc_hang', name: 'Hanging charms', gain: 'ParamSkirtSway', stiffness: 40, damping: 2.6, inertia: 14, idle: 0.6, weightPower: 1.2, manual: '' },
  { re: /^ahoge$/i, physics: 'ahoge', name: 'Ahoge', gain: 'ParamPhysicsGain', stiffness: 120, damping: 5, inertia: 22, idle: 0.9, weightPower: 1.0, manual: '' },
  { re: /^skirt/i, physics: 'skirt', name: 'Skirt', gain: 'ParamSkirtSway', stiffness: 60, damping: 4, inertia: 7, idle: 0.25, weightPower: 1.0, manual: '' },
  { re: /^(hip_pouch_ribbon_[lr]|ribbon_[lr]|ribbon_bow|strap_[lr])$/i, physics: 'ribbon', name: 'Ribbon / pouch', gain: 'ParamSkirtSway', stiffness: 55, damping: 3, inertia: 12, idle: 0.5, weightPower: 1.2, manual: '' },
];

/** regular grid mesh over the texture; cells with no visible pixels are dropped */
export function buildMesh(part: Part): MeshData {
  const { width: w, height: h, data } = part.image;
  const cols = Math.max(3, Math.min(28, Math.round(w / 22)));
  const rows = Math.max(3, Math.min(28, Math.round(h / 22)));
  const vertices: number[] = [];
  const uvs: number[] = [];
  for (let r = 0; r <= rows; r++) {
    for (let c = 0; c <= cols; c++) {
      const u = (c / cols) * w;
      const v = (r / rows) * h;
      uvs.push(u, v);
      vertices.push(part.x + u, part.y + v);
    }
  }
  const triangles: number[] = [];
  const stride = cols + 1;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x0 = Math.floor((c / cols) * w);
      const x1 = Math.min(w, Math.ceil(((c + 1) / cols) * w));
      const y0 = Math.floor((r / rows) * h);
      const y1 = Math.min(h, Math.ceil(((r + 1) / rows) * h));
      let visible = false;
      for (let y = y0; y < y1 && !visible; y++) {
        for (let x = x0; x < x1; x++) {
          if (data[(y * w + x) * 4 + 3] > 8) {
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
  for (const id of ids) {
    for (const r of SWAY) {
      if (r.re.test(id) && !defs.has(r.physics)) {
        const parent = r.parent ?? (r.physics.endsWith('_low') ? r.physics.replace(/_low$/, '') : undefined);
        defs.set(r.physics, { id: r.physics, name: r.name, gainParam: r.gain, stiffness: r.stiffness, damping: r.damping, inertia: r.inertia, idle: r.idle, ...(parent ? { parent } : {}) });
      }
    }
  }
  const all = [...ids];
  if (all.some((i) => /^arm_[lr]$/i.test(i))) defs.set('arm', { id: 'arm', name: 'Arms', gainParam: 'ParamPhysicsGain', stiffness: 50, damping: 3.5, inertia: 10, idle: 0.3 });
  if (all.some((i) => /^cat_ear_/i.test(i))) defs.set('cat_ear', { id: 'cat_ear', name: 'Cat ears', gainParam: 'ParamPhysicsGain', stiffness: 80, damping: 3.5, inertia: 14, idle: 0.4 });
  if (all.some((i) => /^(body|jacket_torso)$/i.test(i))) defs.set('bust', { id: 'bust', name: 'Bust', gainParam: 'ParamBustSway', stiffness: 90, damping: 4, inertia: 1, idle: 0.02 });
  // parents are simulated before their children
  return [...defs.values()].sort((a, b) => Number(!!a.parent) - Number(!!b.parent));
}

/** whether the renderer will clip this part with its eyeball's stencil mask (see render/passes.ts) */
function clippedByEyeball(id: string, parts: Part[]): boolean {
  const m = /^eye_([lr])_(iris|highlight\w*|starry)$/i.exec(id);
  if (!m) return false;
  const side = m[1].toLowerCase();
  const sclera = parts.find((q) => new RegExp(`^eye_${side}_sclera$`, 'i').test(q.id));
  const me = parts.find((q) => q.id === id);
  if (!sclera || !me) return false;
  if (/starry/i.test(m[2]) && (me.image.width > sclera.image.width * 1.3 || me.image.height > sclera.image.height * 1.6)) return false;
  return true;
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

  // eyes: all open-eye layers of one side squash together around the eye centre
  const eyeUnion: Record<'L' | 'R', { x0: number; y0: number; x1: number; y1: number } | null> = { L: null, R: null };
  for (const p of sorted) {
    const r = faceRole(p.id);
    if (!r || (r.kind !== 'eyeBase' && r.kind !== 'eyeStarry' && r.kind !== 'eyeCrease')) continue;
    const u = eyeUnion[r.side] ?? { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    u.x0 = Math.min(u.x0, p.x);
    u.y0 = Math.min(u.y0, p.y);
    u.x1 = Math.max(u.x1, p.x + p.image.width);
    u.y1 = Math.max(u.y1, p.y + p.image.height);
    eyeUnion[r.side] = u;
  }

  for (const p of sorted) {
    const id = p.id;
    const k = id.toLowerCase();
    const role = faceRole(id);
    if (/^(body|body_inner)$/i.test(id)) add(id, { id: `neck_${id}`, type: 'neck' });
    if (role && (role.kind === 'eyeBase' || role.kind === 'eyeStarry' || role.kind === 'eyeCrease')) {
      const u = eyeUnion[role.side]!;
      const whole = /^eye_[lr]$/i.test(id);
      const gazeGain = whole || /iris|highlight|starry/.test(k) ? 1 : 0;
      add(id, {
        id: `eye_${id}`, type: 'eyeOpen', param: `ParamEye${role.side}Open`, smile: `ParamEye${role.side}Smile`, gazeX: 'ParamEyeBallX', gazeY: 'ParamEyeBallY',
        brow: hasBrows ? '' : 'ParamBrowY', masked: clippedByEyeball(id, parts), jelly: /highlight/i.test(id), part: id, pivot: { x: (u.x0 + u.x1) / 2, y: u.y0 + (u.y1 - u.y0) * 0.45 }, eyeW: u.x1 - u.x0, gazeGain,
      });
    } else if (role && role.kind === 'mouthBase') {
      add(id, { id: `m_${id}`, type: 'mouthOpen', param: 'ParamMouthOpenY', part: 'mouth' });
    } else if (role && (role.kind === 'mouthOpen' || role.kind === 'mouthA' || role.kind === 'mouthI' || role.kind === 'mouthTeeth' || role.kind === 'mouthPout' || role.kind === 'mouthSmile')) {
      const kind = role.kind === 'mouthPout' ? 'o' : role.kind === 'mouthSmile' || role.kind === 'mouthI' ? 'smile' : 'open';
      add(id, { id: `mv_${id}`, type: 'mouthVariant', param: 'ParamMouthOpenY', kind });
    } else if (/^brow_/i.test(id)) {
      const cxp = p.x + p.image.width / 2;
      add(id, { id: `brow_${id}`, type: 'brow', y: 'ParamBrowY', angle: 'ParamBrowAngle', sign: cxp < layout.axisX ? 1 : -1 });
    } else if (/^cat_ear_[lr]$/i.test(id)) {
      add(id, { id: `ear_${id}`, type: 'catEar', physics: 'cat_ear', sign: p.x + p.image.width / 2 > layout.axisX ? 1 : -1 });
    } else if (/^arm_[lr]$/i.test(id)) {
      // the arm on the right of the image is the model's left arm and swings the opposite way
      add(id, { id: `arm_${id}`, type: 'armSwing', param: `ParamArm${id.slice(-1).toUpperCase()}`, sign: p.x + p.image.width / 2 > layout.axisX ? -1 : 1, physics: 'arm' });
    }
    for (const r of SWAY) {
      if (r.re.test(id)) add(id, { id: `sway_${id}`, type: 'hairSway', physics: r.physics, manual: r.manual, part: id, weightPower: r.weightPower });
    }
    // a tip segment rides on its parent: its own swing first, then the parent's (so the tip swings more than the root)
    const low = /^(.+)_low$/i.exec(id);
    if (low && idSet.has(low[1].toLowerCase())) (own[id] ??= []).push(`sway_${ids.find((i) => i.toLowerCase() === low[1].toLowerCase())}`);
    const tip = /^hair_tip_([lr])$/i.exec(id);
    if (tip && idSet.has(`hair_side_${tip[1].toLowerCase()}`)) (own[id] ??= []).push(`sway_${ids.find((i) => i.toLowerCase() === `hair_side_${tip[1].toLowerCase()}`)}`);
    if (/^(body|jacket_torso)$/i.test(id) && !(k === 'body' && idSet.has('jacket_torso'))) add(id, { id: `bust_${id}`, type: 'bust', physics: 'bust', part: id });
  }

  const rigParts: RigPart[] = sorted.map((p) => {
    const head = p.head ?? isHeadPart(p.id);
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
