import type { Bone, Rig, RigPart, Skin } from './types.ts';
import type { Clip } from './clip.ts';
import type { Values } from './params.ts';

/** a 2D affine transform: x' = a x + c y + e, y' = b x + d y + f */
export type Mat = [number, number, number, number, number, number];
const IDENT: Mat = [1, 0, 0, 1, 0, 0];
const DEG = Math.PI / 180;

export const mul = (m: Mat, n: Mat): Mat => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];
export const invert = (m: Mat): Mat => {
  const det = m[0] * m[3] - m[1] * m[2] || 1e-9;
  const a = m[3] / det;
  const b = -m[1] / det;
  const c = -m[2] / det;
  const d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
};
const rotation = (deg: number): Mat => [Math.cos(deg * DEG), Math.sin(deg * DEG), -Math.sin(deg * DEG), Math.cos(deg * DEG), 0, 0];
const translation = (x: number, y: number): Mat => [1, 0, 0, 1, x, y];

/** the pose of one bone, kept in the controller's values: rotation (degrees) and offset (px) from its rest pose */
export const poseKey = (id: string, k: 'rot' | 'x' | 'y'): string => `bone.${id}.${k}`;
export const BONE_ROT_LIMIT = 180;

/** the transform that takes the bone's own space (joint at the origin, pointing along +x) to the canvas, at rest */
export function restMatrix(b: Bone): Mat {
  return mul(translation(b.x, b.y), rotation(b.angle));
}

const byIdOf = (bones: Bone[]): Map<string, Bone> => new Map(bones.map((b) => [b.id, b]));

/** bones ordered so a parent always comes before its children (a cycle or a missing parent is treated as a root) */
export function orderBones(bones: Bone[]): Bone[] {
  const byId = byIdOf(bones);
  const out: Bone[] = [];
  const seen = new Set<string>();
  const visit = (b: Bone, depth: number) => {
    if (seen.has(b.id)) return;
    const p = b.parent ? byId.get(b.parent) : undefined;
    if (p && depth < bones.length) visit(p, depth + 1);
    if (seen.has(b.id)) return;
    seen.add(b.id);
    out.push(b);
  };
  for (const b of bones) visit(b, 0);
  return out;
}

/** per bone: the transform that moves a rest-pose point to where the posed bone has taken it (identity at rest) */
export function skinMatrices(bones: Bone[], v: Values): Map<string, Mat> {
  const byId = byIdOf(bones);
  const world = new Map<string, Mat>();
  const skin = new Map<string, Mat>();
  for (const b of orderBones(bones)) {
    const rest = restMatrix(b);
    const parent = b.parent ? byId.get(b.parent) : undefined;
    const pw = parent && world.has(parent.id) ? world.get(parent.id)! : IDENT;
    const pr = parent && world.has(parent.id) ? restMatrix(parent) : IDENT;
    // the bone's rest transform relative to its parent, then its pose on top of that
    const local = mul(invert(pr), rest);
    const rot = v[poseKey(b.id, 'rot')] ?? 0;
    const dx = v[poseKey(b.id, 'x')] ?? 0;
    const dy = v[poseKey(b.id, 'y')] ?? 0;
    // the offset is in the parent's space, the rotation about the bone's own joint
    const w = mul(pw, mul(translation(dx, dy), mul(local, rotation(rot))));
    world.set(b.id, w);
    skin.set(b.id, mul(w, invert(rest)));
  }
  return skin;
}

/** where the bone's joint and tail are now (for drawing) */
export function boneEnds(bones: Bone[], v: Values): Map<string, { head: [number, number]; tail: [number, number] }> {
  const byId = byIdOf(bones);
  const world = new Map<string, Mat>();
  const out = new Map<string, { head: [number, number]; tail: [number, number] }>();
  for (const b of orderBones(bones)) {
    const parent = b.parent ? byId.get(b.parent) : undefined;
    const pw = parent && world.has(parent.id) ? world.get(parent.id)! : IDENT;
    const pr = parent && world.has(parent.id) ? restMatrix(parent) : IDENT;
    const w = mul(pw, mul(translation(v[poseKey(b.id, 'x')] ?? 0, v[poseKey(b.id, 'y')] ?? 0), mul(mul(invert(pr), restMatrix(b)), rotation(v[poseKey(b.id, 'rot')] ?? 0))));
    world.set(b.id, w);
    out.set(b.id, { head: [w[4], w[5]], tail: [w[0] * b.length + w[4], w[1] * b.length + w[5]] });
  }
  return out;
}

/** linear blend skinning of a part's vertices, in place */
export function skinVertices(part: RigPart, mats: Map<string, Mat>, out: Float32Array): void {
  const s = part.skin;
  if (!s) return;
  const n = s.bones.length;
  const ms = s.bones.map((id) => mats.get(id) ?? IDENT);
  for (let i = 0, vi = 0; i < out.length; i += 2, vi++) {
    const x = out[i];
    const y = out[i + 1];
    let nx = 0;
    let ny = 0;
    let total = 0;
    for (let j = 0; j < n; j++) {
      const w = s.weights[vi * n + j];
      if (!w) continue;
      const m = ms[j];
      nx += w * (m[0] * x + m[2] * y + m[4]);
      ny += w * (m[1] * x + m[3] * y + m[5]);
      total += w;
    }
    // the weights of a vertex that none of the bones hold sum to less than 1: the rest follows no bone
    out[i] = nx + (1 - total) * x;
    out[i + 1] = ny + (1 - total) * y;
  }
}

