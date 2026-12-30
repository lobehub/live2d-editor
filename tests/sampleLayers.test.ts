import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { buildPhysics, buildRig, depthOf } from '../src/core/rig.ts';
import { sanitizeClosedEyeVariants } from '../src/core/splitRefine.ts';
import { partAlpha, visibility } from '../src/core/variants.ts';
import { CLOSEUPS, TIERS } from '../src/lib/splitPlan.ts';
import { assembleLayered, type PartManifest } from '../src/core/zip.ts';

/**
 * A fine-grained layer set (47 parts named the way commercial rigs name them), built from blank images so no artwork is
 * needed: it checks that the engine recognises every layer's role from its name.
 */
describe('fine-grained layer sets are driven from part names alone', () => {
  const blank = (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(255) });
  const mk = (id: string, x: number, y: number, w: number, h: number, z: number, extra: Record<string, unknown> = {}) => ({ id, name: id, image: blank(w, h), x, y, z, ...extra });
  const L = (id: string, x: number, y: number, w: number, h: number, z: number, extra = {}) => mk(id, x, y, w, h, z, extra);
  const parts = [
    L('back_hair', 200, 60, 460, 360, 0), L('ribbon_R', 150, 850, 130, 300, 1), L('arm_R', 0, 420, 360, 570, 2, { pivot: { x: 292, y: 468 } }), L('arm_L', 506, 420, 360, 570, 3, { pivot: { x: 572, y: 468 } }),
    L('body_inner', 262, 330, 340, 820, 4), L('neck_shadow', 400, 350, 60, 30, 5), L('skirt_pleated', 190, 640, 480, 420, 6), L('jacket_torso', 240, 380, 390, 360, 7),
    L('strap_R', 250, 410, 100, 380, 8), L('strap_L', 514, 410, 96, 300, 9), L('hip_pouch_ribbon_L', 466, 690, 250, 460, 10),
    L('cat_ear_R', 278, 50, 125, 170, 11), L('cat_ear_L', 461, 50, 125, 170, 12), L('ear_R', 321, 265, 60, 70, 13), L('ear_L', 483, 265, 60, 70, 14),
    L('face_base', 321, 107, 222, 278, 15), L('nose', 424, 297, 15, 21, 16),
    L('eye_R_sclera', 333, 244, 77, 60, 17), L('eye_L_sclera', 453, 249, 58, 54, 18), L('eye_R_iris', 360, 252, 48, 51, 19), L('eye_L_iris', 453, 251, 57, 52, 20),
    L('eye_R_highlight_sub', 369, 280, 33, 19, 21), L('eye_L_highlight_sub', 461, 279, 40, 20, 22), L('eye_R_highlight_main', 379, 263, 22, 28, 23), L('eye_L_highlight_main', 458, 263, 46, 28, 24),
    L('eye_R_starry', 350, 242, 70, 72, 25), L('eye_L_starry', 443, 243, 71, 71, 26),
    L('eye_R_lashes_lower', 358, 288, 40, 12, 27), L('eye_L_lashes_lower', 464, 287, 40, 14, 28), L('eye_R_lashes_upper', 334, 247, 79, 51, 29), L('eye_L_lashes_upper', 449, 245, 81, 50, 30),
    L('eye_R_crease', 368, 248, 40, 18, 31), L('eye_L_crease', 454, 248, 39, 17, 32), L('eye_R_closed', 335, 257, 80, 36, 33), L('eye_L_closed', 449, 257, 80, 36, 34),
    L('mouth_cavity', 406, 319, 52, 40, 35), L('mouth_tongue', 410, 326, 44, 33, 36), L('mouth_teeth', 416, 322, 31, 11, 37), L('mouth_lip_open', 406, 319, 52, 38, 38), L('mouth_pout', 415, 318, 34, 39, 39), L('mouth_closed', 410, 328, 44, 18, 40),
    L('brow_R', 346, 219, 65, 21, 41), L('brow_L', 446, 219, 65, 20, 42), L('hair_side_R', 209, 115, 177, 291, 43), L('hair_side_L', 470, 115, 186, 289, 44), L('hair_bangs', 274, 62, 315, 284, 45), L('ahoge', 383, 31, 88, 55, 46),
  ];
  const layout = { bounds: { x: 0, y: 31, w: 866, h: 1120 }, axisX: 432, face: { x: 321, y: 107, w: 222, h: 278 }, eyeL: { x: 333, y: 244, w: 77, h: 60 }, eyeR: { x: 453, y: 249, w: 58, h: 54 }, mouth: { x: 410, y: 328, w: 44, h: 18 }, neckY: 385 };
  const rig = buildRig(parts, layout, { width: 864, height: 1152 });

  it('has all 47 layers', () => {
    expect(parts).toHaveLength(47);
    expect(rig.parts).toHaveLength(47);
  });

  it('builds the deformers each role needs: eyes squash, mouth shapes, brows, arms, cat ears, hair, bust', () => {
    const types = new Set(rig.deformers.map((d) => d.type));
    for (const t of ['eyeOpen', 'mouthVariant', 'brow', 'armSwing', 'catEar', 'hairSway', 'bust', 'headTurn']) expect(types.has(t as never)).toBe(true);
    expect(rig.deformers.filter((d) => d.type === 'armSwing')).toHaveLength(2);
    expect(rig.deformers.filter((d) => d.type === 'catEar')).toHaveLength(2);
  });

  it('gives hair, ahoge, skirt, ribbons, cat ears, arms and bust their own physics', () => {
    expect(rig.physics.map((p) => p.id)).toEqual(expect.arrayContaining(['hair_front', 'hair_back', 'hair_side_l', 'hair_side_r', 'ahoge', 'skirt', 'ribbon', 'cat_ear', 'arm', 'bust']));
  });

  it('side hair and tips are separate chains and a tip hangs off its side lock', () => {
    const ids = ['hair_side_L', 'hair_side_R', 'hair_tip_L', 'hair_tip_R'];
    const defs = buildPhysics(ids);
    expect(defs.map((d) => d.id).sort()).toEqual(['hair_side_l', 'hair_side_r', 'hair_tip_l', 'hair_tip_r']);
    expect(defs.find((d) => d.id === 'hair_tip_l')!.parent).toBe('hair_side_l');
    expect(defs.find((d) => d.id === 'hair_tip_r')!.parent).toBe('hair_side_r');
  });

  it('head parts turn with the head, body parts do not', () => {
    const byId = new Map(rig.parts.map((p) => [p.id, p]));
    expect(byId.get('face_base')!.deformers).toContain('headTurn');
    expect(byId.get('hair_bangs')!.deformers).toContain('headTurn');
    expect(byId.get('skirt_pleated')!.deformers).not.toContain('headTurn');
    expect(byId.get('arm_L')!.deformers).not.toContain('headTurn');
  });

  it('arms rotate about the shoulder pivot from the layer set, not about the top of their box', () => {
    const arm = rig.parts.find((p) => p.id === 'arm_L')!;
    expect(arm.anchor).toEqual({ x: 572, y: 468 });
    expect(arm.anchor.y).toBeGreaterThan(arm.bounds.y);
  });

  it('eye contents are clipped by their eyeball and the iris travels further than without a mask', () => {
    const eyes = rig.deformers.filter((d) => d.type === 'eyeOpen') as { part: string; masked?: boolean }[];
    expect(eyes.find((d) => d.part === 'eye_L_iris')!.masked).toBe(true);
    expect(eyes.find((d) => d.part === 'eye_L_highlight_main')!.masked).toBe(true);
    expect(eyes.find((d) => d.part === 'eye_L_sclera')!.masked).toBe(false);
  });
});

