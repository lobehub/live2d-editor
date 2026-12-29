import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';

import {
  compositeRestPartsRaw,
  computeFidelityDiff,
  fidelityDiffToCompositeQA,
} from '../src/core/fidelityDiff.ts';
import { createImage } from '../src/core/image.ts';
import { evaluateMotionStressQA } from '../src/core/motionStressQA.ts';
import { autoHealProductionQA, solveJointPivotFromContact } from '../src/core/qaAutoHeal.ts';
import type { Layout, Part, RawImage } from '../src/core/types.ts';
import { assembleLayered, layoutFromParts } from '../src/core/zip.ts';

function solid(w: number, h: number, rgba: [number, number, number, number]): RawImage {
  const img = createImage(w, h);
  for (let i = 0; i < w * h; i++) img.data.set(rgba, i * 4);
  return img;
}

const layout200: Layout = {
  axisX: 100,
  bounds: { h: 180, w: 120, x: 40, y: 10 },
  eyeL: { h: 12, w: 16, x: 74, y: 42 },
  eyeR: { h: 12, w: 16, x: 110, y: 42 },
  face: { h: 52, w: 52, x: 74, y: 20 },
  mouth: { h: 6, w: 12, x: 94, y: 56 },
  neckY: 72,
};

function loadSampleParts(sampleId: string) {
  const dir = join(process.cwd(), 'public', 'sample', sampleId);
  const manifestPath = join(dir, 'manifest.json');
  if (!existsSync(manifestPath)) return null;
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const entries = (manifest.parts as { file: string }[]).map((p) => {
    const buf = readFileSync(join(dir, p.file));
    const png = PNG.sync.read(buf);
    return {
      image: { data: new Uint8ClampedArray(png.data), height: png.height, width: png.width },
      name: p.file,
    };
  });
  const res = assembleLayered(entries, manifest);
  const layout = res.layout ?? layoutFromParts(res.parts, res.canvas);
  return { canvas: res.canvas, layout, parts: res.parts };
}

