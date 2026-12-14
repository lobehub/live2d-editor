import { describe, expect, it } from 'vitest';

import { CLOSEUPS, closeupGeom, closeupToModel, expandRect, LAYERS, nearestRatio, paddedSize, TIERS, tierCredits, tierImages, unionRect, opaqueShare } from '../src/lib/splitPlan.ts';

describe('split plan', () => {
  it('picks the supported ratio closest to the picture', () => {
    expect(nearestRatio(1752, 2336)).toBe('3:4');
    expect(nearestRatio(1000, 1500)).toBe('2:3');
    expect(nearestRatio(2000, 2000)).toBe('1:1');
    expect(nearestRatio(1920, 1080)).toBe('16:9');
  });
  it('pads to the ratio without cropping or upscaling, within the size cap', () => {
    const a = paddedSize(1000, 1500, '3:4');
    expect(a.canvasW / a.canvasH).toBeCloseTo(0.75, 2);
    expect(a.canvasW).toBeGreaterThanOrEqual(Math.round(1000 * a.scale));
    expect(Math.max(a.canvasW, a.canvasH)).toBeLessThanOrEqual(2048);
    const small = paddedSize(519, 640, '3:4');
    expect(Math.max(small.canvasW, small.canvasH)).toBe(1536);
    expect(small.canvasW / small.canvasH).toBeCloseTo(0.75, 2);
    expect(small.scale).toBeGreaterThan(2);
    expect(paddedSize(1500, 2000, '3:4').scale).toBe(1);
    const wide = paddedSize(1600, 800, '1:1');
    expect(wide.canvasW).toBe(wide.canvasH);
  });
  it('the basic tier is available and draws five layers, each with a prompt', () => {
    const basic = TIERS.find((t) => t.id === 'basic')!;
    expect(basic.available).toBe(true);
    expect(tierImages(basic)).toBe(5);
    for (const id of basic.layers) expect(LAYERS[id].length).toBeGreaterThan(20);
  });
  it('prices a split from the live per-image price, counting the reference picture', () => {
    const pricing = { units: [{ name: 'imageGeneration', rate: 0.04, strategy: 'fixed', unit: 'image' }, { name: 'imageInput', rate: 0.004, strategy: 'fixed', unit: 'image' }] };
    expect(tierCredits(TIERS[0], pricing)).toBe(5 * 44_000);
    expect(tierCredits(TIERS[0], null)).toBeUndefined();
  });
  it('the standard tier adds the four face close-ups and prices them', () => {
    const standard = TIERS.find((t) => t.id === 'standard')!;
    expect(standard.available).toBe(true);
    expect(tierImages(standard)).toBe(9);
    expect(CLOSEUPS.eye_l.crop).toBe('eyes');
    for (const id of standard.closeups) expect(CLOSEUPS[id].prompt.length).toBeGreaterThan(20);
    const pricing = { units: [{ name: 'imageGeneration', rate: 0.04, strategy: 'fixed', unit: 'image' }, { name: 'imageInput', rate: 0.004, strategy: 'fixed', unit: 'image' }] };
    expect(tierCredits(standard, pricing)).toBe(9 * 44_000);
  });
  it('lays a close-up out centred and enlarged on a canvas of the ratio', () => {
    const g = closeupGeom({ h: 200, w: 300, x: 100, y: 50 }, '16:9', 1600);
    expect(g.canvasW).toBe(1600);
    expect(g.canvasH).toBe(900);
    expect(g.u).toBeCloseTo(4.5, 5);
    expect(g.oy).toBeCloseTo(0, 5);
    expect(g.ox).toBeCloseTo((1600 - 300 * 4.5) / 2, 5);
  });
  it('maps a box drawn on the close-up canvas back onto the model canvas, even when the model returns another size', () => {
    const rect = { h: 400, w: 300, x: 120, y: 80 };
    const g = closeupGeom(rect, '3:4', 1536);
    const k = 1.7;
    // a box at the crop's top-left quarter, as it sits on the sent canvas, returned at 1.5x the sent size
    const q = 1.5;
    const onCanvas = { h: (rect.h / 4) * g.u, w: (rect.w / 4) * g.u, x: g.ox, y: g.oy };
    const back = closeupToModel(g, k, { h: onCanvas.h * q, w: onCanvas.w * q, x: onCanvas.x * q, y: onCanvas.y * q }, q);
    expect(back.x).toBeCloseTo(k * rect.x, 5);
    expect(back.y).toBeCloseTo(k * rect.y, 5);
    expect(back.w).toBeCloseTo((k * rect.w) / 4, 5);
    expect(back.h).toBeCloseTo((k * rect.h) / 4, 5);
  });
  it('grows and joins rectangles inside the picture', () => {
    expect(expandRect({ h: 10, w: 10, x: 2, y: 2 }, 1, 1, 100, 100)).toEqual({ h: 22, w: 22, x: 0, y: 0 });
    expect(unionRect({ h: 5, w: 5, x: 10, y: 10 }, { h: 5, w: 5, x: 30, y: 12 })).toEqual({ h: 7, w: 25, x: 10, y: 10 });
  });
  it('the fine tier draws every layer the sample model has for the eyes and mouth, each as one generation', () => {
    const fine = TIERS.find((t) => t.id === 'fine')!;
    expect(fine.available).toBe(true);
    expect(tierImages(fine)).toBe(19);
    expect(new Set(fine.closeups).size).toBe(fine.closeups.length);
    const roles = fine.closeups.flatMap((id) => { const sp = (CLOSEUPS[id] as { split?: { role: string } }).split; return sp ? [sp.role] : []; });
    expect(roles.sort()).toEqual(['closed', 'highlight', 'iris', 'lashes', 'sclera', 'smile', 'starry']);
    expect(fine.closeups.filter((id) => id.startsWith('mouth')).sort()).toEqual(['mouth', 'mouth_a', 'mouth_i', 'mouth_o', 'mouth_open', 'mouth_smile']);
    // whole-eye layers belong to the standard tier: next to the split ones they would draw each eye twice
    expect(fine.closeups).not.toContain('eye_l');
  });
  it('measures how much of a box a layer paints over', () => {
    const w = 10;
    const data = new Uint8ClampedArray(w * w * 4);
    for (let y = 0; y < 5; y++) for (let x = 0; x < w; x++) data[(y * w + x) * 4 + 3] = 255;
    expect(opaqueShare(data, w, w, { h: 10, w: 10, x: 0, y: 0 })).toBeCloseTo(0.5, 5);
    expect(opaqueShare(data, w, w, { h: 4, w: 10, x: 0, y: 0 })).toBe(1);
    expect(opaqueShare(data, w, w, { h: 4, w: 10, x: 0, y: 6 })).toBe(0);
    expect(opaqueShare(data, w, w, { h: 4, w: 4, x: 50, y: 50 })).toBe(0);
  });
  it('asks the front hair to include a hat', () => {
    expect(LAYERS.front_hair).toMatch(/hat/);
    expect(LAYERS.body).toMatch(/no hat/);
  });
});

