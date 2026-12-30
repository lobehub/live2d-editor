import { describe, expect, it } from 'vitest';
import { applyCommercialStage2 } from '../src/core/commercialSplit.ts';
import { deformRig } from '../src/core/deform.ts';
import { createImage } from '../src/core/image.ts';
import { defaultValues } from '../src/core/params.ts';
import { resolvePsdLayerPartId, toCubismLayerName } from '../src/core/psd.ts';
import { buildRig } from '../src/core/rig.ts';
import { isRearBodyGarmentLabel, separateBackSkirt, solveOcclusionDag } from '../src/core/splitRefine.ts';
import type { Layout, Part, RawImage } from '../src/core/types.ts';
import { backboneRedrawIdOf } from '../src/lib/splitPlan.ts';

function fillRect(
  img: RawImage,
  x0: number,
  y0: number,
  w: number,
  h: number,
  rgba: [number, number, number, number],
) {
  for (let y = Math.max(0, y0); y < Math.min(img.height, y0 + h); y++) {
    for (let x = Math.max(0, x0); x < Math.min(img.width, x0 + w); x++) {
      img.data.set(rgba, (y * img.width + x) * 4);
    }
  }
}

function flattenParts(parts: Part[], w: number, h: number): RawImage {
  const out = createImage(w, h);
  const od = out.data;
  const sorted = [...parts].sort((a, b) => a.z - b.z);
  for (const p of sorted) {
    const ox = Math.round(p.x);
    const oy = Math.round(p.y);
    const { width: pw, height: ph, data: pd } = p.image;
    for (let y = 0; y < ph; y++) {
      const dy = oy + y;
      if (dy < 0 || dy >= h) continue;
      for (let x = 0; x < pw; x++) {
        const dx = ox + x;
        if (dx < 0 || dx >= w) continue;
        const si = (y * pw + x) * 4;
        const sa = pd[si + 3] / 255;
        if (sa <= 0) continue;
        const di = (dy * w + dx) * 4;
        const da = od[di + 3] / 255;
        const oa = sa + da * (1 - sa);
        if (oa <= 0) continue;
        od[di] = Math.round((pd[si] * sa + od[di] * da * (1 - sa)) / oa);
        od[di + 1] = Math.round((pd[si + 1] * sa + od[di + 1] * da * (1 - sa)) / oa);
        od[di + 2] = Math.round((pd[si + 2] * sa + od[di + 2] * da * (1 - sa)) / oa);
        od[di + 3] = Math.round(oa * 255);
      }
    }
  }
  return out;
}

function makeBaseLayout(): { layout: Layout; canvas: { width: number; height: number } } {
  return {
    canvas: { width: 400, height: 600 },
    layout: {
      bounds: { x: 60, y: 40, w: 280, h: 520 },
      axisX: 200,
      face: { x: 150, y: 60, w: 100, h: 100 },
      eyeL: { x: 165, y: 95, w: 24, h: 18 },
      eyeR: { x: 211, y: 95, w: 24, h: 18 },
      mouth: { x: 190, y: 132, w: 20, h: 8 },
      neckY: 165,
    },
  };
}

function makeGothicLolitaParts(): { parts: Part[]; layout: Layout; canvas: { width: number; height: number } } {
  const { layout, canvas } = makeBaseLayout();

  const backHairImg = createImage(120, 200);
  fillRect(backHairImg, 0, 0, 120, 200, [30, 25, 45, 255]);

  const bodyImg = createImage(140, 140);
  fillRect(bodyImg, 0, 0, 140, 140, [40, 44, 68, 255]);

  // Left thigh (white stocking) x=130..186, y=280..540
  const legLImg = createImage(56, 260);
  fillRect(legLImg, 0, 0, 56, 260, [235, 232, 240, 255]);

  // Right thigh (bare peach skin) x=214..270, y=280..540
  const legRImg = createImage(56, 260);
  fillRect(legRImg, 0, 0, 56, 260, [246, 214, 194, 255]);

  // Combined skirt layer (z=4):
  // - Front dark navy skirt + white lace hem covering y=260..340 across upper thighs
  // - White back-skirt/petticoat hanging BETWEEN the legs (x=186..214, y=340..510), cut out around both thighs
  // - Dark navy rear skirt flares OUTSIDE the legs (x=70..130 and x=270..330, y=340..510)
  const skirtImg = createImage(260, 250);
  fillRect(skirtImg, 20, 0, 220, 80, [32, 36, 58, 255]);
  fillRect(skirtImg, 20, 70, 220, 10, [245, 245, 252, 255]);
  fillRect(skirtImg, 116, 80, 28, 170, [242, 242, 248, 255]);
  fillRect(skirtImg, 0, 80, 60, 170, [28, 32, 52, 255]);
  fillRect(skirtImg, 200, 80, 60, 170, [28, 32, 52, 255]);

  const parts: Part[] = [
    { id: 'back_hair', name: 'Back Hair', group: 'hair', head: true, image: backHairImg, x: 140, y: 50, z: 1 },
    { id: 'leg_l', name: 'Left Leg', group: 'body', head: false, image: legLImg, x: 130, y: 280, z: 2.8 },
    { id: 'leg_r', name: 'Right Leg', group: 'body', head: false, image: legRImg, x: 214, y: 280, z: 2.8 },
    { id: 'body', name: 'Body', group: 'body', head: false, image: bodyImg, x: 130, y: 165, z: 3 },
    { id: 'skirt', name: 'Skirt', group: 'body', head: false, image: skirtImg, x: 70, y: 260, z: 4 },
  ];
  return { parts, layout, canvas };
}

