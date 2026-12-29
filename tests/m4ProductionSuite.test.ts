import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';

import { EXPRESSIONS } from '../src/core/controller.ts';
import {
  buildCubism5Bundle,
  buildCubismCdi3,
  buildCubismExpressions,
  buildCubismPhysics3,
  type CubismCdi3,
  type CubismExp3,
  type CubismPhysics3,
} from '../src/core/cubismBundle.ts';
import { createImage } from '../src/core/image.ts';
import { updatePartProps } from '../src/core/layerEdit.ts';
import { evaluateMotionStressQA, MOTION_STRESS_POSES } from '../src/core/motionStressQA.ts';
import { PARAMS } from '../src/core/params.ts';
import { assemblePsdLayers, readPsd } from '../src/core/psd.ts';
import { autoHealProductionQA } from '../src/core/qaAutoHeal.ts';
import { buildRig } from '../src/core/rig.ts';
import type { Layout, Part, RawImage } from '../src/core/types.ts';
import { assembleLayered, layoutFromParts, makeManifest } from '../src/core/zip.ts';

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

function makeCleanRigParts(): Part[] {
  return [
    { group: 'hair', head: true, id: 'back_hair', image: solid(96, 120, [50, 42, 92, 255]), name: 'Back Hair', x: 52, y: 14, z: 1 },
    // Body overlaps cleanly 14px behind lower face (y=58..72) so extreme pitch-up & turn never crack
    { group: 'body', head: false, id: 'body', image: solid(60, 86, [185, 50, 60, 255]), name: 'Body', x: 70, y: 58, z: 3 },
    // Arms overlap cleanly into torso shoulder zone
    { group: 'body', head: false, id: 'arm_l', image: solid(22, 64, [185, 50, 60, 255]), name: 'Left Arm', pivot: { x: 74, y: 74 }, x: 56, y: 68, z: 4 },
    { group: 'body', head: false, id: 'arm_r', image: solid(22, 64, [185, 50, 60, 255]), name: 'Right Arm', pivot: { x: 126, y: 74 }, x: 122, y: 68, z: 4 },
    // Legs overlap cleanly behind skirt
    { group: 'body', head: false, id: 'leg_l', image: solid(20, 64, [240, 210, 195, 255]), name: 'Left Leg', pivot: { x: 86, y: 132 }, x: 76, y: 126, z: 2.5 },
    { group: 'body', head: false, id: 'leg_r', image: solid(20, 64, [240, 210, 195, 255]), name: 'Right Leg', pivot: { x: 114, y: 132 }, x: 104, y: 126, z: 2.5 },
    { group: 'body', head: false, id: 'skirt', image: solid(76, 36, [70, 65, 130, 255]), name: 'Skirt', x: 62, y: 118, z: 3.5 },
    { group: 'head', head: true, id: 'face', image: solid(52, 52, [252, 224, 210, 255]), name: 'Face', x: 74, y: 20, z: 7 },
    { group: 'face', head: true, id: 'eye_l_sclera', image: solid(16, 12, [252, 252, 255, 255]), name: 'Eye L Sclera', x: 78, y: 40, z: 9 },
    { clippingId: 'eye_l_sclera', group: 'face', head: true, id: 'eye_l_iris', image: solid(10, 10, [60, 120, 230, 255]), name: 'Eye L Iris', x: 81, y: 41, z: 9.1 },
    { group: 'face', head: true, id: 'eye_r_sclera', image: solid(16, 12, [252, 252, 255, 255]), name: 'Eye R Sclera', x: 106, y: 40, z: 9 },
    { clippingId: 'eye_r_sclera', group: 'face', head: true, id: 'eye_r_iris', image: solid(10, 10, [60, 120, 230, 255]), name: 'Eye R Iris', x: 109, y: 41, z: 9.1 },
    { group: 'face', head: true, id: 'brow_l', image: solid(14, 4, [60, 45, 70, 255]), name: 'Brow L', x: 79, y: 33, z: 9.6 },
    { group: 'face', head: true, id: 'brow_r', image: solid(14, 4, [60, 45, 70, 255]), name: 'Brow R', x: 107, y: 33, z: 9.6 },
    { group: 'face', head: true, id: 'mouth', image: solid(12, 6, [210, 100, 110, 255]), name: 'Mouth', x: 94, y: 56, z: 9.4 },
    { group: 'face', head: true, id: 'mouth_open', image: solid(12, 10, [185, 65, 85, 255]), name: 'Mouth Open', x: 94, y: 55, z: 9.5 },
    { group: 'face', head: true, id: 'eye_l_closed', image: solid(16, 4, [40, 30, 50, 255]), name: 'Eye L Closed', x: 78, y: 44, z: 10 },
    { group: 'hair', head: true, id: 'hair_side_l', image: solid(16, 56, [60, 50, 105, 255]), name: 'Side Hair L', x: 62, y: 24, z: 10.5 },
    { group: 'hair', head: true, id: 'hair_side_r', image: solid(16, 56, [60, 50, 105, 255]), name: 'Side Hair R', x: 122, y: 24, z: 10.5 },
    { group: 'hair', head: true, id: 'front_hair', image: solid(84, 34, [60, 50, 105, 255]), name: 'Front Hair', x: 58, y: 12, z: 11 },
  ];
}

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