import { LAYER_PREFIX, layerIdOfPrompt, tierForLayers } from '../src/lib/splitPlan.ts';

describe('finding a split again', () => {
  it('recognises the standard layer prompts and nothing else', () => {
    expect(layerIdOfPrompt(LAYER_PREFIX + LAYERS.front_hair)).toBe('front_hair');
    expect(layerIdOfPrompt(LAYER_PREFIX + CLOSEUPS.eye_iris.prompt)).toBe('eye_iris');
    expect(layerIdOfPrompt(LAYER_PREFIX + 'my edited prompt')).toBeNull();
    expect(layerIdOfPrompt('A single anime character, full body')).toBeNull();
  });
  it('picks the smallest tier that holds the drawn layers', () => {
    expect(tierForLayers(['back_hair', 'body'])).toBe('basic');
    expect(tierForLayers(['back_hair', 'face', 'eye_l'])).toBe('standard');
    expect(tierForLayers(['back_hair', 'face', 'eyes_closed'])).toBe('fine');
  });
});

import { scaleLayout } from '../src/lib/splitPlan.ts';

describe('layout of a split in progress', () => {
  it('is the detected one scaled to the canvas, whatever layers are drawn', () => {
    const r = (x: number) => ({ h: x, w: x, x, y: x });
    const l = scaleLayout({ axisX: 10, bounds: r(1), eyeL: r(2), eyeR: r(3), face: r(4), mouth: r(5), neckY: 6 }, 2);
    expect(l).toEqual({ axisX: 20, bounds: r(2), eyeL: r(4), eyeR: r(6), face: r(8), mouth: r(10), neckY: 12 });
  });
});

