import { describe, expect, it } from 'vitest';
import { Controller } from '../src/core/controller.ts';
import { deformRig, makeCtx, transformPoint } from '../src/core/deform.ts';
import { PARAMS, defaultValues } from '../src/core/params.ts';
import { PhysicsSimulator } from '../src/core/physics.ts';
import { buildRig } from '../src/core/rig.ts';
import { autoSplit } from '../src/core/segmentation.ts';
import { syntheticCharacter } from './fixtures.ts';

const img = syntheticCharacter();
const split = autoSplit(img)!;
const rig = buildRig(split.parts, split.layout, { width: img.width, height: img.height });

const extent = (arr: Float32Array, axis: 0 | 1) => {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = axis; i < arr.length; i += 2) {
    lo = Math.min(lo, arr[i]);
    hi = Math.max(hi, arr[i]);
  }
  return hi - lo;
};
const mean = (arr: Float32Array, axis: 0 | 1) => {
  let s = 0;
  for (let i = axis; i < arr.length; i += 2) s += arr[i];
  return s / (arr.length / 2);
};

describe('rig structure', () => {
  it('declares the required Live2D-style parameters', () => {
    const ids = rig.parameters.map((p) => p.id);
    for (const id of ['ParamAngleX', 'ParamAngleY', 'ParamAngleZ', 'ParamEyeLOpen', 'ParamEyeROpen', 'ParamBreath', 'ParamBodyAngleX', 'ParamHairFront', 'ParamTwintailSway', 'ParamWind']) {
      expect(ids).toContain(id);
    }
    expect(PARAMS.every((p) => p.min < p.max && p.default >= p.min && p.default <= p.max)).toBe(true);
  });
  it('builds a mesh per part with consistent buffers', () => {
    for (const p of rig.parts) {
      expect(p.mesh.vertices.length).toBe((p.mesh.cols + 1) * (p.mesh.rows + 1) * 2);
      expect(p.mesh.uvs.length).toBe(p.mesh.vertices.length);
      expect(p.mesh.triangles.length % 3).toBe(0);
      expect(p.mesh.triangles.length).toBeGreaterThan(0);
      expect(Math.max(...p.mesh.triangles)).toBeLessThan(p.mesh.vertices.length / 2);
    }
  });
  it('has physics chains for hair and bust', () => {
    expect(rig.physics.map((p) => p.id)).toEqual(expect.arrayContaining(['hair_front', 'hair_back', 'tail_l', 'tail_r', 'bust']));
  });
});