describe('M4 Dynamic 8-Pose Motion Stress Test, Layer Rigging & Cubism 5 Delivery Kit', () => {
  it('passes all 8 extreme motion stress poses cleanly on a properly overlapped rig', () => {
    const parts = makeCleanRigParts();
    const report = evaluateMotionStressQA(parts, layout200, { height: 200, width: 200 });
    expect(report.poses).toHaveLength(MOTION_STRESS_POSES.length);
    expect(report.failedChecks).toEqual([]);
    expect(report.grade).toBe('S');
    expect(report.score).toBe(100);
    expect(report.passed).toBe(true);
  });

  it('detects deformed chin/neck crack under head pitch-up and shoulder/hair cracks under motion', () => {
    const broken = makeCleanRigParts().map((p) => {
      if (p.id === 'body') return { ...p, y: 74 }; // starts 2px below chin (y=72) -> opens wide on head_up / head_roll
      if (p.id === 'arm_l') return { ...p, x: 42 }; // detached from torso left edge (x=70) -> shoulder_crack
      if (p.id === 'hair_side_l') return { ...p, y: 52 }; // detached below front_hair (y=12..46) -> hair_root_detach
      return p;
    });
    const report = evaluateMotionStressQA(broken, layout200, { height: 200, width: 200 });
    const kinds = new Set(report.failedChecks.map((c) => c.kind));
    expect(kinds.has('neck_crack')).toBe(true);
    expect(kinds.has('shoulder_crack')).toBe(true);
    expect(kinds.has('hair_root_detach')).toBe(true);
    expect(report.passed).toBe(false);
    expect(report.score).toBeLessThan(85);
  });

  it('supports rigger-grade bone, parallax depth, and pivot editing + lossless manifest serialization', () => {
    const parts = makeCleanRigParts();
    const updated = updatePartProps(parts, 'front_hair', {
      depth: 1.45,
      head: false,
      pivot: { x: 100, y: 15 },
    });
    expect(updated).not.toBeNull();
    const hair = updated!.find((p) => p.id === 'front_hair')!;
    expect(hair.depth).toBe(1.45);
    expect(hair.head).toBe(false);
    expect(hair.pivot).toEqual({ x: 100, y: 15 });

    // Rig must honor the custom depth, head bone, and pivot
    const rig = buildRig(updated!, layout200, { height: 200, width: 200 });
    const rp = rig.parts.find((r) => r.id === 'front_hair')!;
    expect(rp.depth).toBe(1.45);
    expect(rp.head).toBe(false);
    expect(rp.anchor).toEqual({ x: 100, y: 15 });
    expect(rp.deformers).not.toContain('headTurn');

    // makeManifest must preserve depth, head, pivot, name, group
    const manifest = makeManifest(updated!, { height: 200, width: 200 }, layout200);
    const mp = manifest.parts.find((p) => p.id === 'front_hair')!;
    expect(mp.depth).toBe(1.45);
    expect(mp.head).toBe(false);
    expect(mp.pivot).toEqual([100, 15]);

    // Resetting fields with null returns to automatic values
    const reset = updatePartProps(updated!, 'front_hair', { depth: null, head: null, pivot: null });
    expect(reset).not.toBeNull();
    const resetHair = reset!.find((p) => p.id === 'front_hair')!;
    expect(resetHair.depth).toBeUndefined();
    expect(resetHair.head).toBeUndefined();
    expect(resetHair.pivot).toBeUndefined();
  });

  it('generates a complete, spec-valid Cubism 5 Delivery Kit (.cubism5.zip)', () => {
    const parts = makeCleanRigParts();
    const bundle = buildCubism5Bundle(parts, layout200, { height: 200, width: 200 }, {
      name: 'Moon Pianist Ultra',
    });

    expect(bundle.fileName).toBe('Moon_Pianist_Ultra.cubism5.zip');
    expect(bundle.staticQA.grade).toBe('S');
    expect(bundle.motionQA.grade).toBe('S');

    const files = unzipSync(bundle.bytes);
    expect(files['Moon_Pianist_Ultra.cubism.psd']).toBeDefined();
    expect(files['Moon_Pianist_Ultra.cdi3.json']).toBeDefined();
    expect(files['Moon_Pianist_Ultra.physics3.json']).toBeDefined();
    expect(files['qa_certificate.json']).toBeDefined();
    expect(files['README_CUBISM_HANDOFF.md']).toBeDefined();

    // Verify PSD round-trips cleanly
    const psdDoc = readPsd(files['Moon_Pianist_Ultra.cubism.psd']);
    const assembled = assemblePsdLayers(psdDoc);
    expect(assembled.parts.length).toBe(parts.length);

    // Verify .cdi3.json schema
    const cdi3 = JSON.parse(strFromU8(files['Moon_Pianist_Ultra.cdi3.json'])) as CubismCdi3;
    expect(cdi3.Version).toBe(3);
    expect(cdi3.Parameters.length).toBe(PARAMS.length);
    expect(cdi3.ParameterGroups.length).toBeGreaterThanOrEqual(5);
    expect(cdi3.Parts.length).toBe(parts.length);
    expect(cdi3.Parts.some((p) => p.Name === 'Face_Base')).toBe(true);

    // Verify .physics3.json schema
    const physics3 = JSON.parse(strFromU8(files['Moon_Pianist_Ultra.physics3.json'])) as CubismPhysics3;
    expect(physics3.Version).toBe(3);
    expect(physics3.Meta.PhysicsSettingCount).toBe(physics3.PhysicsSettings.length);
    expect(physics3.PhysicsSettings.length).toBeGreaterThan(0);
    for (const s of physics3.PhysicsSettings) {
      expect(s.Input.length).toBeGreaterThan(0);
      expect(s.Output.length).toBeGreaterThan(0);
      expect(s.Vertices.length).toBe(3);
    }

    // Verify all 14 .exp3.json expressions
    const exprIds = Object.keys(EXPRESSIONS);
    for (const eid of exprIds) {
      const raw = files[`expressions/${eid}.exp3.json`];
      expect(raw, `missing expressions/${eid}.exp3.json`).toBeDefined();
      const exp = JSON.parse(strFromU8(raw)) as CubismExp3;
      expect(exp.Type).toBe('Live2D Expression');
      expect(exp.Parameters.length).toBeGreaterThan(0);
    }

    // Verify QA certificate includes both static & dynamic reports and layer inventory
    const cert = JSON.parse(strFromU8(files['qa_certificate.json']));
    expect(cert.staticQA.grade).toBe('S');
    expect(cert.motionStressQA.grade).toBe('S');
    expect(cert.layerInventory.length).toBe(parts.length);

    // Verify helper generators individually
    expect(buildCubismCdi3(parts).Version).toBe(3);
    expect(buildCubismPhysics3(buildRig(parts, layout200, { height: 200, width: 200 }).physics).Version).toBe(3);
    expect(Object.keys(buildCubismExpressions())).toHaveLength(exprIds.length);
  });

  it(
    'passes 8-pose motion stress QA across built-in ultra sample models after auto-heal',
    { timeout: 30000 },
    () => {
      for (const sampleId of ['moon-pianist-ultra', 'blue-fan-ultra', 'field-reporter-ultra', 'sleepy-fox-ultra']) {
        const loaded = loadSampleParts(sampleId);
        if (!loaded) continue;
        const healed = autoHealProductionQA(loaded.parts, loaded.layout, loaded.canvas);
        const t0 = performance.now();
        const motion = evaluateMotionStressQA(healed.parts, loaded.layout, loaded.canvas);
        const elapsedMs = performance.now() - t0;
        expect(motion.poses).toHaveLength(8);
        expect(elapsedMs).toBeLessThan(1500);
        expect(motion.score).toBeGreaterThanOrEqual(80);
      }
    },
  );
});
