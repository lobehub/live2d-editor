import { describe, expect, it } from 'vitest';
import { assembleHybridBackbone } from '../src/core/hybridSplit.ts';
import { createImage } from '../src/core/image.ts';
import { writePsd } from '../src/core/psd.ts';
import {
  extendNeckUnderFace,
  isLayerMisplaced,
  recoverMissingNeckFromSource,
  refinePlacedLayer,
  sanitizeNeckLayerOrder,
  solveOcclusionDag,
  type RestoreLayerInput,
} from '../src/core/splitRefine.ts';
import type { Layout, Part, RawImage } from '../src/core/types.ts';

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

function compositeParts(parts: readonly Part[], w: number, h: number): RawImage {
  const out = createImage(w, h);
  const sorted = [...parts].sort((a, b) => a.z - b.z);
  for (const p of sorted) {
    if (p.clippingId || (p.blendMode && p.blendMode !== 'normal')) continue;
    const ox = Math.round(p.x);
    const oy = Math.round(p.y);
    for (let y = 0; y < p.image.height; y++) {
      const gy = oy + y;
      if (gy < 0 || gy >= h) continue;
      for (let x = 0; x < p.image.width; x++) {
        const gx = ox + x;
        if (gx < 0 || gx >= w) continue;
        const si = (y * p.image.width + x) * 4;
        const sa = p.image.data[si + 3] / 255;
        if (sa <= 0) continue;
        const di = (gy * w + gx) * 4;
        const da = out.data[di + 3] / 255;
        const oa = sa + da * (1 - sa);
        if (oa <= 0) continue;
        out.data[di] = Math.round((p.image.data[si] * sa + out.data[di] * da * (1 - sa)) / oa);
        out.data[di + 1] = Math.round((p.image.data[si + 1] * sa + out.data[di + 1] * da * (1 - sa)) / oa);
        out.data[di + 2] = Math.round((p.image.data[si + 2] * sa + out.data[di + 2] * da * (1 - sa)) / oa);
        out.data[di + 3] = Math.round(oa * 255);
      }
    }
  }
  return out;
}

const sampleRgb = (img: RawImage, x: number, y: number): [number, number, number, number] => {
  const o = (Math.round(y) * img.width + Math.round(x)) * 4;
  return [img.data[o], img.data[o + 1], img.data[o + 2], img.data[o + 3]];
};

