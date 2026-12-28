import { describe, expect, it } from 'vitest';
import {
  assembleHybridBackbone,
  deriveProceduralLayers,
  extractResidualAccessories,
  healBackboneLayerSeams,
  rescaleBackbonePartsToSource,
  subdivideHairLayers,
} from '../src/core/hybridSplit.ts';
import { createImage } from '../src/core/image.ts';
import { buildPartsPsd, readPsd, writePsd } from '../src/core/psd.ts';
import { buildRig } from '../src/core/rig.ts';
import type { Layout, Part, RawImage } from '../src/core/types.ts';
import { planPasses } from '../src/render/passes.ts';

function fillRect(img: RawImage, x0: number, y0: number, w: number, h: number, rgba: [number, number, number, number]) {
  const rx0 = Math.max(0, Math.round(x0));
  const ry0 = Math.max(0, Math.round(y0));
  const rx1 = Math.min(img.width, Math.round(x0 + w));
  const ry1 = Math.min(img.height, Math.round(y0 + h));
  for (let y = ry0; y < ry1; y++) {
    for (let x = rx0; x < rx1; x++) img.data.set(rgba, (y * img.width + x) * 4);
  }
}

function solid(w: number, h: number, rgba: [number, number, number, number]): RawImage {
  const img = createImage(w, h);
  fillRect(img, 0, 0, w, h, rgba);
  return img;
}

