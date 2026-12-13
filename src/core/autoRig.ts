import type { Bone, Rig } from './types.ts';
import { autoSkin, type Skeleton } from './skeleton.ts';

type Box = { x0: number; y0: number; x1: number; y1: number };

function boxOf(v: ArrayLike<number>): Box | null {
  if (v.length < 2) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < v.length; i += 2) {
    x0 = Math.min(x0, v[i]); x1 = Math.max(x1, v[i]);
    y0 = Math.min(y0, v[i + 1]); y1 = Math.max(y1, v[i + 1]);
  }
  return { x0, y0, x1, y1 };
}
const union = (a: Box | null, b: Box | null): Box | null => (!a ? b : !b ? a : { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) });

/** a bone from its joint to its tip (canvas px) */
function bone(id: string, name: string, parent: string | null, a: [number, number], b: [number, number]): Bone {
  return { id, name, parent, x: a[0], y: a[1], angle: (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI, length: Math.max(4, Math.hypot(b[0] - a[0], b[1] - a[1])) };
}
const lerp = (a: [number, number], b: [number, number], t: number): [number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

const find = (rig: Rig, re: RegExp): Box | null => rig.parts.filter((p) => re.test(p.id)).reduce<Box | null>((acc, p) => union(acc, boxOf(p.mesh.vertices)), null);

/**
 * A humanoid skeleton laid out from where the parts are: hip → spine → neck → head, two-bone arms and legs, and a bone per hair
 * mass. Parts the character does not have are left out. Returns null when there is no body to hang bones on.
 */
export function generateSkeleton(rig: Rig): Skeleton | null {
  const whole = rig.parts.reduce<Box | null>((acc, p) => union(acc, boxOf(p.mesh.vertices)), null);
  const body = find(rig, /^body$/) ?? whole;
  if (!body) return null;
  const face = find(rig, /^face$/);
  const cx = (body.x0 + body.x1) / 2;
  const bh = body.y1 - body.y0;
  const bones: Bone[] = [];

  const legs = find(rig, /^leg_/);
  const hipY = legs ? legs.y0 : body.y0 + bh * 0.62;
  const hip: [number, number] = [cx, hipY];
  const chest: [number, number] = [cx, body.y0 + (hipY - body.y0) * 0.35];
  const neckTop: [number, number] = face ? [(face.x0 + face.x1) / 2, face.y1 - (face.y1 - face.y0) * 0.1] : [cx, body.y0 - bh * 0.05];
  const headTop: [number, number] = face ? [(face.x0 + face.x1) / 2, face.y0 - (face.y1 - face.y0) * 0.15] : [cx, body.y0 - bh * 0.3];
  bones.push(bone('hip', 'hip', null, hip, lerp(hip, chest, 0.5)));
  bones.push(bone('spine', 'spine', 'hip', lerp(hip, chest, 0.5), chest));
  bones.push(bone('neck', 'neck', 'spine', chest, neckTop));
  bones.push(bone('head', 'head', 'neck', neckTop, headTop));

  for (const side of ['l', 'r'] as const) {
    const arm = find(rig, new RegExp(`^arm_${side}`));
    if (arm) {
      const inner = Math.abs(arm.x0 - cx) < Math.abs(arm.x1 - cx) ? arm.x0 : arm.x1;
      const shoulder: [number, number] = [inner, arm.y0 + (arm.y1 - arm.y0) * 0.08];
      const wrist: [number, number] = [(arm.x0 + arm.x1) / 2, arm.y1 - (arm.y1 - arm.y0) * 0.04];
      const elbow = lerp(shoulder, wrist, 0.5);
      bones.push(bone(`upper_arm_${side}`, `upper arm ${side}`, 'spine', shoulder, elbow));
      bones.push(bone(`forearm_${side}`, `forearm ${side}`, `upper_arm_${side}`, elbow, wrist));
    }
    const leg = find(rig, new RegExp(`^leg_${side}`));
    if (leg) {
      const top: [number, number] = [(leg.x0 + leg.x1) / 2, leg.y0];
      const foot: [number, number] = [top[0], leg.y1 - (leg.y1 - leg.y0) * 0.04];
      const knee = lerp(top, foot, 0.5);
      bones.push(bone(`thigh_${side}`, `thigh ${side}`, 'hip', top, knee));
      bones.push(bone(`shin_${side}`, `shin ${side}`, `thigh_${side}`, knee, foot));
    }
  }

  // one bone down each hair mass, from the head
  const hairs: [string, RegExp][] = [['hair_back', /^back_hair/], ['hair_l', /^(twintail_l|hair_tip_l|hair_side_l)/], ['hair_r', /^(twintail_r|hair_tip_r|hair_side_r)/]];
  for (const [id, re] of hairs) {
    const b = find(rig, re);
    if (!b) continue;
    const top: [number, number] = [(b.x0 + b.x1) / 2, b.y0 + (b.y1 - b.y0) * 0.15];
    const end: [number, number] = [top[0], b.y1 - (b.y1 - b.y0) * 0.05];
    if (end[1] - top[1] > 20) bones.push(bone(id, id.replace('_', ' '), 'head', top, end));
  }
  return { bones, skins: {} };
}

/** fills `sk.skins` for every part from the distance to the bones */
export function bindAll(rig: Rig, sk: Skeleton): void {
  const reach = Math.max(40, 0.08 * Math.max(rig.canvas.width, rig.canvas.height));
  sk.skins = {};
  for (const p of rig.parts) {
    const s = autoSkin(p.mesh.vertices, sk.bones, { reach });
    if (s) sk.skins[p.id] = s;
  }
}