describe('back skirt z-order separation and occlusion safety', () => {
  it('never swings back-skirt fabric in front of the exposed right thigh under skirt sway', () => {
    const { parts, layout, canvas } = makeGothicLolitaParts();
    const restBefore = flattenParts(parts, canvas.width, canvas.height);

    const stage2 = applyCommercialStage2(parts, layout, restBefore, {
      arms: false,
      eyes: false,
      fineHair: false,
      fx: false,
      legs: {},
      mouth: false,
      skirt: {},
    });

    const rig = buildRig(stage2.parts, layout, canvas);
    const v = defaultValues();
    // Simulate strong rightward skirt sway
    const phys: Record<string, number> = {
      skirt: -18,
      skirt_back: -18,
      skirt_c: -18,
      skirt_l: -18,
      skirt_r: -18,
      skirt_waist: -3,
    };
    const deformed = deformRig(rig, v, phys).positions;

    const minLegRZ = Math.min(...rig.parts.filter((p) => /^leg_r/i.test(p.id)).map((p) => p.z));
    const frontSkirts = rig.parts.filter((p) => /^skirt/i.test(p.id) && p.z > minLegRZ);

    let intrudingVertices = 0;
    for (const p of frontSkirts) {
      const pos = deformed.get(p.id)!;
      for (let i = 0; i < pos.length; i += 2) {
        const vx = pos[i];
        const vy = pos[i + 1];
        if (vx >= 216 && vx <= 268 && vy >= 380 && vy <= 510) {
          intrudingVertices++;
        }
      }
    }
    expect(intrudingVertices).toBe(0);

    const backSkirt = rig.parts.find((p) => p.id === 'skirt_back');
    expect(backSkirt).toBeDefined();
    expect(backSkirt!.z).toBeLessThan(minLegRZ);
    expect(backSkirt!.z).toBeGreaterThan(1); // above back_hair

    // Physics chain should register `skirt_back` parented to `skirt_waist`
    const backChain = rig.physics.find((c) => c.id === 'skirt_back');
    expect(backChain).toBeDefined();
    expect(backChain!.parent).toBe('skirt_waist');

    // Rest-pose composite remains lossless
    const restAfter = flattenParts(stage2.parts, canvas.width, canvas.height);
    let diffPx = 0;
    for (let i = 0; i < restBefore.data.length; i += 4) {
      const d = Math.max(
        Math.abs(restBefore.data[i] - restAfter.data[i]),
        Math.abs(restBefore.data[i + 1] - restAfter.data[i + 1]),
        Math.abs(restBefore.data[i + 2] - restAfter.data[i + 2]),
        Math.abs(restBefore.data[i + 3] - restAfter.data[i + 3]),
      );
      if (d > 6) diffPx++;
    }
    expect(diffPx).toBeLessThan(40);
  });

  it('heals already-subdivided saved models (skirt_l/skirt_c/skirt_r + leg_thigh/calf) without source', () => {
    const { parts, layout, canvas } = makeGothicLolitaParts();
    // Simulate a legacy saved model that already has skirt_waist/l/c/r and articulated legs but NO skirt_back
    const sk = parts.find((p) => p.id === 'skirt')!;
    const sliceX = (src: RawImage, x0: number, x1: number): RawImage => {
      const out = createImage(x1 - x0, src.height);
      for (let y = 0; y < src.height; y++) {
        for (let x = x0; x < x1; x++) {
          const si = (y * src.width + x) * 4;
          const di = (y * out.width + (x - x0)) * 4;
          out.data.set(src.data.subarray(si, si + 4), di);
        }
      }
      return out;
    };
    const legacyParts: Part[] = [
      ...parts.filter((p) => p.id !== 'skirt'),
      { ...sk, id: 'skirt_l', name: 'Left Skirt Panel', image: sliceX(sk.image, 0, 90), x: sk.x, y: sk.y, z: 3.97 },
      { ...sk, id: 'skirt_c', name: 'Center Skirt Panel', image: sliceX(sk.image, 90, 170), x: sk.x + 90, y: sk.y, z: 4.0 },
      { ...sk, id: 'skirt_r', name: 'Right Skirt Panel', image: sliceX(sk.image, 170, 260), x: sk.x + 170, y: sk.y, z: 3.98 },
    ];
    const restBefore = flattenParts(legacyParts, canvas.width, canvas.height);

    const res = separateBackSkirt(legacyParts, layout);
    expect(res.addedBackSkirt).toBe(true);
    expect(res.touchedIds).toContain('skirt_back');
    expect(res.touchedIds).toContain('skirt_c');

    const back = res.parts.find((p) => p.id === 'skirt_back')!;
    expect(back).toBeDefined();
    expect(back.z).toBeLessThan(2.8);

    // Center panel should no longer extend deep down between the thighs (y > 350)
    const center = res.parts.find((p) => p.id === 'skirt_c')!;
    expect(center.y + center.image.height).toBeLessThanOrEqual(355);

    // Rest-pose composite stays intact
    const restAfter = flattenParts(res.parts, canvas.width, canvas.height);
    let diffPx = 0;
    for (let i = 0; i < restBefore.data.length; i += 4) {
      if (Math.abs(restBefore.data[i] - restAfter.data[i]) > 6 || Math.abs(restBefore.data[i + 3] - restAfter.data[i + 3]) > 6) {
        diffPx++;
      }
    }
    expect(diffPx).toBeLessThan(40);

    // Idempotent on second call
    const second = separateBackSkirt(res.parts, layout);
    expect(second.addedBackSkirt).toBe(false);
    expect(second.touchedIds).toEqual([]);
  });

  it('uses source pixels to separate continuous back-skirt fill painted across visible legs', () => {
    const { layout, canvas } = makeBaseLayout();
    const legLImg = createImage(56, 240);
    fillRect(legLImg, 0, 0, 56, 240, [246, 214, 194, 255]);
    const legRImg = createImage(56, 240);
    fillRect(legRImg, 0, 0, 56, 240, [246, 214, 194, 255]);

    // Skirt painted solidly across the whole lower region (including purple back lining behind both thighs!)
    const skirtImg = createImage(240, 220);
    fillRect(skirtImg, 0, 0, 240, 70, [32, 36, 58, 255]); // front navy skirt y=270..340
    fillRect(skirtImg, 0, 70, 240, 150, [130, 118, 178, 255]); // continuous purple back-skirt lining y=340..490

    // Original source illustration: front skirt y=270..340 in front, legs y=340..520 in front of purple back lining!
    const source = createImage(canvas.width, canvas.height);
    fillRect(source, 80, 340, 240, 150, [130, 118, 178, 255]); // purple back lining behind legs
    fillRect(source, 130, 280, 56, 240, [246, 214, 194, 255]); // left thigh in front
    fillRect(source, 214, 280, 56, 240, [246, 214, 194, 255]); // right thigh in front
    fillRect(source, 80, 270, 240, 70, [32, 36, 58, 255]); // front navy skirt in front

    const parts: Part[] = [
      { id: 'leg_l', name: 'Left Leg', group: 'body', head: false, image: legLImg, x: 130, y: 280, z: 2.8 },
      { id: 'leg_r', name: 'Right Leg', group: 'body', head: false, image: legRImg, x: 214, y: 280, z: 2.8 },
      { id: 'skirt', name: 'Skirt', group: 'body', head: false, image: skirtImg, x: 80, y: 270, z: 4 },
    ];

    const res = separateBackSkirt(parts, layout, { source });
    expect(res.addedBackSkirt).toBe(true);
    const back = res.parts.find((p) => p.id === 'skirt_back')!;
    expect(back.z).toBeLessThan(2.8);

    // Flattened rest pose must now reveal peach right thigh at (240, 420) instead of purple back lining!
    const flat = flattenParts(res.parts, canvas.width, canvas.height);
    const o = (420 * canvas.width + 240) * 4;
    expect(flat.data[o]).toBeGreaterThan(230); // peach R
    expect(flat.data[o + 2]).toBeLessThan(210); // peach B (not purple 178/130)
  });

  it('does not touch plain short front-only skirts with no back-skirt drop', () => {
    const { layout } = makeBaseLayout();
    const legLImg = createImage(56, 260);
    fillRect(legLImg, 0, 0, 56, 260, [246, 214, 194, 255]);
    const legRImg = createImage(56, 260);
    fillRect(legRImg, 0, 0, 56, 260, [246, 214, 194, 255]);
    // Plain short skirt ending cleanly at y=340 across the whole width
    const skirtImg = createImage(200, 80);
    fillRect(skirtImg, 0, 0, 200, 80, [180, 120, 90, 255]);

    const parts: Part[] = [
      { id: 'leg_l', name: 'Left Leg', group: 'body', head: false, image: legLImg, x: 130, y: 280, z: 2.8 },
      { id: 'leg_r', name: 'Right Leg', group: 'body', head: false, image: legRImg, x: 214, y: 280, z: 2.8 },
      { id: 'skirt', name: 'Skirt', group: 'body', head: false, image: skirtImg, x: 100, y: 260, z: 4 },
    ];

    const res = separateBackSkirt(parts, layout);
    expect(res.addedBackSkirt).toBe(false);
    expect(res.touchedIds).toEqual([]);
    expect(res.parts.find((p) => p.id === 'skirt_back')).toBeUndefined();
  });

  it('demotes rear-garment custom accessories behind legs while preserving front ornaments', () => {
    const { parts, layout } = makeGothicLolitaParts();
    // Add an explicitly named rear petticoat accessory and a generically named inter-leg ruffle at wrong z=5.1
    const rearAccImg = createImage(40, 140);
    fillRect(rearAccImg, 0, 0, 40, 140, [240, 240, 250, 255]);
    const genericRearImg = createImage(24, 120);
    fillRect(genericRearImg, 0, 0, 24, 120, [240, 240, 250, 255]);
    // Add a front waist bow at waist height (y=260..310)
    const frontBowImg = createImage(60, 50);
    fillRect(frontBowImg, 0, 0, 60, 50, [220, 40, 70, 255]);

    const withAcc: Part[] = [
      ...parts,
      { id: 'acc_soft_body_petticoat', name: 'White Petticoat', nameZh: '白色衬裙', group: 'accessory', head: false, image: rearAccImg, x: 180, y: 350, z: 5.1 },
      { id: 'acc_soft_body_whiteruffle', name: 'White Ruffle', nameZh: '白色花边', group: 'accessory', head: false, image: genericRearImg, x: 188, y: 360, z: 5.1 },
      { id: 'acc_soft_body_frontbow', name: 'Front Bow', nameZh: '蝴蝶结', group: 'accessory', head: false, image: frontBowImg, x: 170, y: 260, z: 5.1 },
    ];

    expect(isRearBodyGarmentLabel('acc_soft_body_petticoat')).toBe(true);
    expect(isRearBodyGarmentLabel('后裙')).toBe(true);
    expect(isRearBodyGarmentLabel('acc_soft_body_frontbow')).toBe(false);

    const res = separateBackSkirt(withAcc, layout);
    expect(res.parts.find((p) => p.id === 'acc_soft_body_petticoat')!.z).toBeLessThan(2.8);
    expect(res.parts.find((p) => p.id === 'acc_soft_body_whiteruffle')!.z).toBeLessThan(2.8);
    expect(res.parts.find((p) => p.id === 'acc_soft_body_frontbow')!.z).toBe(5.1);
  });

  it('keeps skirt_back strictly behind legs and front skirt in solveOcclusionDag and maps PSD/Cubism labels', () => {
    const src = createImage(200, 200);
    const back = createImage(80, 80);
    const leg = createImage(40, 80);
    const front = createImage(80, 40);
    fillRect(src, 40, 40, 80, 80, [200, 200, 200, 255]);
    fillRect(back, 0, 0, 80, 80, [200, 200, 200, 255]);
    fillRect(leg, 0, 0, 40, 80, [240, 200, 180, 255]);
    fillRect(front, 0, 0, 80, 40, [40, 40, 70, 255]);

    const layers = [
      { id: 'skirt_back', image: back, x: 40, y: 40, z: 5 }, // deliberately wrong z > leg
      { id: 'leg_r', image: leg, x: 60, y: 40, z: 2.8 },
      { id: 'skirt', image: front, x: 40, y: 40, z: 4 },
    ];
    solveOcclusionDag(layers, src);
    const zOf = (id: string) => layers.find((l) => l.id === id)!.z;
    expect(zOf('skirt_back')).toBeLessThan(zOf('leg_r'));
    expect(zOf('skirt_back')).toBeLessThan(zOf('skirt'));

    expect(resolvePsdLayerPartId('后裙')).toBe('skirt_back');
    expect(resolvePsdLayerPartId('Skirt_Back')).toBe('skirt_back');
    expect(toCubismLayerName('skirt_back')).toBe('Skirt_Back');
    expect(backboneRedrawIdOf('skirt_back')).toBe('skirt');
  });
});