describe('Neck preservation & occlusion ordering during decomposition', () => {
  it('solveOcclusionDag enforces back_hair < neck < face even when Marigold depth or hair overlap votes favor back_hair', () => {
    const W = 200;
    const H = 260;
    const source = createImage(W, H);
    const PINK_HAIR: [number, number, number, number] = [215, 130, 165, 255];
    const FACE_SKIN: [number, number, number, number] = [232, 218, 216, 255];
    const NECK_SKIN: [number, number, number, number] = [195, 178, 182, 255];
    const SHIRT: [number, number, number, number] = [238, 236, 242, 255];

    fillRect(source, 30, 15, 140, 220, PINK_HAIR); // thick pink hair behind & flanking neck
    fillRect(source, 84, 118, 32, 24, NECK_SKIN); // narrow visible neck slit between chin and high collar
    fillRect(source, 56, 40, 88, 78, FACE_SKIN);
    fillRect(source, 45, 142, 110, 95, SHIRT);

    // neck layer is slightly wider than visible slit (inpainted behind hair) and starts BEHIND back_hair (z=2 vs back_hair z=4)
    const layers: RestoreLayerInput[] = [
      { id: 'neck', image: solid(56, 44, NECK_SKIN), x: 72, y: 108, z: 2 },
      { id: 'back_hair', image: solid(140, 220, PINK_HAIR), x: 30, y: 15, z: 4 },
      { id: 'back_hair_low', image: solid(140, 120, PINK_HAIR), x: 30, y: 115, z: 4.1 },
      { id: 'body', image: solid(110, 95, SHIRT), x: 45, y: 142, z: 6 },
      { id: 'face', image: solid(88, 78, FACE_SKIN), x: 56, y: 40, z: 8 },
    ];

    solveOcclusionDag(layers, source);

    const zOf = (id: string) => layers.find((l) => l.id === id)!.z;
    expect(zOf('neck')).toBeGreaterThan(zOf('back_hair'));
    expect(zOf('neck')).toBeGreaterThan(zOf('back_hair_low'));
    expect(zOf('neck')).toBeLessThan(zOf('face'));
  });

  it('solveOcclusionDag forces neck behind face even if neck starts with higher z and matches chin shadow', () => {
    const W = 200;
    const H = 260;
    const source = createImage(W, H);
    const FACE_SKIN: [number, number, number, number] = [232, 218, 216, 255];
    const CHIN_SHADOW: [number, number, number, number] = [175, 152, 160, 255];
    const SHIRT: [number, number, number, number] = [238, 236, 242, 255];

    fillRect(source, 56, 40, 88, 78, FACE_SKIN);
    fillRect(source, 72, 102, 56, 16, CHIN_SHADOW); // chin shadow along lower jaw
    fillRect(source, 80, 118, 40, 24, CHIN_SHADOW);
    fillRect(source, 45, 142, 110, 95, SHIRT);

    const layers: RestoreLayerInput[] = [
      { id: 'body', image: solid(110, 95, SHIRT), x: 45, y: 142, z: 3 },
      { id: 'face', image: solid(88, 78, FACE_SKIN), x: 56, y: 40, z: 7 },
      // Corrupted PSD order where neck sits ABOVE face
      { id: 'neck', image: solid(56, 44, CHIN_SHADOW), x: 72, y: 102, z: 9 },
    ];

    solveOcclusionDag(layers, source);

    const zOf = (id: string) => layers.find((l) => l.id === id)!.z;
    expect(zOf('neck')).toBeLessThan(zOf('face'));
  });

  it('assembleHybridBackbone recovers missing neck skin when See-through drops the neck layer and topwear stops at a red collar', () => {
    const W = 240;
    const H = 320;
    const PINK_HAIR: [number, number, number, number] = [215, 130, 165, 255];
    const FACE_SKIN: [number, number, number, number] = [230, 215, 214, 255];
    const NECK_SKIN: [number, number, number, number] = [196, 180, 184, 255];
    const RED_COLLAR: [number, number, number, number] = [170, 32, 46, 255];
    const WHITE_SHIRT: [number, number, number, number] = [236, 234, 242, 255];

    const source = createImage(W, H);
    fillRect(source, 0, 0, W, H, [255, 255, 255, 255]);
    fillRect(source, 40, 20, 160, 270, PINK_HAIR); // long pink back hair
    fillRect(source, 96, 128, 48, 34, NECK_SKIN); // visible neck between chin (y=128) and collar (y=162)
    fillRect(source, 72, 48, 96, 80, FACE_SKIN); // face (y=48..128)
    fillRect(source, 66, 162, 108, 10, RED_COLLAR); // red ruffled collar top edge
    fillRect(source, 56, 172, 128, 118, WHITE_SHIRT); // white shirt torso

    // See-through PSD where `neck` was completely dropped: only back hair, topwear (collar+shirt), and face exist
    const topwear = createImage(128, 128);
    fillRect(topwear, 10, 0, 108, 10, RED_COLLAR);
    fillRect(topwear, 0, 10, 128, 118, WHITE_SHIRT);

    const psdBytes = writePsd({
      width: W,
      height: H,
      layers: [
        { name: 'back hair', left: 40, top: 20, visible: true, opacity: 255, image: solid(160, 270, PINK_HAIR) },
        { name: 'topwear', left: 56, top: 162, visible: true, opacity: 255, image: topwear },
        { name: 'face', left: 72, top: 48, visible: true, opacity: 255, image: solid(96, 80, FACE_SKIN) },
      ],
    });

    const res = assembleHybridBackbone(source, psdBytes, {
      commercial: false,
      procedural: false,
      subdivideHair: false,
    });

    const neck = res.parts.find((p) => p.id === 'neck');
    expect(neck).toBeDefined();
    const backHair = res.parts.find((p) => p.id === 'back_hair')!;
    const face = res.parts.find((p) => p.id === 'face')!;
    expect(neck!.z).toBeGreaterThan(backHair.z);
    expect(neck!.z).toBeLessThan(face.z);

    // Center of neck corridor (120, 145) must render neck skin, NOT pink back hair!
    const comp = compositeParts(res.parts, W, H);
    const [r, g, b, a] = sampleRgb(comp, 120, 145);
    expect(a).toBeGreaterThan(240);
    const diffToNeck = (Math.abs(r - NECK_SKIN[0]) + Math.abs(g - NECK_SKIN[1]) + Math.abs(b - NECK_SKIN[2])) / 3;
    expect(diffToNeck).toBeLessThan(18);
  });

  it('extendNeckUnderFace bridges high-res chin-to-neck gaps wider than 14px without smearing a red collar when neck is absent', () => {
    const layout: Layout = {
      bounds: { x: 40, y: 20, w: 320, h: 600 },
      axisX: 200,
      face: { x: 100, y: 80, w: 200, h: 280 },
      eyeL: { x: 130, y: 170, w: 45, h: 30 },
      eyeR: { x: 225, y: 170, w: 45, h: 30 },
      mouth: { x: 180, y: 280, w: 40, h: 16 },
      neckY: 360,
    };
    const FACE_SKIN: [number, number, number, number] = [232, 218, 216, 255];
    const NECK_SKIN: [number, number, number, number] = [196, 180, 184, 255];

    // 22px rest-pose gap between face bottom (y=360) and neck top (y=382) on a high-res 280px face
    const parts: Part[] = [
      { id: 'neck', name: 'Neck', group: 'body', head: false, image: solid(90, 90, NECK_SKIN), x: 155, y: 382, z: 3 },
      { id: 'face', name: 'Face', group: 'head', head: true, image: solid(200, 280, FACE_SKIN), x: 100, y: 80, z: 7 },
    ];

    const res = extendNeckUnderFace(parts, layout);
    expect(res.extended).toBe(true);
    const healedNeck = res.parts.find((p) => p.id === 'neck')!;
    // Neck must now extend upward behind the chin (well above y=360)
    expect(healedNeck.y).toBeLessThan(345);
    // And bridge the gap at y=370 with opaque neck skin
    const ly = 370 - Math.round(healedNeck.y);
    const lx = 200 - Math.round(healedNeck.x);
    expect(healedNeck.image.data[(ly * healedNeck.image.width + lx) * 4 + 3]).toBeGreaterThan(220);
  });

  it('refinePlacedLayer protects neck from destructive scale shrinkage and false misplaced warnings', () => {
    const W = 200;
    const H = 260;
    const source = createImage(W, H);
    const PINK_HAIR: [number, number, number, number] = [215, 130, 165, 255];
    const NECK_SKIN: [number, number, number, number] = [196, 180, 184, 255];
    fillRect(source, 0, 0, W, H, PINK_HAIR);
    // Only a tiny 20x12 strip of neck is visibly exposed in source; rest is tucked behind chin/collar/hair
    fillRect(source, 90, 120, 20, 12, NECK_SKIN);

    const neckImg = solid(60, 50, NECK_SKIN);
    const refined = refinePlacedLayer('neck', neckImg, 70, 100, { source });
    expect(refined).not.toBeNull();
    // Neck must NOT be shrunk down to the tiny 20x12 exposed patch
    expect(refined!.image.width).toBeGreaterThanOrEqual(58);
    expect(refined!.image.height).toBeGreaterThanOrEqual(48);
    // Heavily occluded neck layer must not trigger a bogus misplaced warning
    expect(isLayerMisplaced('neck', refined!.image, refined!.x, refined!.y, source)).toBe(false);
  });

  it('solveOcclusionDag keeps neck above back_hair even when flanking hair pixels outnumber the narrow visible neck slit', () => {
    const W = 200;
    const H = 260;
    const source = createImage(W, H);
    const PINK_HAIR: [number, number, number, number] = [215, 130, 165, 255];
    const FACE_SKIN: [number, number, number, number] = [232, 218, 216, 255];
    const NECK_SKIN: [number, number, number, number] = [195, 178, 182, 255];

    fillRect(source, 20, 10, 160, 230, PINK_HAIR);
    // Tiny 18x14 visible neck slit while neck layer is wide (70x48) behind flanking hair
    fillRect(source, 91, 118, 18, 14, NECK_SKIN);
    fillRect(source, 56, 40, 88, 78, FACE_SKIN);

    const layers: RestoreLayerInput[] = [
      { id: 'back_hair', image: solid(160, 230, PINK_HAIR), x: 20, y: 10, z: 2 },
      { id: 'neck', image: solid(70, 48, NECK_SKIN), x: 65, y: 112, z: 3 },
      { id: 'face', image: solid(88, 78, FACE_SKIN), x: 56, y: 40, z: 7 },
    ];

    solveOcclusionDag(layers, source);

    const zOf = (id: string) => layers.find((l) => l.id === id)!.z;
    expect(zOf('neck')).toBeGreaterThan(zOf('back_hair'));
    expect(zOf('neck')).toBeLessThan(zOf('face'));
  });

  it('sanitizeNeckLayerOrder heals buried or inverted neck Z and bridges detached chin-neck cracks on reopened rigs', () => {
    const layout: Layout = {
      bounds: { x: 30, y: 20, w: 180, h: 280 },
      axisX: 120,
      face: { x: 70, y: 40, w: 100, h: 100 },
      eyeL: { x: 85, y: 78, w: 22, h: 14 },
      eyeR: { x: 133, y: 78, w: 22, h: 14 },
      mouth: { x: 110, y: 116, w: 20, h: 8 },
      neckY: 140,
    };
    const parts: Part[] = [
      { id: 'neck', name: 'Neck', group: 'body', head: false, image: solid(44, 38, [196, 180, 184, 255]), x: 98, y: 148, z: 1 },
      { id: 'chin_shadow_on_neck', name: 'Chin Shadow', group: 'body', head: false, clippingId: 'neck', blendMode: 'multiply', image: solid(44, 16, [178, 148, 165, 80]), x: 98, y: 148, z: 1.1 },
      { id: 'back_hair', name: 'Back Hair', group: 'hair', head: true, image: solid(140, 220, [215, 130, 165, 255]), x: 50, y: 20, z: 3 },
      { id: 'body', name: 'Body', group: 'body', head: false, image: solid(120, 120, [238, 236, 242, 255]), x: 60, y: 170, z: 5 },
      { id: 'face', name: 'Face', group: 'head', head: true, image: solid(100, 100, [232, 218, 216, 255]), x: 70, y: 40, z: 7 },
    ];

    const san = sanitizeNeckLayerOrder(parts, layout);
    expect(san.reordered).toBe(true);
    expect(san.extended).toBe(true);

    const byId = new Map(san.parts.map((p) => [p.id, p]));
    expect(byId.get('neck')!.z).toBeGreaterThan(byId.get('back_hair')!.z);
    expect(byId.get('neck')!.z).toBeLessThan(byId.get('body')!.z);
    expect(byId.get('neck')!.z).toBeLessThan(byId.get('face')!.z);
    expect(byId.get('chin_shadow_on_neck')!.z).toBeGreaterThanOrEqual(byId.get('neck')!.z);
    expect(byId.get('chin_shadow_on_neck')!.z).toBeLessThan(byId.get('face')!.z);
    // Detached 8px gap (y=140..148) is bridged and tucked behind face
    expect(byId.get('neck')!.y).toBeLessThan(132);
  });

  it('recoverMissingNeckFromSource merges missing upper neck into a partial neck layer and skips when covered by a turtleneck or genuine back hair', () => {
    const W = 200;
    const H = 260;
    const PINK_HAIR: [number, number, number, number] = [215, 130, 165, 255];
    const FACE_SKIN: [number, number, number, number] = [232, 218, 216, 255];
    const NECK_SKIN: [number, number, number, number] = [194, 178, 182, 255];
    const TURTLENECK: [number, number, number, number] = [42, 46, 72, 255];
    const layout: Layout = {
      bounds: { x: 30, y: 15, w: 140, h: 220 },
      axisX: 100,
      face: { x: 56, y: 36, w: 88, h: 80 },
      eyeL: { x: 70, y: 66, w: 18, h: 12 },
      eyeR: { x: 112, y: 66, w: 18, h: 12 },
      mouth: { x: 90, y: 98, w: 18, h: 6 },
      neckY: 116,
    };

    // Case A: partial neck only covers bottom half (y=132..148); upper half (y=116..132) was dropped
    const srcA = createImage(W, H);
    fillRect(srcA, 30, 15, 140, 220, PINK_HAIR);
    fillRect(srcA, 78, 116, 44, 32, NECK_SKIN);
    fillRect(srcA, 56, 36, 88, 80, FACE_SKIN);
    fillRect(srcA, 45, 148, 110, 88, TURTLENECK);

    const partsA: Part[] = [
      { id: 'back_hair', name: 'Back Hair', group: 'hair', head: true, image: solid(140, 220, PINK_HAIR), x: 30, y: 15, z: 1 },
      { id: 'neck', name: 'Neck', group: 'body', head: false, image: solid(44, 16, NECK_SKIN), x: 78, y: 132, z: 2.5 },
      { id: 'body', name: 'Body', group: 'body', head: false, image: solid(110, 88, TURTLENECK), x: 45, y: 148, z: 3 },
      { id: 'face', name: 'Face', group: 'head', head: true, image: solid(88, 80, FACE_SKIN), x: 56, y: 36, z: 7 },
    ];

    const resA = recoverMissingNeckFromSource(partsA, layout, srcA);
    expect(resA.createdNeck).toBe(false);
    expect(resA.recoveredPixels).toBeGreaterThan(400);
    const mergedNeck = resA.parts.find((p) => p.id === 'neck')!;
    expect(mergedNeck.y).toBeLessThanOrEqual(117);

    // Case B: turtleneck completely covers neck in both source and body -> must NOT fabricate a neck layer
    const srcB = createImage(W, H);
    fillRect(srcB, 30, 15, 140, 220, PINK_HAIR);
    fillRect(srcB, 45, 116, 110, 120, TURTLENECK);
    fillRect(srcB, 56, 36, 88, 80, FACE_SKIN);

    const partsB: Part[] = [
      { id: 'back_hair', name: 'Back Hair', group: 'hair', head: true, image: solid(140, 220, PINK_HAIR), x: 30, y: 15, z: 1 },
      { id: 'body', name: 'Body', group: 'body', head: false, image: solid(110, 120, TURTLENECK), x: 45, y: 116, z: 3 },
      { id: 'face', name: 'Face', group: 'head', head: true, image: solid(88, 80, FACE_SKIN), x: 56, y: 36, z: 7 },
    ];

    const resB = recoverMissingNeckFromSource(partsB, layout, srcB);
    expect(resB.recoveredPixels).toBe(0);
    expect(resB.parts.find((p) => p.id === 'neck')).toBeUndefined();

    // Case C: hair genuinely covers the neck corridor in source (matches back_hair) -> must NOT fabricate a neck layer
    const srcC = createImage(W, H);
    fillRect(srcC, 30, 15, 140, 220, PINK_HAIR);
    fillRect(srcC, 45, 148, 110, 88, TURTLENECK);
    fillRect(srcC, 56, 36, 88, 80, FACE_SKIN);

    const partsC: Part[] = [
      { id: 'back_hair', name: 'Back Hair', group: 'hair', head: true, image: solid(140, 220, PINK_HAIR), x: 30, y: 15, z: 1 },
      { id: 'body', name: 'Body', group: 'body', head: false, image: solid(110, 88, TURTLENECK), x: 45, y: 148, z: 3 },
      { id: 'face', name: 'Face', group: 'head', head: true, image: solid(88, 80, FACE_SKIN), x: 56, y: 36, z: 7 },
    ];

    const resC = recoverMissingNeckFromSource(partsC, layout, srcC);
    expect(resC.recoveredPixels).toBe(0);
    expect(resC.parts.find((p) => p.id === 'neck')).toBeUndefined();
  });
});