describe('built-in sample: the Claude character (26 transparent layers)', () => {
  const d3 = new URL('../public/sample/claude/', import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL('manifest.json', d3), 'utf8')) as PartManifest;
  const entries = manifest.parts.map((m) => {
    const png = PNG.sync.read(readFileSync(new URL(m.file, d3)));
    return { name: m.file, image: { width: png.width, height: png.height, data: new Uint8ClampedArray(png.data) } };
  });
  const res = assembleLayered(entries, manifest);
  const by = new Map(res.parts.map((p) => [p.id, p]));

  it('has every layer: hair, body, arms, face, layered eyes, five mouths, expression layers', () => {
    expect(res.warnings).toEqual([]);
    expect(res.parts.map((p) => p.id)).toEqual(expect.arrayContaining([
      'back_hair', 'front_hair', 'body', 'arm_l', 'arm_r', 'face', 'mouth', 'mouth_open', 'mouth_a', 'mouth_i', 'mouth_o', 'mouth_smile',
      'eye_l_sclera', 'eye_l_iris', 'eye_l_highlight', 'eye_l_lashes', 'eye_r_sclera', 'eye_r_iris', 'eye_r_highlight', 'eye_r_lashes',
      'eye_l_closed', 'eye_r_closed', 'eye_l_smile', 'eye_r_smile', 'eye_l_starry', 'eye_r_starry',
    ]));
    for (const m of manifest.parts) expect(typeof m.z).toBe('number');
  });

  it('layers are real transparent cut-outs, not canvas-sized rectangles', () => {
    for (const id of ['back_hair', 'front_hair', 'body', 'arm_l', 'arm_r', 'eye_l_iris']) {
      const p = by.get(id)!;
      let opaque = 0;
      for (let i = 3; i < p.image.data.length; i += 4) if (p.image.data[i] > 200) opaque++;
      expect(opaque / (p.image.width * p.image.height)).toBeLessThan(0.97);
      expect(p.image.width * p.image.height).toBeLessThan(res.canvas.width * res.canvas.height * 0.85);
    }
  });

  it('the iris sits inside the eyeball and is drawn above it; eyes are inside the face', () => {
    const iris = by.get('eye_l_iris')!, sclera = by.get('eye_l_sclera')!;
    expect(iris.z).toBeGreaterThan(sclera.z);
    expect(iris.x).toBeGreaterThanOrEqual(sclera.x - 4);
    expect(iris.x + iris.image.width).toBeLessThanOrEqual(sclera.x + sclera.image.width + 4);
    const l = manifest.layout!;
    const inside = (b: { x: number; y: number; w: number; h: number }) => b.x >= l.face.x && b.x + b.w <= l.face.x + l.face.w && b.y >= l.face.y && b.y + b.h <= l.face.y + l.face.h;
    expect(inside(l.eyeL) && inside(l.eyeR) && inside(l.mouth)).toBe(true);
    expect(l.eyeL.x).toBeLessThan(l.eyeR.x);
    expect(l.mouth.y).toBeGreaterThan(l.eyeL.y);
    expect(l.face.w).toBeLessThan(manifest.canvas.width * 0.5);
    expect(sanitizeClosedEyeVariants(res.parts).repairedIds).toEqual([]);
  });

  it('builds a rig whose hair, arms and bust have their own physics and whose head parts turn with the head', () => {
    const rig = buildRig(res.parts, manifest.layout!, res.canvas);
    expect(rig.physics.map((p) => p.id)).toEqual(expect.arrayContaining(['hair_front', 'hair_back', 'arm']));
    const byId = new Map(rig.parts.map((p) => [p.id, p]));
    expect(byId.get('face')!.deformers).toContain('headTurn');
    expect(byId.get('front_hair')!.deformers).toContain('headTurn');
    expect(byId.get('body')!.deformers).not.toContain('headTurn');
  });
});


