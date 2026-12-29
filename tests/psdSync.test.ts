import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';

import { createImage } from '../src/core/image.ts';
import {
  assemblePsdLayers,
  buildPartsPsd,
  isReferenceGuideName,
  readPsd,
  resolvePsdLayerPartId,
  writePsd,
  type PsdWriteLayer,
} from '../src/core/psd.ts';
import { syncRefinedPsd } from '../src/core/psdSync.ts';
import { autoHealProductionQA } from '../src/core/qaAutoHeal.ts';
import { buildRig } from '../src/core/rig.ts';
import type { Layout, Part, RawImage } from '../src/core/types.ts';
import { assembleLayered, layoutFromParts } from '../src/core/zip.ts';

function solid(w: number, h: number, rgba: [number, number, number, number]): RawImage {
  const img = createImage(w, h);
  for (let i = 0; i < w * h; i++) img.data.set(rgba, i * 4);
  return img;
}

const layout120: Layout = {
  axisX: 60,
  bounds: { h: 110, w: 80, x: 20, y: 5 },
  eyeL: { h: 8, w: 10, x: 44, y: 26 },
  eyeR: { h: 8, w: 10, x: 66, y: 26 },
  face: { h: 32, w: 32, x: 44, y: 12 },
  mouth: { h: 4, w: 8, x: 56, y: 36 },
  neckY: 44,
};

function makeCharacterParts(): Part[] {
  return [
    { group: 'hair', head: true, id: 'back_hair', image: solid(60, 76, [45, 38, 82, 255]), name: 'Back Hair', nameZh: '后发', x: 30, y: 8, z: 1 },
    { group: 'body', head: false, id: 'body', image: solid(36, 52, [190, 45, 55, 255]), name: 'Body & Legs', nameZh: '身体与双腿', x: 42, y: 38, z: 3 },
    { group: 'body', head: false, id: 'arm_l', image: solid(14, 42, [190, 45, 55, 255]), name: 'Left Arm', nameZh: '左臂', pivot: { x: 44, y: 46 }, x: 30, y: 44, z: 4 },
    { group: 'body', head: false, id: 'arm_r', image: solid(14, 42, [190, 45, 55, 255]), name: 'Right Arm', nameZh: '右臂', pivot: { x: 76, y: 46 }, x: 76, y: 44, z: 4 },
    { group: 'head', head: true, id: 'face', image: solid(32, 32, [252, 224, 210, 255]), name: 'Face Base', nameZh: '脸底', x: 44, y: 12, z: 7 },
    { blendMode: 'multiply', clippingId: 'face', group: 'face', head: true, id: 'hair_shadow_on_face', image: solid(26, 8, [160, 130, 150, 120]), name: 'Hair Shadow', nameZh: '发影', x: 47, y: 13, z: 7.4 },
    { group: 'face', head: true, id: 'eye_l_sclera', image: solid(10, 8, [252, 252, 255, 255]), name: 'Left Eye Sclera', nameZh: '左眼眼白', x: 46, y: 24, z: 9 },
    { clippingId: 'eye_l_sclera', group: 'face', head: true, id: 'eye_l_iris', image: solid(6, 6, [60, 120, 230, 255]), name: 'Left Eye Iris', nameZh: '左眼虹膜', x: 48, y: 25, z: 9.1 },
    { blendMode: 'add', clippingId: 'eye_l_sclera', group: 'face', head: true, id: 'eye_l_highlight', image: solid(3, 3, [255, 255, 255, 255]), name: 'Left Eye Highlight', nameZh: '左眼高光', x: 50, y: 26, z: 9.2 },
    { group: 'face', head: true, id: 'eye_r_sclera', image: solid(10, 8, [252, 252, 255, 255]), name: 'Right Eye Sclera', nameZh: '右眼眼白', x: 64, y: 24, z: 9 },
    { clippingId: 'eye_r_sclera', group: 'face', head: true, id: 'eye_r_iris', image: solid(6, 6, [60, 120, 230, 255]), name: 'Right Eye Iris', nameZh: '右眼虹膜', x: 66, y: 25, z: 9.1 },
    { group: 'face', head: true, id: 'brow_l', image: solid(8, 3, [60, 45, 70, 255]), name: 'Left Brow', nameZh: '左眉', x: 47, y: 20, z: 9.6 },
    { group: 'face', head: true, id: 'brow_r', image: solid(8, 3, [60, 45, 70, 255]), name: 'Right Brow', nameZh: '右眉', x: 65, y: 20, z: 9.6 },
    { group: 'face', head: true, id: 'mouth', image: solid(8, 4, [210, 100, 110, 255]), name: 'Mouth', nameZh: '嘴', x: 56, y: 36, z: 9.4 },
    { group: 'face', head: true, id: 'mouth_open', image: solid(8, 6, [185, 65, 85, 255]), name: 'Open Mouth', nameZh: '嘴 张开', x: 56, y: 35, z: 9.5 },
    { group: 'face', head: true, id: 'eye_l_closed', image: solid(10, 3, [40, 30, 50, 255]), name: 'Left Closed Eye', nameZh: '左眼 闭眼', x: 46, y: 27, z: 10 },
    { group: 'hair', head: true, id: 'front_hair', image: solid(52, 22, [60, 50, 105, 255]), name: 'Front Hair', nameZh: '前发', x: 34, y: 8, z: 11 },
    { group: 'accessory', head: true, id: 'headwear', image: solid(28, 12, [220, 190, 90, 255]), name: 'Headwear', nameZh: '头饰', x: 46, y: 4, z: 12 },
  ];
}

