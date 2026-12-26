import { describe, expect, it } from 'vitest';
import { buildRig } from '../src/core/rig.ts';
import type { Part } from '../src/core/types.ts';
import { planPasses, shadowOffset } from '../src/render/passes.ts';

const img = (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) });
const part = (id: string, x: number, y: number, w: number, h: number, z: number): Part => ({ id, name: id, image: img(w, h), x, y, z });
const layout = { bounds: { x: 0, y: 0, w: 400, h: 600 }, axisX: 200, face: { x: 120, y: 80, w: 160, h: 180 }, eyeL: { x: 140, y: 150, w: 40, h: 20 }, eyeR: { x: 220, y: 150, w: 40, h: 20 }, mouth: { x: 185, y: 220, w: 30, h: 10 }, neckY: 270 };
const parts: Part[] = [
  part('face', 120, 80, 160, 180, 7),
  part('eye_l_sclera', 140, 150, 40, 20, 9),
  part('eye_l_iris', 150, 148, 20, 22, 9.1),
  part('eye_l_highlight', 155, 152, 6, 6, 9.2),
  part('eye_l_lashes', 136, 140, 48, 22, 9.3),
  part('eye_l_starry', 130, 130, 70, 60, 10), // a whole replacement eye: not clipped
  part('eye_r_sclera', 220, 150, 40, 20, 9),
  part('eye_r_iris', 230, 148, 20, 22, 9.1),
  part('front_hair', 100, 40, 200, 160, 11),
];

describe('render pass plan', () => {
  const plan = planPasses(buildRig(parts, layout, { width: 400, height: 600 }).parts);
  it('eyeballs write a stencil value per side; their iris and highlights are clipped to it', () => {
    expect(plan.scleraRef.get('eye_l_sclera')).toBe(1);
    expect(plan.scleraRef.get('eye_r_sclera')).toBe(2);
    expect(plan.clipTo.get('eye_l_iris')).toBe(1);
    expect(plan.clipTo.get('eye_l_highlight')).toBe(1);
    expect(plan.clipTo.get('eye_r_iris')).toBe(2);
  });
  it('a whole replacement eye (the starry patch) is never clipped by the eyeball', () => {
    expect(plan.clipTo.has('eye_l_starry')).toBe(false);
  });
  it('the bangs cast a shadow on the face, and lashes/brows use a subtle see-through pass over the hair', () => {
    expect(plan.face).toBe('face');
    expect(plan.bangs).toEqual(['front_hair']);
    expect(plan.overlay.get('eye_l_lashes')).toBeCloseTo(0.28);
    const withBrows = planPasses(buildRig([...parts, part('brow_l', 138, 128, 44, 10, 9.6), part('brow_r', 218, 128, 44, 10, 9.6)], layout, { width: 400, height: 600 }).parts);
    expect(withBrows.overlay.get('brow_l')).toBeCloseTo(0.26);
    expect(withBrows.overlay.get('brow_r')).toBeCloseTo(0.26);
  });
  it('no shadow without bangs above the face; no see-through pass when nothing covers the lashes', () => {
    const none = planPasses(buildRig(parts.filter((p) => p.id !== 'front_hair'), layout, { width: 400, height: 600 }).parts);
    expect(none.face).toBeNull();
    expect(none.overlay.size).toBe(0);
  });
  it('the shadow drops a little and slides with the head turn', () => {
    const [x0, y0] = shadowOffset({}, 160);
    const [x1, y1] = shadowOffset({ ParamAngleX: 30, ParamAngleY: 30 }, 160);
    expect(y0).toBeGreaterThan(0);
    expect(x1).toBeGreaterThan(x0);
    expect(y1).toBeGreaterThan(y0);
  });
});

describe('gaze reach with a stencil mask', () => {
  it('only iris-like layers get the long reach; a whole eye keeps the short one', () => {
    const rig = buildRig(parts, layout, { width: 400, height: 600 });
    const masked = (id: string) => (rig.deformers.find((d) => d.type === 'eyeOpen' && d.part === id) as { masked?: boolean } | undefined)?.masked;
    expect(masked('eye_l_iris')).toBe(true);
    expect(masked('eye_l_highlight')).toBe(true);
    expect(masked('eye_l_starry')).toBe(false);
    expect(masked('eye_l_sclera')).toBe(false);
  });
});

describe('generalized clippingId, blendMode, and parentId support', () => {
  it('allocates stencil mask refs for arbitrary clippingId targets and preserves blendMode & parentId in the rig', () => {
    const extended: Part[] = [
      ...parts,
      { ...part('hair_shadow', 120, 80, 140, 60, 7.4), clippingId: 'face', blendMode: 'multiply', parentId: 'face' },
      { ...part('mouth_cavity', 185, 220, 30, 14, 8.8), parentId: 'face' },
      { ...part('teeth_upper', 188, 220, 24, 6, 8.9), clippingId: 'mouth_cavity', parentId: 'mouth_cavity' },
      { ...part('eye_l_glow', 152, 150, 12, 12, 9.25), clippingId: 'eye_l_sclera', blendMode: 'add' },
    ];
    const rig = buildRig(extended, layout, { width: 400, height: 600 });
    const plan = planPasses(rig.parts);

    // hair_shadow shares face's stencil ref (3) and keeps multiply blendMode
    expect(plan.maskRef.get('face')).toBe(3);
    expect(plan.clipTo.get('hair_shadow')).toBe(3);
    expect(plan.clipTarget.get('hair_shadow')).toBe('face');
    expect(rig.parts.find((p) => p.id === 'hair_shadow')?.blendMode).toBe('multiply');

    // teeth_upper triggers dynamic stencil ref allocation (>= 4) for mouth_cavity
    const cavityRef = plan.maskRef.get('mouth_cavity');
    expect(cavityRef).toBeGreaterThanOrEqual(4);
    expect(plan.clipTo.get('teeth_upper')).toBe(cavityRef);
    expect(plan.clipTarget.get('teeth_upper')).toBe('mouth_cavity');
    // teeth_upper inherits head=true from its parent/clipping target
    expect(rig.parts.find((p) => p.id === 'teeth_upper')?.head).toBe(true);

    // eye_l_glow explicitly clipped to eye_l_sclera shares sclera ref 1 and keeps add blendMode
    expect(plan.clipTo.get('eye_l_glow')).toBe(1);
    expect(rig.parts.find((p) => p.id === 'eye_l_glow')?.blendMode).toBe('add');
  });
});