const segDist = (px: number, py: number, ax: number, ay: number, bx: number, by: number): number => {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
};
export const boneTail = (b: Bone): [number, number] => [b.x + Math.cos(b.angle * DEG) * b.length, b.y + Math.sin(b.angle * DEG) * b.length];

/**
 * Weights from distance: each vertex follows the nearest bones (at most `maxBones`), the closer the more; a vertex far from every
 * bone (further than `reach`, in canvas px) follows none. `only` limits which bones a part may follow (default: all).
 */
export function autoSkin(vertices: ArrayLike<number>, bones: Bone[], opts: { maxBones?: number; reach?: number; only?: string[] } = {}): Skin | null {
  const use = bones.filter((b) => !opts.only || opts.only.includes(b.id));
  if (!use.length) return null;
  const maxBones = opts.maxBones ?? 3;
  const reach = opts.reach ?? 0;
  const weights = new Array<number>((vertices.length / 2) * use.length).fill(0);
  const used = new Array<boolean>(use.length).fill(false);
  const tails = use.map(boneTail);
  for (let vi = 0; vi * 2 < vertices.length; vi++) {
    const px = vertices[vi * 2];
    const py = vertices[vi * 2 + 1];
    const d = use.map((b, j) => segDist(px, py, b.x, b.y, tails[j][0], tails[j][1]));
    const order = d.map((x, j) => j).sort((a, b) => d[a] - d[b]).slice(0, maxBones);
    if (reach > 0 && d[order[0]] > reach) continue;
    // inverse-square falloff with a floor so a vertex on a bone belongs to it
    const raw = order.map((j) => 1 / (d[j] * d[j] + 25));
    const sum = raw.reduce((a, b) => a + b, 0);
    order.forEach((j, k) => { weights[vi * use.length + j] = raw[k] / sum; used[j] = true; });
  }
  // keep only the bones some vertex follows
  const keep = use.map((b, j) => j).filter((j) => used[j]);
  if (!keep.length) return null;
  const n = vertices.length / 2;
  return { bones: keep.map((j) => use[j].id), weights: Array.from({ length: n * keep.length }, (_, k) => weights[Math.floor(k / keep.length) * use.length + keep[k % keep.length]]) };
}

/** what is kept with a model: its bones and how each part follows them */
export interface Skeleton {
  bones: Bone[];
  skins: Record<string, Skin>;
  /** keyframe animations of the bones */
  clips?: Clip[];
}

/** puts a skeleton on a rig (null removes it) */
export function applySkeleton(rig: Rig, sk: Skeleton | null | undefined): void {
  if (!sk || !sk.bones.length) {
    delete rig.bones;
    for (const p of rig.parts) delete p.skin;
    return;
  }
  rig.bones = sk.bones.map((b) => ({ ...b }));
  for (const p of rig.parts) {
    const s = sk.skins[p.id];
    if (s && s.weights.length === (p.mesh.vertices.length / 2) * s.bones.length) p.skin = s;
    else delete p.skin;
  }
}

/** a skeleton's bone ids, for the pose keys */
export const poseKeys = (bones: Bone[]): string[] => bones.flatMap((b) => [poseKey(b.id, 'rot'), poseKey(b.id, 'x'), poseKey(b.id, 'y')]);

export type BrushMode = 'add' | 'subtract' | 'smooth';

/**
 * Paints one bone's weight on a part around (cx, cy): `add` pulls the vertices toward the bone, `subtract` pushes them away, `smooth`
 * moves them toward the average of what is under the brush. The weights of each vertex stay summing to at most 1.
 * Returns the new skin (the bone is added to it when it was not there) and how many vertices were touched.
 */
export function paintWeights(vertices: ArrayLike<number>, skin: Skin | undefined, boneId: string, cx: number, cy: number, radius: number, strength: number, mode: BrushMode): { skin: Skin; touched: number } {
  const n = vertices.length / 2;
  let bones = skin ? skin.bones.slice() : [];
  let w = skin ? skin.weights.slice() : new Array<number>(0);
  if (!skin) w = new Array<number>(n * 0).fill(0);
  let col = bones.indexOf(boneId);
  if (col < 0) {
    const old = bones.length;
    bones = [...bones, boneId];
    const next = new Array<number>(n * bones.length).fill(0);
    for (let i = 0; i < n; i++) for (let j = 0; j < old; j++) next[i * bones.length + j] = w[i * old + j] ?? 0;
    w = next;
    col = bones.length - 1;
  }
  const m = bones.length;
  const inside: number[] = [];
  for (let i = 0; i < n; i++) if (Math.hypot(vertices[i * 2] - cx, vertices[i * 2 + 1] - cy) <= radius) inside.push(i);
  let avg = 0;
  if (mode === 'smooth' && inside.length) avg = inside.reduce((a, i) => a + w[i * m + col], 0) / inside.length;
  for (const i of inside) {
    const fall = 1 - Math.hypot(vertices[i * 2] - cx, vertices[i * 2 + 1] - cy) / radius;
    const k = Math.min(1, strength * (0.35 + 0.65 * fall));
    const cur = w[i * m + col];
    let next = cur;
    if (mode === 'add') next = cur + (1 - cur) * k;
    else if (mode === 'subtract') next = cur * (1 - k);
    else next = cur + (avg - cur) * k;
    w[i * m + col] = next;
    // the other bones give way so the total stays at most 1
    let others = 0;
    for (let j = 0; j < m; j++) if (j !== col) others += w[i * m + j];
    const room = 1 - next;
    if (others > room) {
      const f = others ? room / others : 0;
      for (let j = 0; j < m; j++) if (j !== col) w[i * m + j] *= f;
    }
  }
  return { skin: { bones, weights: w }, touched: inside.length };
}