describe('parameter → deformation', () => {
  const rest = deformRig(rig, defaultValues()).positions;

  it('is the identity at the default pose', () => {
    for (const p of rig.parts) {
      const pos = rest.get(p.id)!;
      for (let i = 0; i < pos.length; i++) expect(Math.abs(pos[i] - p.mesh.vertices[i])).toBeLessThan(1e-3);
    }
  });
  it('ParamEyeLOpen=0 squashes the left eye vertically but not the right eye', () => {
    const v = { ...defaultValues(), ParamEyeLOpen: 0 };
    const out = deformRig(rig, v).positions;
    const before = extent(rest.get('eye_l')!, 1);
    expect(extent(out.get('eye_l')!, 1)).toBeLessThan(before * 0.08);
    expect(extent(out.get('eye_r')!, 1)).toBeCloseTo(extent(rest.get('eye_r')!, 1), 3);
  });
  it('ParamAngleX turns the head with depth parallax (eyes move farther than the face)', () => {
    const v = { ...defaultValues(), ParamAngleX: 30 };
    const out = deformRig(rig, v).positions;
    const dFace = mean(out.get('face')!, 0) - mean(rest.get('face')!, 0);
    const dEye = mean(out.get('eye_l')!, 0) - mean(rest.get('eye_l')!, 0);
    const dBody = mean(out.get('body')!, 0) - mean(rest.get('body')!, 0);
    expect(dFace).toBeGreaterThan(1);
    expect(dEye).toBeGreaterThan(dFace);
    expect(Math.abs(dBody)).toBeLessThan(0.5);
    // symmetric
    const neg = deformRig(rig, { ...defaultValues(), ParamAngleX: -30 }).positions;
    expect(mean(neg.get('face')!, 0) - mean(rest.get('face')!, 0)).toBeCloseTo(-dFace, 1);
  });
  it('ParamAngleZ rolls the head about the neck', () => {
    const out = deformRig(rig, { ...defaultValues(), ParamAngleZ: 20 }).positions;
    const dx = mean(out.get('front_hair')!, 0) - mean(rest.get('front_hair')!, 0);
    expect(Math.abs(dx)).toBeGreaterThan(2);
  });
  it('ParamAngleY shifts head parts vertically', () => {
    const out = deformRig(rig, { ...defaultValues(), ParamAngleY: 30 }).positions;
    expect(mean(out.get('eye_l')!, 1)).toBeLessThan(mean(rest.get('eye_l')!, 1) - 1);
  });
  it('ParamBreath raises the head and expands the torso', () => {
    const out = deformRig(rig, { ...defaultValues(), ParamBreath: 1 }).positions;
    expect(mean(out.get('face')!, 1)).toBeLessThan(mean(rest.get('face')!, 1));
    expect(extent(out.get('body')!, 1)).toBeGreaterThan(extent(rest.get('body')!, 1));
  });
  it('ParamBodyAngleX shifts the whole body sideways', () => {
    const out = deformRig(rig, { ...defaultValues(), ParamBodyAngleX: 10 }).positions;
    expect(mean(out.get('body')!, 0)).toBeGreaterThan(mean(rest.get('body')!, 0));
    expect(mean(out.get('face')!, 0)).toBeGreaterThan(mean(rest.get('face')!, 0));
  });
  it('ParamMouthOpenY stretches the mouth', () => {
    const out = deformRig(rig, { ...defaultValues(), ParamMouthOpenY: 1 }).positions;
    expect(extent(out.get('mouth')!, 1)).toBeGreaterThan(extent(rest.get('mouth')!, 1) * 2);
  });
  it('hair sway bends the tips more than the roots', () => {
    const out = deformRig(rig, { ...defaultValues(), ParamHairTailL: 1 }).positions;
    const part = rig.parts.find((p) => p.id === 'twintail_l')!;
    const pos = out.get('twintail_l')!;
    const cols = part.mesh.cols + 1;
    const top = Math.abs(pos[0] - part.mesh.vertices[0]);
    const tipIdx = (part.mesh.rows * cols) * 2;
    const tip = Math.hypot(pos[tipIdx] - part.mesh.vertices[tipIdx], pos[tipIdx + 1] - part.mesh.vertices[tipIdx + 1]);
    expect(tip).toBeGreaterThan(top + 5);
  });
  it('transformPoint matches the mesh vertices', () => {
    const v = { ...defaultValues(), ParamAngleX: 15, ParamBreath: 0.5 };
    const ctx = makeCtx(rig, v);
    const part = rig.parts.find((p) => p.id === 'face')!;
    const out = deformRig(rig, v).positions.get('face')!;
    const p = transformPoint(ctx, part, part.mesh.vertices[10], part.mesh.vertices[11]);
    expect(p[0]).toBeCloseTo(out[10], 3);
    expect(p[1]).toBeCloseTo(out[11], 3);
  });
});

describe('physics', () => {
  it('stays at rest-ish without input and responds to a head swing, then settles', () => {
    const sim = new PhysicsSimulator();
    const v = defaultValues();
    let peak = 0;
    for (let i = 0; i < 60; i++) sim.step(1 / 60, rig.physics, v);
    for (let i = 0; i < 40; i++) {
      v.ParamAngleX = Math.min(30, i * 3);
      const o = sim.step(1 / 60, rig.physics, v);
      peak = Math.max(peak, Math.abs(o.tail_l));
    }
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(28 * 2);
    let tail = 0;
    for (let i = 0; i < 600; i++) tail = Math.abs(sim.step(1 / 60, rig.physics, v).tail_l);
    expect(tail).toBeLessThan(peak);
  });
  it('wind produces a sustained deflection and zero gain disables output', () => {
    const sim = new PhysicsSimulator();
    const v = { ...defaultValues(), ParamWind: 1 };
    let o: Record<string, number> = {};
    for (let i = 0; i < 300; i++) o = sim.step(1 / 60, rig.physics, v);
    expect(Math.abs(o.tail_r)).toBeGreaterThan(1.5);
    const off = new PhysicsSimulator().step(1 / 60, rig.physics, v, false);
    expect(Object.values(off).every((x) => x === 0)).toBe(true);
  });
});