describe('M5 Dynamic-Crack Pivot Auto-Heal & Pixel Fidelity Diff Inspector', () => {
  it('solves anatomical shoulder pivot from arm-torso contact on a raised arm and closes dynamic shoulder crack', () => {
    // Raised left arm: hand is up at y=30, shoulder overlaps body at y=74..86, x=66..76
    const body: Part = { group: 'body', head: false, id: 'body', image: solid(60, 90, [180, 60, 70, 255]), name: 'Body', x: 70, y: 60, z: 3 };
    const raisedArm: Part = {
      group: 'body',
      head: false,
      id: 'arm_l',
      image: solid(22, 60, [180, 60, 70, 255]),
      name: 'Left Arm',
      // Misplaced pivot way up at the raised hand (far from shoulder!)
      pivot: { x: 64, y: 32 },
      x: 54,
      y: 28,
      z: 4,
    };
    const face: Part = { group: 'head', head: true, id: 'face', image: solid(52, 52, [252, 224, 210, 255]), name: 'Face', x: 74, y: 20, z: 7 };
    const eyeLSclera: Part = { group: 'face', head: true, id: 'eye_l_sclera', image: solid(16, 12, [252, 252, 255, 255]), name: 'Eye L Sclera', x: 78, y: 40, z: 9 };
    const eyeLIris: Part = { clippingId: 'eye_l_sclera', group: 'face', head: true, id: 'eye_l_iris', image: solid(10, 10, [60, 120, 230, 255]), name: 'Eye L Iris', x: 81, y: 41, z: 9.1 };
    const eyeRSclera: Part = { group: 'face', head: true, id: 'eye_r_sclera', image: solid(16, 12, [252, 252, 255, 255]), name: 'Eye R Sclera', x: 106, y: 40, z: 9 };
    const eyeRIris: Part = { clippingId: 'eye_r_sclera', group: 'face', head: true, id: 'eye_r_iris', image: solid(10, 10, [60, 120, 230, 255]), name: 'Eye R Iris', x: 109, y: 41, z: 9.1 };
    const browL: Part = { group: 'face', head: true, id: 'brow_l', image: solid(14, 4, [60, 45, 70, 255]), name: 'Brow L', x: 79, y: 33, z: 9.6 };
    const browR: Part = { group: 'face', head: true, id: 'brow_r', image: solid(14, 4, [60, 45, 70, 255]), name: 'Brow R', x: 107, y: 33, z: 9.6 };
    const mouth: Part = { group: 'face', head: true, id: 'mouth', image: solid(12, 6, [210, 100, 110, 255]), name: 'Mouth', x: 94, y: 56, z: 9.4 };
    const frontHair: Part = { group: 'hair', head: true, id: 'front_hair', image: solid(84, 34, [60, 50, 105, 255]), name: 'Front Hair', x: 58, y: 12, z: 11 };

    // Contact solver should land cleanly in the real overlap box x=[70..75], y=[60..87]
    const solved = solveJointPivotFromContact(raisedArm, [body]);
    expect(solved).not.toBeNull();
    expect(solved!.x).toBeGreaterThanOrEqual(70);
    expect(solved!.x).toBeLessThanOrEqual(76);
    expect(solved!.y).toBeGreaterThanOrEqual(60);
    expect(solved!.y).toBeLessThanOrEqual(88);

    const parts = [body, raisedArm, face, eyeLSclera, eyeLIris, eyeRSclera, eyeRIris, browL, browR, mouth, frontHair];
    const beforeMotion = evaluateMotionStressQA(parts, layout200, { height: 200, width: 200 });
    expect(beforeMotion.failedChecks.some((c) => c.kind === 'shoulder_crack' && c.childId === 'arm_l')).toBe(true);

    const healed = autoHealProductionQA(parts, layout200, { height: 200, width: 200 });
    expect(healed.actions.some((a) => a.kind === 'reanchor_joint_pivot' && a.partIds.includes('arm_l'))).toBe(true);
    expect(healed.motionAfter?.failedChecks.some((c) => c.kind === 'shoulder_crack')).toBe(false);
    expect(healed.motionAfter?.score).toBe(100);
    expect(healed.improved).toBe(true);
  });

  it('computes bit-exact composite fidelity, detects missing holes & color drift, and maps hotspots to owning layers', () => {
    const face: Part = { group: 'head', head: true, id: 'face', image: solid(60, 60, [250, 220, 200, 255]), name: 'Face', x: 30, y: 20, z: 7 };
    const hair: Part = { group: 'hair', head: true, id: 'front_hair', image: solid(70, 28, [60, 50, 120, 255]), name: 'Front Hair', x: 25, y: 10, z: 11 };
    const parts = [face, hair];
    const canvas = { height: 120, width: 120 };

    // 1. Exact match against clean composite
    const source = compositeRestPartsRaw(parts, canvas);
    const exact = computeFidelityDiff(source, parts, canvas, { previewMaxSide: 0 });
    expect(exact.identical).toBe(true);
    expect(exact.psnr).toBe(99);
    expect(exact.fgIoU).toBe(1);
    expect(exact.holeRatio).toBe(0);
    expect(exact.hotspots).toEqual([]);
    expect(exact.passed).toBe(true);

    // 2. Introduce a color drift + missing hole on front_hair
    const driftedHairImg = solid(70, 28, [180, 90, 90, 255]); // strong RGB shift
    // Punch a 14x14 transparent hole in the center of driftedHairImg (outside face overlap -> y=10..20)
    for (let y = 0; y < 10; y++) {
      for (let x = 20; x < 50; x++) {
        driftedHairImg.data[(y * 70 + x) * 4 + 3] = 0;
      }
    }
    const drifted = computeFidelityDiff(source, [face, { ...hair, image: driftedHairImg }], canvas, { previewMaxSide: 0 });
    expect(drifted.identical).toBe(false);
    expect(drifted.psnr).toBeLessThan(30);
    expect(drifted.holeRatio).toBeGreaterThan(0.03);
    expect(drifted.changedPixelRatio).toBeGreaterThan(0.2);
    expect(drifted.hotspots.length).toBeGreaterThan(0);
    expect(drifted.hotspots.some((h) => h.partIds.includes('front_hair'))).toBe(true);

    // Heatmap should paint vivid cyan on a missing hole pixel (x=25+30=55, y=10+4=14)
    const holeOff = (14 * 120 + 55) * 4;
    expect(drifted.heatmap.data[holeOff + 2]).toBeGreaterThan(200);
    expect(drifted.heatmap.data[holeOff + 3]).toBeGreaterThan(200);

    const qa = fidelityDiffToCompositeQA(drifted);
    expect(qa.passed).toBe(false);
    expect(qa.flaggedLayers).toContain('front_hair');

    // 3. Downsampled preview (e.g. 360px on a 1000x1000 canvas with non-integer offset) must have ZERO phase shift
    const hiCanvas = { height: 1000, width: 1000 };
    const hiParts: Part[] = [
      { group: 'head', head: true, id: 'face', image: solid(303, 307, [250, 220, 200, 255]), name: 'Face', x: 347, y: 183, z: 7 },
      { group: 'hair', head: true, id: 'front_hair', image: solid(351, 149, [55, 45, 115, 255]), name: 'Front Hair', x: 323, y: 129, z: 11 },
    ];
    const hiSrc = compositeRestPartsRaw(hiParts, hiCanvas);
    const hiDown = computeFidelityDiff(hiSrc, hiParts, hiCanvas, { previewMaxSide: 360 });
    expect(hiDown.identical).toBe(true);
    expect(hiDown.psnr).toBe(99);
    expect(hiDown.fgIoU).toBe(1);
    expect(hiDown.changedPixelRatio).toBe(0);
  });

  it(
    'heals ALL 4 flagship built-in ultra samples (including field-reporter-ultra) to Static S 100 & Motion S 100 (8/8)',
    { timeout: 60000 },
    () => {
      for (const sampleId of ['moon-pianist-ultra', 'blue-fan-ultra', 'field-reporter-ultra', 'sleepy-fox-ultra']) {
        const loaded = loadSampleParts(sampleId);
        if (!loaded) continue;
        const res = autoHealProductionQA(loaded.parts, loaded.layout, loaded.canvas);
        expect(res.after.grade).toBe('S');
        expect(res.after.overall).toBe(100);
        expect(res.motionAfter?.grade).toBe('S');
        expect(res.motionAfter?.score).toBe(100);
        expect(res.motionAfter?.failedChecks).toEqual([]);
      }
    },
  );
});