describe('M3 bidirectional Cubism 5 PSD round-trip & refined PSD sync', () => {
  it('resolves Cubism 5 ASCII names, Chinese/Japanese display labels, and reference guide layers cleanly', () => {
    expect(resolvePsdLayerPartId('Face_Base')).toBe('face');
    expect(resolvePsdLayerPartId('Body_Torso')).toBe('body');
    expect(resolvePsdLayerPartId('Hair_Front_L')).toBe('front_hair_l');
    expect(resolvePsdLayerPartId('Shadow_Hair_Face')).toBe('hair_shadow_on_face');
    expect(resolvePsdLayerPartId('Acc_Headwear')).toBe('headwear');
    expect(resolvePsdLayerPartId('Eye_L_Closed')).toBe('eye_l_closed');
    expect(resolvePsdLayerPartId('Mouth_Open')).toBe('mouth_open');
    expect(resolvePsdLayerPartId('Face_Base copy')).toBe('face');
    expect(resolvePsdLayerPartId('脸底')).toBe('face');
    expect(resolvePsdLayerPartId('左眼 闭眼')).toBe('eye_l_closed');
    expect(resolvePsdLayerPartId('嘴 张开')).toBe('mouth_open');
    expect(resolvePsdLayerPartId('前髪')).toBe('front_hair');
    expect(isReferenceGuideName('Reference_Guide')).toBe(true);
    expect(isReferenceGuideName('参考原图')).toBe(true);
    expect(isReferenceGuideName('Face_Base')).toBe(false);
  });

  it('losslessly round-trips a Cubism 5 Standard PSD (folders, ASCII names, clipping, blend modes, dynamic variants & Reference_Guide)', () => {
    const parts = makeCharacterParts();
    const canvas = { height: 120, width: 120 };
    const refGuide = solid(120, 120, [240, 235, 245, 255]);

    const psdBytes = buildPartsPsd(parts, canvas, {
      folderScheme: 'cubism',
      hideDynamicVariants: true,
      naming: 'cubism',
      referenceGuide: refGuide,
    });

    const synced = syncRefinedPsd(psdBytes, {
      existing: { canvas, layout: layout120, parts, source: refGuide },
    });

    // Reference_Guide extracted separately, never rigged as a moving part
    expect(synced.referenceGuide).not.toBeNull();
    expect(synced.parts.some((p) => /reference/i.test(p.id))).toBe(false);
    expect(synced.summary.hasReferenceGuide).toBe(true);

    // Every single canonical part ID survives 1-to-1 including hidden dynamic expression variants
    const ids = synced.parts.map((p) => p.id);
    expect(ids.length).toBe(parts.length);
    for (const orig of parts) {
      expect(ids).toContain(orig.id);
    }

    // Clipping masks, Multiply/Add blend modes, pivots & tuned layout all preserved
    const byId = new Map(synced.parts.map((p) => [p.id, p]));
    expect(byId.get('hair_shadow_on_face')?.clippingId).toBe('face');
    expect(byId.get('hair_shadow_on_face')?.blendMode).toBe('multiply');
    expect(byId.get('eye_l_iris')?.clippingId).toBe('eye_l_sclera');
    expect(byId.get('eye_l_highlight')?.clippingId).toBe('eye_l_sclera');
    expect(byId.get('eye_l_highlight')?.blendMode).toBe('add');
    expect(byId.get('arm_l')?.pivot).toEqual({ x: 44, y: 46 });
    expect(synced.summary.layoutPreserved).toBe(true);
    expect(synced.summary.preservedClippings).toBe(4);
    expect(synced.summary.preservedBlendModes).toBe(2);
    expect(synced.summary.expressionVariants).toBe(2);
    expect(synced.summary.addedLayers).toEqual([]);
    expect(synced.summary.removedLayers).toEqual([]);
  });

  it('tracks updated/added/skipped layers accurately when an artist edits a PSD externally and adds new folder layers', () => {
    const parts = makeCharacterParts();
    const canvas = { height: 120, width: 120 };

    // Build a refined PSD simulating Photoshop edits:
    // - Repainted Hair_Front pixels (brighter purple)
    // - Added brand-new custom layer `Ribbon_Side_New` inside `Hair_Front` folder
    // - Left a hidden artist sketch layer `Draft_Sketch`
    // - Left Reference_Guide accidentally toggled visible (still must NOT be rigged!)
    const empty = createImage(0, 0);
    const repaintedHair = solid(52, 22, [120, 80, 190, 255]);
    const customRibbon = solid(12, 16, [245, 80, 120, 255]);
    const layers: PsdWriteLayer[] = [
      { image: solid(120, 120, [255, 255, 255, 255]), left: 0, name: 'Reference_Guide', top: 0, visible: true },
      { image: solid(60, 76, [45, 38, 82, 255]), left: 30, name: 'Hair_Back', top: 8 },
      { image: solid(36, 52, [190, 45, 55, 255]), left: 42, name: 'Body_Torso', top: 38 },
      { image: solid(14, 42, [190, 45, 55, 255]), left: 30, name: 'Arm_L', top: 44 },
      { image: solid(14, 42, [190, 45, 55, 255]), left: 76, name: 'Arm_R', top: 44 },
      { image: solid(32, 32, [252, 224, 210, 255]), left: 44, name: 'Face_Base', top: 12 },
      { blendMode: 'multiply', clipping: true, image: solid(26, 8, [160, 130, 150, 120]), left: 47, name: 'Shadow_Hair_Face', top: 13 },
      { image: solid(10, 8, [252, 252, 255, 255]), left: 46, name: 'Eye_L_Sclera', top: 24 },
      { clipping: true, image: solid(6, 6, [60, 120, 230, 255]), left: 48, name: 'Eye_L_Iris', top: 25 },
      { blendMode: 'add', clipping: true, image: solid(3, 3, [255, 255, 255, 255]), left: 50, name: 'Eye_L_Highlight', top: 26 },
      { image: solid(10, 8, [252, 252, 255, 255]), left: 64, name: 'Eye_R_Sclera', top: 24 },
      { clipping: true, image: solid(6, 6, [60, 120, 230, 255]), left: 66, name: 'Eye_R_Iris', top: 25 },
      { image: solid(8, 3, [60, 45, 70, 255]), left: 47, name: 'Brow_L', top: 20 },
      { image: solid(8, 3, [60, 45, 70, 255]), left: 65, name: 'Brow_R', top: 20 },
      { image: solid(8, 4, [210, 100, 110, 255]), left: 56, name: 'Mouth_Closed', top: 36 },
      { image: solid(8, 6, [185, 65, 85, 255]), left: 56, name: 'Mouth_Open', top: 35, visible: false },
      { image: solid(10, 3, [40, 30, 50, 255]), left: 46, name: 'Eye_L_Closed', top: 27, visible: false },
      { dividerType: 3, image: empty, left: 0, name: '</Layer group>', top: 0 },
      { image: repaintedHair, left: 34, name: 'Hair_Front', top: 8 },
      { image: customRibbon, left: 32, name: 'Ribbon_Side_New', top: 18 },
      { image: solid(28, 12, [220, 190, 90, 255]), left: 46, name: 'Acc_Headwear', top: 4 },
      { dividerType: 1, image: empty, left: 0, name: 'Hair_Front', top: 0 },
      { image: solid(40, 40, [0, 0, 0, 255]), left: 10, name: 'Draft_Sketch', top: 10, visible: false },
    ];
    const psdBytes = writePsd({ height: 120, layers, width: 120 });

    const synced = syncRefinedPsd(psdBytes, {
      existing: { canvas, layout: layout120, parts },
    });

    expect(synced.summary.updatedLayers).toContain('front_hair');
    expect(synced.summary.addedLayers).toEqual(['ribbon_side_new']);
    expect(synced.summary.removedLayers).toEqual([]);
    expect(synced.summary.skippedHiddenLayers).toEqual(['Draft_Sketch']);

    // Repainted front_hair pixels must stay 100% bit-exact (default autoHeal: false)
    const hair = synced.parts.find((p) => p.id === 'front_hair')!;
    expect([...hair.image.data.slice(0, 4)]).toEqual([120, 80, 190, 255]);

    // Brand-new artist layer placed in Hair_Front folder inherits group='hair' and head=true
    const ribbon = synced.parts.find((p) => p.id === 'ribbon_side_new')!;
    expect(ribbon.group).toBe('hair');
    expect(ribbon.head).toBe(true);

    // Builds a working Live2D rig cleanly
    const rig = buildRig(synced.parts, synced.layout, synced.canvas);
    expect(rig.parts.some((rp) => rp.id === 'ribbon_side_new' && rp.head)).toBe(true);
    expect(rig.deformers.some((d) => d.type === 'mouthVariant' && d.kind === 'open')).toBe(true);
  });

  it('round-trips Chinese display-label PSDs without dropping hidden dynamic expression variants', () => {
    const parts = makeCharacterParts();
    const canvas = { height: 120, width: 120 };
    const refGuide = solid(120, 120, [240, 235, 245, 255]);

    const psdBytes = buildPartsPsd(parts, canvas, {
      folderScheme: 'cubism',
      hideDynamicVariants: true,
      naming: 'label',
      referenceGuide: refGuide,
    });

    const assembled = assemblePsdLayers(readPsd(psdBytes));
    const ids = assembled.parts.map((p) => p.id);
    expect(assembled.referenceGuide).toBeDefined();
    expect(ids).toContain('face');
    expect(ids).toContain('front_hair');
    expect(ids).toContain('eye_l_closed');
    expect(ids).toContain('mouth_open');
    expect(ids.length).toBe(parts.length);
  });

  it('round-trips full 43-layer moon-pianist-ultra Cubism 5 PSD at S (100/100) with zero lost layers or expressions', () => {
    const dir = join('public/sample', 'moon-pianist-ultra');
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    const entries = (manifest.parts as { file: string }[])
      .filter((m) => existsSync(join(dir, m.file)))
      .map((m) => {
        const png = PNG.sync.read(readFileSync(join(dir, m.file)));
        return { name: m.file, image: { data: new Uint8ClampedArray(png.data), height: png.height, width: png.width } };
      });
    const assembled = assembleLayered(entries, manifest);
    const layout = assembled.layout ?? layoutFromParts(assembled.parts, assembled.canvas);
    const healed = autoHealProductionQA(assembled.parts, layout, assembled.canvas);
    expect(healed.after.grade).toBe('S');
    expect(healed.after.overall).toBe(100);

    const psdBytes = buildPartsPsd(healed.parts, assembled.canvas, {
      folderScheme: 'cubism',
      hideDynamicVariants: true,
      naming: 'cubism',
    });

    const synced = syncRefinedPsd(psdBytes, {
      existing: { canvas: assembled.canvas, layout, parts: healed.parts },
    });

    expect(synced.parts.length).toBe(healed.parts.length);
    expect(synced.summary.addedLayers).toEqual([]);
    expect(synced.summary.removedLayers).toEqual([]);
    expect(synced.summary.expressionVariants).toBe(12);
    expect(synced.summary.qaAfter.grade).toBe('S');
    expect(synced.summary.qaAfter.overall).toBe(100);

    const rig = buildRig(synced.parts, synced.layout, synced.canvas);
    expect(rig.parts.length).toBe(healed.parts.length);
  }, 30_000);
});