describe('controller (auto animation + sliders)', () => {
  it('auto blink closes and reopens the eyes', () => {
    const c = new Controller();
    c.rng = () => 0;
    let min = 1;
    let reopened = false;
    for (let i = 0; i < 60 * 8; i++) {
      const v = c.update(1 / 60);
      min = Math.min(min, v.ParamEyeLOpen);
      if (min < 0.2 && v.ParamEyeLOpen > 0.95) reopened = true;
    }
    expect(min).toBeLessThan(0.1);
    expect(reopened).toBe(true);
  });
  it('a manually fixed eye value is not overwritten once auto blink is disabled', () => {
    const c = new Controller();
    c.toggles.blink = false;
    c.setBase('ParamEyeLOpen', 0.4);
    for (let i = 0; i < 400; i++) expect(c.update(1 / 60).ParamEyeLOpen).toBeCloseTo(0.4, 5);
  });
  it('breath oscillates automatically and manual breath takes over', () => {
    const c = new Controller();
    const vals: number[] = [];
    for (let i = 0; i < 60 * 8; i++) vals.push(c.update(1 / 60).ParamBreath);
    expect(Math.max(...vals) - Math.min(...vals)).toBeGreaterThan(0.9);
    c.setBase('ParamBreath', 0.7);
    expect(c.toggles.breath).toBe(false);
    expect(c.update(1 / 60).ParamBreath).toBeCloseTo(0.7, 5);
  });
  it('pointer follow turns the face and gaze toward the pointer', () => {
    const c = new Controller();
    c.toggles.blink = false;
    c.pointer = { x: 1, y: -1 };
    let v = c.values;
    for (let i = 0; i < 120; i++) v = c.update(1 / 60);
    expect(v.ParamAngleX).toBeGreaterThan(15);
    expect(v.ParamAngleY).toBeGreaterThan(10);
    expect(v.ParamEyeBallX).toBeGreaterThan(0.5);
    c.toggles.follow = false;
    for (let i = 0; i < 120; i++) v = c.update(1 / 60);
    expect(Math.abs(v.ParamAngleX)).toBeLessThan(3);
  });
  it('expressions tween parameter values; motions are transient', () => {
    const c = new Controller();
    c.toggles.blink = false;
    c.setExpression('wink');
    let v = c.values;
    for (let i = 0; i < 40; i++) v = c.update(1 / 60);
    expect(v.ParamEyeRSmile).toBeCloseTo(1, 1);
    expect(v.ParamEyeLSmile).toBeCloseTo(0, 1);
    expect(v.ParamEyeLOpen).toBeCloseTo(1, 1);
    c.triggerMotion('nod');
    let min = 0;
    for (let i = 0; i < 40; i++) min = Math.min(min, c.update(1 / 60).ParamAngleY);
    expect(min).toBeLessThan(-5);
    for (let i = 0; i < 120; i++) v = c.update(1 / 60);
    expect(c.activeMotions()).toHaveLength(0);
  });
});

describe('hair tip segments', () => {
  // a long back hair split into a root and a *_low tip that overlap by a band, as l2d.py / the AI split ship it
  const solid = (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(255) });
  const parts = [
    { id: 'back_hair', name: 'Back hair', image: solid(400, 600), x: 300, y: 200, z: 0, head: true },
    { id: 'back_hair_low', name: 'Back hair (tips)', image: solid(400, 600), x: 300, y: 700, z: 0, head: true },
    { id: 'face', name: 'Face', image: solid(300, 300), x: 350, y: 250, z: 1 },
  ];
  const layout = { bounds: { x: 300, y: 200, w: 400, h: 1100 }, axisX: 500, face: { x: 350, y: 250, w: 300, h: 300 }, eyeL: { x: 380, y: 350, w: 80, h: 40 }, eyeR: { x: 540, y: 350, w: 80, h: 40 }, mouth: { x: 470, y: 470, w: 60, h: 20 }, neckY: 550 };
  const hairRig = buildRig(parts as never, layout as never, { width: 1000, height: 1400 });
  const root = hairRig.parts.find((p) => p.id === 'back_hair')!;
  const tip = hairRig.parts.find((p) => p.id === 'back_hair_low')!;

  it('the tip follows the root where they overlap, however far the root swings', () => {
    for (const ang of [5, 15, 30]) {
      const ctx = makeCtx(hairRig, defaultValues(), { hair_back: ang, hair_back_low: ang * 1.3 });
      for (const y of [710, 740, 790]) {
        for (const x of [320, 500, 680]) {
          const a = transformPoint(ctx, root, x, y, [0, 0]);
          const b = transformPoint(ctx, tip, x, y, [0, 0]);
          expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(0.04 * root.bounds.h);
        }
      }
    }
  });
  it('the tip still swings further than the root below the seam', () => {
    const ctx = makeCtx(hairRig, defaultValues(), { hair_back: 10, hair_back_low: 13 });
    const still = makeCtx(hairRig, defaultValues(), { hair_back: 10, hair_back_low: 0 });
    const a = transformPoint(ctx, tip, 500, 1250, [0, 0]);
    const b = transformPoint(still, tip, 500, 1250, [0, 0]);
    expect(Math.abs(a[0] - b[0])).toBeGreaterThan(20);
  });
});