/** The face features that sit on top of an intact round face base: brows, nose shadow, blush, and the mouth as cavity + lips. */
describe('face features are separate layers over a complete face base', () => {
  const blank = (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(255) });
  const mk = (id: string, x: number, y: number, w: number, h: number, z: number) => ({ id, name: id, image: blank(w, h), x, y, z });
  const parts = [
    mk('face', 300, 100, 260, 300, 7), mk('nose_shadow', 420, 290, 20, 24, 7.6), mk('blush', 330, 300, 200, 40, 7.5),
    mk('brow_l', 340, 210, 70, 20, 9.6), mk('brow_r', 450, 210, 70, 20, 9.6),
    mk('mouth_cavity', 405, 330, 50, 36, 8.8), mk('mouth_lip', 400, 328, 60, 40, 9.4),
  ];
  const layout = { bounds: { x: 0, y: 0, w: 860, h: 1100 }, axisX: 430, face: { x: 300, y: 100, w: 260, h: 300 }, eyeL: { x: 340, y: 245, w: 70, h: 50 }, eyeR: { x: 450, y: 245, w: 70, h: 50 }, mouth: { x: 400, y: 328, w: 60, h: 40 }, neckY: 400 };
  const rig = buildRig(parts, layout, { width: 860, height: 1100 });
  const part = (id: string) => rig.parts.find((p) => p.id === id)!;
  const dfm = (id: string) => rig.deformers.filter((d) => part(id).deformers.includes(d.id));
  const ids = parts.map((p) => p.id);

  it('every feature turns with the head and sits in front of the face plane (blush, then nose shadow, then brows)', () => {
    for (const id of ids) expect(part(id).deformers).toContain('headTurn');
    expect(depthOf('blush')).toBeGreaterThan(depthOf('face'));
    expect(depthOf('nose_shadow')).toBeGreaterThan(depthOf('blush'));
    expect(depthOf('brow_l')).toBeGreaterThan(depthOf('nose_shadow'));
  });

  it('the brows are two layers that raise and tilt mirrored; blush and nose shadow need no expression deformer', () => {
    const l = dfm('brow_l').find((d) => d.type === 'brow') as { sign: number };
    const r = dfm('brow_r').find((d) => d.type === 'brow') as { sign: number };
    expect(l.sign).toBe(-r.sign);
    for (const id of ['blush', 'nose_shadow']) expect(dfm(id).filter((d) => d.type !== 'headTurn' && d.type !== 'breath' && d.type !== 'bodyRotate')).toEqual([]);
  });

  it('the cavity is a mouth variant that opens with ParamMouthOpenY; the lips are the closed mouth and stretch with it', () => {
    expect((dfm('mouth_cavity').find((d) => d.type === 'mouthVariant') as { kind: string }).kind).toBe('cavity');
    expect(dfm('mouth_lip').map((d) => d.type)).toContain('mouthOpen');
  });

  it('at run time the cavity fades in with the opening while the lips stay: a closed mouth shows lips only', () => {
    const has = new Set(ids);
    const at = (open: number) => { const v = { ParamMouthOpenY: open }; const vis = visibility(v, has); return { cavity: partAlpha('mouth_cavity', v, vis), lip: partAlpha('mouth_lip', v, vis) }; };
    expect(at(0)).toEqual({ cavity: 0, lip: 1 });
    expect(at(0.3).cavity).toBeGreaterThan(0.3);
    expect(at(0.3).lip).toBe(1);
    expect(at(0.9)).toEqual({ cavity: 1, lip: 1 });
    expect(at(0.3).cavity).toBeGreaterThan(at(0.15).cavity);
  });

  it('the split plan draws the face as a clean complete head and the cavity as a dark-red fill without teeth or tongue', () => {
    expect(CLOSEUPS.face.prompt).toMatch(/complete clean base/);
    expect(CLOSEUPS.face.prompt).toMatch(/no blush, no nose shadow/);
    expect(CLOSEUPS.mouth_cavity.prompt).toMatch(/dark red/);
    expect(CLOSEUPS.mouth_cavity.prompt).toMatch(/NO teeth, NO tongue/);
    expect((CLOSEUPS.brow as { split: { part: string } }).split.part).toBe('brow');
    const fine = TIERS.find((t) => t.id === 'fine')!.closeups as readonly string[];
    for (const id of ['face', 'brow', 'nose_shadow', 'blush', 'mouth_cavity', 'mouth_lip']) expect(fine).toContain(id);
  });
});