describe('layerResolution', () => {
  it('draws full-canvas layers at 2K and close-ups at 1K', async () => {
    const { layerResolution } = await import('../src/lib/splitPlan.ts');
    expect(layerResolution('back_hair')).toBe('2K');
    expect(layerResolution('body')).toBe('2K');
    expect(layerResolution('face')).toBe('1K');
    expect(layerResolution('mouth_a')).toBe('1K');
    expect(layerResolution('eye_iris')).toBe('1K');
  });
});

import { HAIR_BLOCKS, HAIR_LAYER_IDS } from '../src/lib/splitPlan.ts';

describe('the hair tier', () => {
  it('draws the hair as six blocks: back, bangs, left/right side locks, left/right tips', () => {
    expect(HAIR_LAYER_IDS).toEqual(['back_hair', 'front_hair', 'hair_side_l', 'hair_side_r', 'hair_tip_l', 'hair_tip_r']);
    const tier = TIERS.find((t) => t.id === 'hair')!;
    expect(tier.available).toBe(true);
    for (const id of HAIR_LAYER_IDS) expect(tier.layers).toContain(id);
  });
  it('asks every block to complete the outline that other parts cover, and gives each its own spring chain', () => {
    for (const b of HAIR_BLOCKS) {
      expect(b.completion.length).toBeGreaterThan(15);
      expect(b.prompt.length).toBeGreaterThan(60);
    }
    for (const id of ['hair_side_l', 'hair_side_r', 'hair_tip_l', 'hair_tip_r'] as const) expect(LAYERS[id]).toMatch(/Complete the outline/);
    expect(new Set(HAIR_BLOCKS.map((b) => b.chain)).size).toBe(6);
  });
  it('keeps the other tiers as they were and tells a hair split from the layers it holds', () => {
    expect(tierImages(TIERS.find((t) => t.id === 'basic')!)).toBe(5);
    expect(tierForLayers(['back_hair', 'front_hair', 'hair_side_l', 'hair_tip_r'])).toBe('hair');
    expect(tierForLayers(['back_hair', 'body'])).toBe('basic');
  });
});

import { BODY_BLOCKS, BODY_LAYER_IDS } from '../src/lib/splitPlan.ts';

describe('the body blocks (full tier)', () => {
  it('splits clothes, limbs and accessories into blocks that each complete what other layers cover', () => {
    expect(new Set(BODY_BLOCKS.map((b) => b.group))).toEqual(new Set(['clothes', 'limbs', 'accessories']));
    expect(new Set(BODY_LAYER_IDS).size).toBe(BODY_BLOCKS.length);
    for (const b of BODY_BLOCKS) {
      expect(b.completion.length).toBeGreaterThan(15);
      expect(LAYERS[b.id].length).toBeGreaterThan(60);
    }
  });
  it('is not offered until it has been tried on a picture, and is recognised from its layers', () => {
    const full = TIERS.find((t) => t.id === 'full')!;
    expect(full.available).toBe(false);
    for (const id of BODY_LAYER_IDS) expect(full.layers).toContain(id);
    expect(tierForLayers(['back_hair', 'top', 'leg_l'])).toBe('full');
  });
});