describe('Phase 2 hybrid backbone pipeline', () => {
  it('rescaleBackbonePartsToSource un-pads square-letterboxed 1024x1024 backbone parts accurately onto a 2:3 source canvas', () => {
    // Source canvas: 200x300 (2:3). Square 150x150 backbone has fitScale=0.5, padX=25, padY=0.
    // A part at source (40..120, 60..140) lands at backbone (45..85, 30..70).
    const backboneParts: Part[] = [
      { id: 'face', name: 'Face', image: solid(40, 40, [245, 220, 205, 255]), x: 45, y: 30, z: 7 },
      { id: 'arm_l', name: 'Left Arm', image: solid(15, 40, [210, 210, 230, 255]), x: 30, y: 70, z: 5, pivot: { x: 44, y: 73 } },
    ];
    const backboneLayout: Layout = {
      bounds: { x: 30, y: 10, w: 90, h: 130 },
      axisX: 75,
      face: { x: 45, y: 30, w: 40, h: 40 },
      eyeL: { x: 52, y: 45, w: 10, h: 8 },
      eyeR: { x: 68, y: 45, w: 10, h: 8 },
      mouth: { x: 60, y: 60, w: 10, h: 4 },
      neckY: 70,
    };

    const res = rescaleBackbonePartsToSource(backboneParts, backboneLayout, { width: 150, height: 150 }, { width: 200, height: 300 });
    const face = res.parts.find((p) => p.id === 'face')!;
    const armL = res.parts.find((p) => p.id === 'arm_l')!;

    expect(face.x).toBe(40);
    expect(face.y).toBe(60);
    expect(face.image.width).toBe(80);
    expect(face.image.height).toBe(80);
    expect(armL.x).toBe(10);
    expect(armL.y).toBe(140);
    expect(armL.pivot).toEqual({ x: 38, y: 146 });
    expect(res.layout.axisX).toBeCloseTo(100, 1);
    expect(res.layout.neckY).toBeCloseTo(140, 1);
  });

  it('subdivideHairLayers splits coarse front_hair into bangs + hair_side_l/r and long back_hair into back_hair_low with zero seam dip', () => {
    const layout: Layout = {
      bounds: { x: 20, y: 10, w: 160, h: 260 },
      axisX: 100,
      face: { x: 60, y: 40, w: 80, h: 80 },
      eyeL: { x: 72, y: 72, w: 16, h: 12 },
      eyeR: { x: 112, y: 72, w: 16, h: 12 },
      mouth: { x: 92, y: 104, w: 16, h: 6 },
      neckY: 120,
    };

    // Single coarse front_hair covering crown/bangs (40..160, 20..75) + long left/right side locks dropping to y=170
    const fhImg = createImage(140, 150);
    fillRect(fhImg, 10, 0, 120, 55, [220, 220, 245, 255]); // crown + bangs at canvas (40..160, 20..75)
    fillRect(fhImg, 0, 25, 36, 125, [220, 220, 245, 255]); // left side hair at canvas (30..66, 45..170)
    fillRect(fhImg, 104, 25, 36, 125, [220, 220, 245, 255]); // right side hair at canvas (134..170, 45..170)

    // Long back_hair extending from y=20 down to y=240 (120px below neckY)
    const bhImg = solid(120, 220, [200, 200, 235, 255]);

    const parts: Part[] = [
      { id: 'back_hair', name: 'Back Hair', group: 'hair', head: true, image: bhImg, x: 40, y: 20, z: 1 },
      { id: 'front_hair', name: 'Front Hair', group: 'hair', head: true, image: fhImg, x: 30, y: 20, z: 11 },
    ];

    const sub = subdivideHairLayers(parts, layout);
    expect(sub.addedIds).toEqual(expect.arrayContaining(['hair_side_l', 'hair_side_r', 'back_hair_low']));

    const bhUp = sub.parts.find((p) => p.id === 'back_hair')!;
    const bhLow = sub.parts.find((p) => p.id === 'back_hair_low')!;
    // Check seam row between back_hair and back_hair_low: composite alpha stays ~255 (no translucent stripe!)
    const seamCanvasY = Math.round((bhUp.y + bhUp.image.height + bhLow.y) / 2);
    const aUp = bhUp.image.data[((seamCanvasY - bhUp.y) * bhUp.image.width + 60) * 4 + 3] / 255;
    const aLow = bhLow.image.data[((seamCanvasY - bhLow.y) * bhLow.image.width + 60) * 4 + 3] / 255;
    const compAlpha = aLow + aUp * (1 - aLow);
    expect(compAlpha).toBeGreaterThan(0.98);

    // Rig automatically attaches chained physics to back_hair_low and independent sway to hair_side_l/r
    const rig = buildRig(sub.parts, layout, { width: 200, height: 300 });
    expect(rig.physics.some((p) => p.id === 'hair_side_l')).toBe(true);
    expect(rig.physics.some((p) => p.id === 'hair_side_r')).toBe(true);
    expect(rig.physics.some((p) => p.id === 'hair_back_low' && p.parent === 'hair_back')).toBe(true);
  });

  it('extractResidualAccessories recovers painted-over hair ornaments & missing cape charms while ignoring thin 2px boundary jitter', () => {
    const W = 240;
    const H = 320;
    const source = createImage(W, H);
    fillRect(source, 0, 0, W, H, [255, 255, 255, 255]);
    // White hair (50..190, 20..160) & dark cape (50..190, 160..280)
    fillRect(source, 50, 20, 140, 140, [235, 235, 248, 255]);
    fillRect(source, 50, 160, 140, 120, [35, 40, 80, 255]);
    // Dropped hair ornament: navy bow + gold crescent on top-right hair (145..185, 36..82)
    fillRect(source, 145, 36, 40, 46, [30, 38, 95, 255]);
    fillRect(source, 155, 46, 18, 18, [230, 210, 140, 255]);
    // Missing protruding cape charm outside backbone silhouette at bottom-right (196..220, 260..286)
    fillRect(source, 196, 260, 24, 26, [120, 190, 245, 255]);

    // Backbone has ONLY hair (with 2px jitter at left edge x=52 instead of 50!) + cape — NO bow, NO charm!
    const backboneParts: Part[] = [
      { id: 'body', name: 'Body', image: solid(138, 120, [35, 40, 80, 255]), x: 52, y: 160, z: 3 },
      { id: 'front_hair', name: 'Front Hair', image: solid(138, 140, [235, 235, 248, 255]), x: 52, y: 20, z: 11 },
    ];
    const layout: Layout = {
      bounds: { x: 50, y: 20, w: 170, h: 266 },
      axisX: 120,
      face: { x: 80, y: 60, w: 80, h: 70 },
      eyeL: { x: 92, y: 86, w: 16, h: 12 },
      eyeR: { x: 132, y: 86, w: 16, h: 12 },
      mouth: { x: 112, y: 116, w: 16, h: 6 },
      neckY: 136,
    };

    const accessories = extractResidualAccessories(source, backboneParts, layout, { coreRadius: 3, minCorePixels: 12, minArea: 80 });
    // Exactly 2 true accessories recovered (head ornament + body charm); the 2px left-edge jitter ribbon is completely ignored!
    expect(accessories).toHaveLength(2);
    const headAcc = accessories.find((a) => a.head === true)!;
    const bodyAcc = accessories.find((a) => a.head === false)!;
    expect(headAcc).toBeDefined();
    expect(bodyAcc).toBeDefined();
    expect(headAcc.id).toBe('hair_ornament');
    expect(headAcc.x).toBeGreaterThanOrEqual(142);
    expect(headAcc.x).toBeLessThanOrEqual(148);
    expect(bodyAcc.x).toBeGreaterThanOrEqual(193);
    expect(bodyAcc.y).toBeGreaterThanOrEqual(257);
  });

  it('extractResidualAccessories ignores enclosed pure-white studio background pockets even when foreground mask leaks into them', () => {
    const W = 240;
    const H = 320;
    const source = createImage(W, H);
    fillRect(source, 0, 0, W, H, [255, 255, 255, 255]);
    // Red dress & arm loop enclosing a pure-white background pocket at (48..76, 165..195)
    // plus a second pure-white background gap between hair strands at (182..204, 105..140)
    fillRect(source, 36, 150, 12, 60, [190, 28, 36, 255]); // outer sleeve
    fillRect(source, 76, 140, 84, 120, [190, 28, 36, 255]); // dress torso
    fillRect(source, 48, 150, 28, 15, [190, 28, 36, 255]); // upper sleeve bridge
    fillRect(source, 48, 195, 28, 15, [190, 28, 36, 255]); // lower sleeve bridge
    // Genuine dropped gold star charm on the dress (96..118, 175..197)
    fillRect(source, 96, 175, 22, 22, [238, 196, 72, 255]);

    // Simulate local foreground floodfill missing the enclosed white pockets (marking them as foreground = 1!)
    const leakedFg = new Uint8Array(W * H);
    for (let y = 140; y < 260; y++) {
      for (let x = 36; x < 160; x++) leakedFg[y * W + x] = 1;
    }
    for (let y = 105; y < 140; y++) {
      for (let x = 182; x < 204; x++) leakedFg[y * W + x] = 1;
    }

    // Backbone accurately left the enclosed white pockets transparent (alpha=0) and only painted over the gold star
    const armImg = createImage(40, 60);
    fillRect(armImg, 0, 0, 12, 60, [190, 28, 36, 255]); // outer sleeve
    fillRect(armImg, 12, 0, 28, 15, [190, 28, 36, 255]); // upper sleeve bridge
    fillRect(armImg, 12, 45, 28, 15, [190, 28, 36, 255]); // lower sleeve bridge
    const backboneParts: Part[] = [
      { id: 'arm_l', name: 'Left Arm', image: armImg, x: 36, y: 150, z: 4 },
      { id: 'body', name: 'Body', image: solid(84, 120, [190, 28, 36, 255]), x: 76, y: 140, z: 3 },
    ];
    const layout: Layout = {
      bounds: { x: 36, y: 20, w: 168, h: 240 },
      axisX: 118,
      face: { x: 88, y: 40, w: 60, h: 64 },
      eyeL: { x: 96, y: 64, w: 14, h: 10 },
      eyeR: { x: 124, y: 64, w: 14, h: 10 },
      mouth: { x: 112, y: 90, w: 12, h: 6 },
      neckY: 110,
    };

    const accessories = extractResidualAccessories(source, backboneParts, layout, {
      coreRadius: 2,
      foreground: { data: leakedFg, height: H, width: W },
      minArea: 60,
      minCorePixels: 10,
    });
    // Only the genuine gold star charm is recovered; neither pure-white background pocket becomes a fake floating accessory!
    expect(accessories).toHaveLength(1);
    expect(accessories[0].x).toBeGreaterThanOrEqual(92);
    expect(accessories[0].x).toBeLessThanOrEqual(100);
  });

  it('extractResidualAccessories never carves floating skin/nose/cheek shards out of covered facial layers while still recovering hair ornaments', () => {
    const W = 240;
    const H = 320;
    const source = createImage(W, H);
    fillRect(source, 0, 0, W, H, [255, 255, 255, 255]);
    // Hair & face
    fillRect(source, 50, 20, 140, 140, [170, 52, 42, 255]); // red hair
    fillRect(source, 72, 64, 96, 92, [242, 224, 220, 255]); // face skin
    // Shading / nose / cheek blush difference on source inside the covered face (diff >= 46 from flat face layer)
    fillRect(source, 108, 106, 22, 16, [182, 128, 126, 255]); // sculpted nose shadow
    fillRect(source, 78, 112, 22, 18, [224, 154, 158, 255]); // strong cheek shadow/blush
    // Genuine dropped gold bell ornament sitting on the hair outside the face
    fillRect(source, 54, 34, 24, 24, [238, 198, 62, 255]);

    const backboneParts: Part[] = [
      { id: 'back_hair', name: 'Back Hair', image: solid(140, 140, [170, 52, 42, 255]), x: 50, y: 20, z: 1 },
      { id: 'face', name: 'Face', image: solid(96, 92, [242, 224, 220, 255]), x: 72, y: 64, z: 7 },
      { id: 'front_hair', name: 'Front Hair', image: solid(140, 44, [170, 52, 42, 255]), x: 50, y: 20, z: 11 },
    ];
    const layout: Layout = {
      bounds: { x: 50, y: 20, w: 140, h: 160 },
      axisX: 120,
      face: { x: 72, y: 64, w: 96, h: 92 },
      eyeL: { x: 86, y: 88, w: 20, h: 14 },
      eyeR: { x: 134, y: 88, w: 20, h: 14 },
      mouth: { x: 110, y: 132, w: 20, h: 10 },
      neckY: 156,
    };

    const accessories = extractResidualAccessories(source, backboneParts, layout, { coreRadius: 2, minCorePixels: 8, minArea: 60 });
    // ONLY the gold bell on the hair is extracted; ZERO floating patches carved out of the covered face/nose/cheek!
    expect(accessories).toHaveLength(1);
    expect(accessories[0].x).toBeLessThan(80);
    expect(accessories[0].y).toBeLessThan(62);
  });

  it('extractResidualAccessories rejects protruding hands overlapping arm_r and bare pink thigh slivers below the waist while preserving golden chest charms', () => {
    const W = 240;
    const H = 360;
    const source = createImage(W, H);
    fillRect(source, 0, 0, W, H, [255, 255, 255, 255]);
    fillRect(source, 80, 20, 80, 80, [238, 220, 224, 255]); // face
    fillRect(source, 66, 100, 108, 150, [175, 28, 38, 255]); // red dress body
    // Right arm sleeve + hand on source (slightly shifted right of arm_r layer)
    fillRect(source, 174, 110, 28, 120, [175, 28, 38, 255]);
    fillRect(source, 178, 220, 26, 46, [234, 206, 210, 255]); // hand skin
    // Bare pink thigh sliver on source below dress hem (uncovered by leg_l)
    fillRect(source, 82, 252, 26, 62, [234, 208, 214, 255]);
    // Genuine golden brooch on the chest
    fillRect(source, 108, 140, 24, 24, [248, 204, 44, 255]);

    const backboneParts: Part[] = [
      { id: 'face', name: 'Face', image: solid(80, 80, [238, 220, 224, 255]), x: 80, y: 20, z: 7 },
      { id: 'body', name: 'Body', image: solid(108, 150, [175, 28, 38, 255]), x: 66, y: 100, z: 3 },
      { id: 'arm_r', name: 'Right Arm', image: solid(28, 130, [175, 28, 38, 255]), x: 170, y: 110, z: 4.5 },
    ];
    const layout: Layout = {
      bounds: { x: 60, y: 20, w: 148, h: 310 },
      axisX: 120,
      face: { x: 80, y: 20, w: 80, h: 80 },
      eyeL: { x: 92, y: 48, w: 16, h: 12 },
      eyeR: { x: 132, y: 48, w: 16, h: 12 },
      mouth: { x: 112, y: 78, w: 16, h: 6 },
      neckY: 100,
    };

    const accessories = extractResidualAccessories(source, backboneParts, layout, { coreRadius: 2, minCorePixels: 8, minArea: 60 });
    // Only the golden chest brooch survives; hand overlapping arm_r and bare thigh sliver are rejected!
    expect(accessories).toHaveLength(1);
    expect(accessories[0].x).toBeGreaterThanOrEqual(100);
    expect(accessories[0].x).toBeLessThanOrEqual(116);
    expect(accessories[0].y).toBeGreaterThanOrEqual(130);
    expect(accessories[0].y).toBeLessThanOrEqual(150);
  });

  it('deriveProceduralLayers extracts clipped Add eye highlights and Multiply shadows without double-casting shader bangs shadow', () => {
    const W = 200;
    const H = 240;
    const source = createImage(W, H);
    fillRect(source, 0, 0, W, H, [255, 255, 255, 255]);
    // Face + eyes with bright white specular highlight spots inside iris
    fillRect(source, 60, 40, 80, 90, [248, 222, 208, 255]);
    fillRect(source, 72, 76, 18, 16, [60, 80, 180, 255]); // iris L
    fillRect(source, 75, 78, 5, 5, [252, 252, 255, 255]); // crisp specular highlight L
    fillRect(source, 110, 76, 18, 16, [60, 80, 180, 255]); // iris R
    fillRect(source, 113, 78, 5, 5, [252, 252, 255, 255]); // crisp specular highlight R

    const layout: Layout = {
      bounds: { x: 40, y: 20, w: 120, h: 200 },
      axisX: 100,
      face: { x: 60, y: 40, w: 80, h: 90 },
      eyeL: { x: 70, y: 74, w: 22, h: 20 },
      eyeR: { x: 108, y: 74, w: 22, h: 20 },
      mouth: { x: 92, y: 114, w: 16, h: 6 },
      neckY: 130,
    };

    const baseParts: Part[] = [
      { id: 'neck', name: 'Neck', group: 'body', head: false, image: solid(30, 30, [242, 214, 198, 255]), x: 85, y: 122, z: 5 },
      { id: 'face', name: 'Face', group: 'head', head: true, image: solid(80, 90, [248, 222, 208, 255]), x: 60, y: 40, z: 7 },
      { id: 'eye_l_sclera', name: 'L Sclera', group: 'face', head: true, image: solid(22, 20, [255, 255, 255, 255]), x: 70, y: 74, z: 9 },
      { id: 'eye_l_iris', name: 'L Iris', group: 'face', head: true, image: solid(18, 16, [60, 80, 180, 255]), x: 72, y: 76, z: 9.1 },
      { id: 'eye_r_sclera', name: 'R Sclera', group: 'face', head: true, image: solid(22, 20, [255, 255, 255, 255]), x: 108, y: 74, z: 9 },
      { id: 'eye_r_iris', name: 'R Iris', group: 'face', head: true, image: solid(18, 16, [60, 80, 180, 255]), x: 110, y: 76, z: 9.1 },
      { id: 'front_hair', name: 'Front Hair', group: 'hair', head: true, image: solid(100, 48, [80, 70, 140, 255]), x: 50, y: 20, z: 11 },
    ];

    const derived = deriveProceduralLayers(baseParts, layout, source);
    expect(derived.addedIds).toEqual(
      expect.arrayContaining(['eye_l_highlight', 'eye_r_highlight', 'hair_shadow_on_face', 'chin_shadow_on_neck']),
    );

    const hlL = derived.parts.find((p) => p.id === 'eye_l_highlight')!;
    const hairSh = derived.parts.find((p) => p.id === 'hair_shadow_on_face')!;
    const chinSh = derived.parts.find((p) => p.id === 'chin_shadow_on_neck')!;
    expect(hlL.clippingId).toBe('eye_l_sclera');
    expect(hlL.blendMode).toBe('add');
    expect(hairSh.clippingId).toBe('face');
    expect(hairSh.blendMode).toBe('multiply');
    expect(chinSh.clippingId).toBe('neck');
    expect(chinSh.blendMode).toBe('multiply');

    // Pass planner skips duplicate shader bangs shadow when explicit hair_shadow_on_face exists
    const rig = buildRig(derived.parts, layout, { width: W, height: H });
    const plan = planPasses(rig.parts);
    expect(plan.bangs).toEqual([]);
    expect(plan.clipTo.get('hair_shadow_on_face')).toBe(3);
    expect(plan.clipTo.get('eye_l_highlight')).toBe(1);
    expect(plan.clipTo.get('chin_shadow_on_neck')).toBeGreaterThanOrEqual(4);
  });

  it('assembleHybridBackbone runs end-to-end from a See-through PSD to a high-PSNR Cubism-exportable rig', () => {
    const W = 200;
    const H = 300;
    const source = createImage(W, H);
    fillRect(source, 0, 0, W, H, [255, 255, 255, 255]);
    // Full-res source character: back hair, body, face, eyes w/ highlights, front hair + dropped navy bow ornament
    fillRect(source, 40, 20, 120, 210, [195, 195, 235, 255]); // back hair
    fillRect(source, 55, 130, 90, 130, [50, 60, 110, 255]); // body
    fillRect(source, 60, 40, 80, 90, [248, 222, 208, 255]); // face
    fillRect(source, 72, 76, 18, 16, [70, 90, 190, 255]); // eye L
    fillRect(source, 76, 79, 5, 5, [252, 252, 255, 255]); // highlight L
    fillRect(source, 110, 76, 18, 16, [70, 90, 190, 255]); // eye R
    fillRect(source, 114, 79, 5, 5, [252, 252, 255, 255]); // highlight R
    fillRect(source, 36, 20, 128, 48, [220, 220, 246, 255]); // bangs
    fillRect(source, 36, 48, 28, 110, [220, 220, 246, 255]); // side hair L
    fillRect(source, 136, 48, 28, 110, [220, 220, 246, 255]); // side hair R
    // Dropped hair bow ornament on top-right bangs
    fillRect(source, 132, 26, 28, 28, [30, 35, 90, 255]);

    // Build a synthetic square 150x150 See-through PSD (missing the bow & highlights, slightly color-shifted)
    // fitScale = 0.5, padX = 25, padY = 0
    const fhBackbone = createImage(64, 70);
    fillRect(fhBackbone, 0, 0, 64, 24, [208, 208, 236, 255]);
    fillRect(fhBackbone, 0, 14, 14, 56, [208, 208, 236, 255]);
    fillRect(fhBackbone, 50, 14, 14, 56, [208, 208, 236, 255]);

    const psd = writePsd({
      width: 150,
      height: 150,
      layers: [
        { name: 'back hair', left: 45, top: 10, image: solid(60, 105, [185, 185, 225, 255]) },
        { name: 'topwear', left: 53, top: 65, image: solid(45, 65, [45, 55, 100, 255]) },
        { name: 'face', left: 55, top: 20, image: solid(40, 45, [238, 212, 198, 255]) },
        { name: 'eyewhite-r', left: 61, top: 38, image: solid(9, 8, [255, 255, 255, 255]) },
        { name: 'eyewhite-l', left: 80, top: 38, image: solid(9, 8, [255, 255, 255, 255]) },
        { name: 'irides-r', left: 61, top: 38, image: solid(9, 8, [65, 85, 180, 255]) },
        { name: 'irides-l', left: 80, top: 38, image: solid(9, 8, [65, 85, 180, 255]) },
        { name: 'front hair', left: 43, top: 10, image: fhBackbone },
      ],
    });

    const result = assembleHybridBackbone(source, psd, {
      residual: { coreRadius: 2, minCorePixels: 8, minArea: 50 },
    });

    // Backbone (8) -> subdivided (+hair_side_l, +hair_side_r, +back_hair_low) + residual bow + procedural highlights/shadows
    expect(result.stats.backbonePartCount).toBe(8);
    expect(result.stats.subdividedHairParts).toEqual(expect.arrayContaining(['hair_side_l', 'hair_side_r', 'back_hair_low']));
    expect(result.stats.residualAccessoryParts).toContain('hair_ornament');
    expect(result.stats.proceduralParts).toEqual(expect.arrayContaining(['eye_l_highlight', 'eye_r_highlight', 'hair_shadow_on_face']));
    expect(result.stats.totalPartCount).toBeGreaterThanOrEqual(15);
    expect(result.qa.fgIoU).toBeGreaterThan(0.95);
    expect(result.qa.psnr).toBeGreaterThan(22);

    // Full rig + Cubism grouped PSD export round-trips cleanly
    const rig = buildRig(result.parts, result.layout, result.canvas);
    expect(rig.parts.length).toBe(result.parts.length);
    const outPsd = buildPartsPsd(result.parts, result.canvas, { groupFolders: true });
    const parsedOut = readPsd(outPsd);
    expect(parsedOut.layers.some((l) => l.name === 'hair_ornament')).toBe(true);
    expect(parsedOut.layers.some((l) => l.name === 'hair_shadow_on_face' && l.clipping && l.blendMode === 'multiply')).toBe(true);
    expect(parsedOut.layers.some((l) => l.name === 'eye_l_highlight' && l.clipping && l.blendMode === 'add')).toBe(true);
  });

  it('heals 0-overlap horizontal thigh-cut hairline cracks and dark cut fringes without bloating outer silhouette', () => {
    const sw = 140;
    const sh = 140;
    const skin: [number, number, number, number] = [232, 214, 214, 255];
    const source = createImage(sw, sh);
    fillRect(source, 40, 20, 50, 100, skin);

    // Upper thigh on `body` (z=4): y=20..69, with a darkened semi-transparent cut fringe at y=69
    const upperImg = createImage(50, 50);
    fillRect(upperImg, 0, 0, 50, 49, skin);
    fillRect(upperImg, 0, 49, 50, 1, [120, 110, 110, 110]);
    const bodyPart: Part = { id: 'body', name: 'Body', image: upperImg, x: 40, y: 20, z: 4 };

    // Lower thigh on `leg_l` (z=2): starts at y=71 leaving a 1px transparent crack at y=70
    const lowerImg = solid(50, 49, skin);
    const legPart: Part = { id: 'leg_l', name: 'Left Leg', image: lowerImg, x: 40, y: 71, z: 2 };

    const fg = new Uint8Array(sw * sh);
    for (let y = 20; y < 120; y++) {
      for (let x = 40; x < 90; x++) fg[y * sw + x] = 1;
    }

    const { parts: healed, healedPixels } = healBackboneLayerSeams([legPart, bodyPart], source, {
      crackRadius: 4,
      foreground: { data: fg, height: sh, width: sw },
      underlapPx: 3,
    });

    expect(healedPixels).toBeGreaterThan(50);
    const healedLeg = healed.find((p) => p.id === 'leg_l')!;
    const healedBody = healed.find((p) => p.id === 'body')!;

    // Composite over pure black background to confirm zero dark crack or fringe at y=69..70
    const comp = createImage(sw, sh);
    for (const p of [healedLeg, healedBody].sort((a, b) => a.z - b.z)) {
      for (let y = 0; y < p.image.height; y++) {
        for (let x = 0; x < p.image.width; x++) {
          const so = (y * p.image.width + x) * 4;
          const sa = p.image.data[so + 3] / 255;
          if (sa <= 0) continue;
          const dx = Math.round(p.x) + x;
          const dy = Math.round(p.y) + y;
          const doff = (dy * sw + dx) * 4;
          const da = comp.data[doff + 3] / 255;
          const outA = sa + da * (1 - sa);
          comp.data[doff] = Math.round((p.image.data[so] * sa + comp.data[doff] * da * (1 - sa)) / outA);
          comp.data[doff + 1] = Math.round((p.image.data[so + 1] * sa + comp.data[doff + 1] * da * (1 - sa)) / outA);
          comp.data[doff + 2] = Math.round((p.image.data[so + 2] * sa + comp.data[doff + 2] * da * (1 - sa)) / outA);
          comp.data[doff + 3] = Math.round(outA * 255);
        }
      }
    }

    for (const checkY of [68, 69, 70, 71]) {
      const o = (checkY * sw + 65) * 4;
      expect(comp.data[o + 3]).toBe(255);
      expect(Math.abs(comp.data[o] - skin[0])).toBeLessThanOrEqual(3);
      expect(Math.abs(comp.data[o + 1] - skin[1])).toBeLessThanOrEqual(3);
      expect(Math.abs(comp.data[o + 2] - skin[2])).toBeLessThanOrEqual(3);
    }

    // Lower-Z leg now extends upward behind body (underlap lip prevents motion cracks)
    expect(healedLeg.y).toBeLessThanOrEqual(68);
    // Outer silhouette outside [40..89] stays 100% transparent
    expect(comp.data[(70 * sw + 39) * 4 + 3]).toBe(0);
    expect(comp.data[(70 * sw + 90) * 4 + 3]).toBe(0);
  });

  it('extrapolates the lower-Z part own color behind a high-contrast higher-Z skirt without borrowing skirt pixels', () => {
    const sw = 120;
    const sh = 120;
    const redSkirt: [number, number, number, number] = [190, 28, 36, 255];
    const paleLeg: [number, number, number, number] = [235, 218, 218, 255];
    const source = createImage(sw, sh);
    fillRect(source, 30, 20, 60, 40, redSkirt);
    fillRect(source, 30, 60, 60, 40, paleLeg);

    // 0-overlap abutting boundary at y=60
    const skirtPart: Part = { id: 'skirt', name: 'Skirt', image: solid(60, 40, redSkirt), x: 30, y: 20, z: 5 };
    const legPart: Part = { id: 'leg_l', name: 'Left Leg', image: solid(60, 40, paleLeg), x: 30, y: 60, z: 2 };

    const fg = new Uint8Array(sw * sh);
    for (let y = 20; y < 100; y++) {
      for (let x = 30; x < 90; x++) fg[y * sw + x] = 1;
    }

    const { parts: healed } = healBackboneLayerSeams([legPart, skirtPart], source, {
      foreground: { data: fg, height: sh, width: sw },
      underlapPx: 3,
    });

    const healedLeg = healed.find((p) => p.id === 'leg_l')!;
    // Leg extended 3px behind skirt (y=57..59) using pale skin RGB, never red skirt RGB
    expect(healedLeg.y).toBe(57);
    const localY = 59 - healedLeg.y;
    const localX = 60 - healedLeg.x;
    const o = (localY * healedLeg.image.width + localX) * 4;
    expect(healedLeg.image.data[o + 3]).toBe(255);
    expect(healedLeg.image.data[o]).toBeGreaterThan(220);
    expect(healedLeg.image.data[o + 1]).toBeGreaterThan(200);
    expect(healedLeg.image.data[o + 2]).toBeGreaterThan(200);
  });

  it('extractResidualAccessories ignores warm cast shadows and thin hair-strand shadow contours on covered shoulder/neck skin while keeping real ornaments', () => {
    const W = 240;
    const H = 320;
    const source = createImage(W, H);
    fillRect(source, 0, 0, W, H, [255, 255, 255, 255]);
    // Pale bare shoulder & neck skin (body: x=50..190, y=130..240) + red dress below (y=210..290)
    fillRect(source, 50, 130, 140, 80, [242, 228, 232, 255]);
    fillRect(source, 50, 210, 140, 80, [185, 28, 36, 255]);
    // 1. Warm beige cast shadow on the left shoulder (diff ~56 from bare skin, low chromatic shift)
    fillRect(source, 62, 150, 36, 28, [196, 166, 162, 255]);
    // 2. Soft cool neck shadow directly under chin (diff ~52 from bare skin)
    fillRect(source, 104, 134, 34, 24, [188, 174, 180, 255]);
    // 3. Deeper warm-brown hair shadow on the right shoulder (diff ~112 from bare skin)
    fillRect(source, 148, 146, 28, 26, [144, 108, 102, 255]);
    // 4. Thin dark-brown stray hair-strand sliver on bare shoulder skin (7x42px)
    fillRect(source, 56, 152, 7, 42, [110, 62, 52, 255]);
    // 5. Genuine high-contrast gold star ornament on the red dress (diff > 80, brighter/distinct hue)
    fillRect(source, 110, 230, 24, 24, [242, 202, 72, 255]);

    const bodyImg = createImage(140, 160);
    fillRect(bodyImg, 0, 0, 140, 80, [242, 228, 232, 255]); // clean bare shoulder/neck skin
    fillRect(bodyImg, 0, 80, 140, 80, [185, 28, 36, 255]); // red dress missing the gold star
    const backboneParts: Part[] = [
      { id: 'body', name: 'Body', image: bodyImg, x: 50, y: 130, z: 3 },
    ];
    const layout: Layout = {
      bounds: { x: 50, y: 40, w: 140, h: 250 },
      axisX: 120,
      face: { x: 82, y: 44, w: 76, h: 82 },
      eyeL: { x: 94, y: 74, w: 16, h: 12 },
      eyeR: { x: 130, y: 74, w: 16, h: 12 },
      mouth: { x: 112, y: 108, w: 16, h: 6 },
      neckY: 130,
    };

    const accessories = extractResidualAccessories(source, backboneParts, layout, { coreRadius: 2, minCorePixels: 10, minArea: 60 });
    // ONLY the genuine gold star on the dress is extracted; shoulder & neck cast shadows are NOT split out!
    expect(accessories).toHaveLength(1);
    expect(accessories[0].y).toBeGreaterThanOrEqual(226);
  });
});
