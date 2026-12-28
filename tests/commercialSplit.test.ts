import { describe, expect, it } from 'vitest';
import {
  alignMouthVariantsToLips,
  applyCommercialStage2,
  deriveExpressionFxLayers,
  hasExpressionFx,
  subdivideArticulatedArms,
  subdivideArticulatedLegs,
  subdivideCommercialEyes,
  subdivideCommercialMouth,
  subdivideFineHairStrands,
  subdivideLayeredSkirt,
  toggleExpressionFx,
} from '../src/core/commercialSplit.ts';
import { foldSkippedParts } from '../src/core/hybridSplit.ts';
import { EXPRESSIONS } from '../src/core/controller.ts';
import { deformPart, makeCtx } from '../src/core/deform.ts';
import { createImage } from '../src/core/image.ts';
import { defaultValues } from '../src/core/params.ts';
import { buildPartsPsd, readPsd } from '../src/core/psd.ts';
import { buildRig } from '../src/core/rig.ts';
import { evaluateCompositeQA, isDynamicVariantId } from '../src/core/splitRefine.ts';
import type { Layout, Part, RawImage } from '../src/core/types.ts';
import { partAlpha, visibility } from '../src/core/variants.ts';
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

const LAYOUT: Layout = {
  axisX: 160,
  bounds: { h: 420, w: 220, x: 50, y: 20 },
  eyeL: { h: 24, w: 28, x: 118, y: 102 },
  eyeR: { h: 24, w: 28, x: 174, y: 102 },
  face: { h: 110, w: 104, x: 108, y: 54 },
  mouth: { h: 10, w: 24, x: 148, y: 144 },
  neckY: 168,
};

describe('Stage 2 Commercial Recursive Subdivision', () => {
  it('subdivideCommercialEyes derives clipped shadow, pupil, lower catchlight, and splits lashes into upper/lower/crease', () => {
    const W = 320;
    const H = 460;
    const source = createImage(W, H);
    fillRect(source, 0, 0, W, H, [255, 255, 255, 255]);

    const makeIris = () => {
      const img = solid(24, 22, [75, 105, 195, 255]);
      // Dark central pupil core
      fillRect(img, 8, 7, 8, 8, [18, 22, 42, 255]);
      // Bright lower ambient rim reflection
      fillRect(img, 6, 15, 12, 5, [225, 238, 255, 255]);
      return img;
    };
    const makeLashes = () => {
      const img = createImage(32, 34);
      fillRect(img, 4, 0, 24, 3, [55, 40, 48, 255]); // eyelid crease well above upper lash
      fillRect(img, 1, 7, 30, 6, [30, 24, 34, 255]); // upper lash line
      fillRect(img, 4, 28, 24, 4, [45, 36, 44, 255]); // lower lash line
      return img;
    };

    const irisL = makeIris();
    const irisR = makeIris();
    // Copy bright lower rim onto source so sub-highlight extraction sees it
    fillRect(source, 126, 118, 12, 5, [225, 238, 255, 255]);
    fillRect(source, 182, 118, 12, 5, [225, 238, 255, 255]);

    const parts: Part[] = [
      { id: 'eye_l_sclera', name: 'L Sclera', group: 'face', head: true, image: solid(28, 24, [255, 255, 255, 255]), x: 118, y: 102, z: 9 },
      { id: 'eye_l_iris', name: 'L Iris', group: 'face', head: true, image: irisL, x: 120, y: 103, z: 9.1 },
      { id: 'eye_l_lashes', name: 'L Lashes', group: 'face', head: true, image: makeLashes(), x: 116, y: 94, z: 9.4 },
      { id: 'eye_r_sclera', name: 'R Sclera', group: 'face', head: true, image: solid(28, 24, [255, 255, 255, 255]), x: 174, y: 102, z: 9 },
      { id: 'eye_r_iris', name: 'R Iris', group: 'face', head: true, image: irisR, x: 176, y: 103, z: 9.1 },
      { id: 'eye_r_lashes', name: 'R Lashes', group: 'face', head: true, image: makeLashes(), x: 172, y: 94, z: 9.4 },
    ];

    const res = subdivideCommercialEyes(parts, LAYOUT, source);
    expect(res.addedIds).toEqual(
      expect.arrayContaining([
        'eye_l_lashes_upper',
        'eye_l_lashes_lower',
        'eye_l_eyelid_crease',
        'eye_l_shadow',
        'eye_l_pupil',
        'eye_l_highlight_sub',
        'eye_r_shadow',
        'eye_r_pupil',
        'eye_r_highlight_sub',
      ]),
    );

    const shadow = res.parts.find((p) => p.id === 'eye_l_shadow')!;
    const pupil = res.parts.find((p) => p.id === 'eye_l_pupil')!;
    const subHl = res.parts.find((p) => p.id === 'eye_l_highlight_sub')!;
    expect(shadow.clippingId).toBe('eye_l_sclera');
    expect(shadow.blendMode).toBe('multiply');
    expect(pupil.clippingId).toBe('eye_l_sclera');
    expect(subHl.blendMode).toBe('add');
    expect(subHl.clippingId).toBe('eye_l_sclera');

    // Rig assigns lower-lid anchoring to lower lashes and deeper gaze gain to pupil
    const rig = buildRig(res.parts, LAYOUT, { width: W, height: H });
    const pupilDef = rig.deformers.find((d) => d.id === 'eye_eye_l_pupil');
    const lowerDef = rig.deformers.find((d) => d.id === 'eye_eye_l_lashes_lower');
    expect(pupilDef?.type === 'eyeOpen' && pupilDef.gazeGain).toBeGreaterThan(1);
    expect(lowerDef?.type === 'eyeOpen' && lowerDef.lidRole).toBe('lower');

    const plan = planPasses(rig.parts);
    expect(plan.clipTo.get('eye_l_pupil')).toBe(1);
    expect(plan.clipTo.get('eye_l_shadow')).toBe(1);
    expect(plan.clipTo.get('eye_l_highlight_sub')).toBe(1);
  });

  it('subdivideCommercialMouth splits upper/lower lips and builds clipped cavity, teeth, and tongue for continuous speech', () => {
    const parts: Part[] = [
      { id: 'face', name: 'Face', group: 'head', head: true, image: solid(104, 110, [248, 224, 210, 255]), x: 108, y: 54, z: 7 },
      { id: 'mouth', name: 'Mouth', group: 'face', head: true, image: solid(24, 10, [195, 92, 106, 255]), x: 148, y: 144, z: 9 },
    ];

    const res = subdivideCommercialMouth(parts, LAYOUT);
    expect(res.addedIds).toEqual(
      expect.arrayContaining(['mouth_lip_upper', 'mouth_lip_lower', 'mouth_cavity', 'mouth_teeth_upper', 'mouth_teeth_lower', 'mouth_tongue']),
    );

    const teethU = res.parts.find((p) => p.id === 'mouth_teeth_upper')!;
    const teethL = res.parts.find((p) => p.id === 'mouth_teeth_lower')!;
    const tongue = res.parts.find((p) => p.id === 'mouth_tongue')!;
    expect(teethU.clippingId).toBe('mouth_cavity');
    expect(teethL.clippingId).toBe('mouth_cavity');
    expect(tongue.clippingId).toBe('mouth_cavity');

    // Interior mouth layers are hidden at rest (ParamMouthOpenY=0) and reveal smoothly as mouth opens
    const ids = new Set(res.parts.map((p) => p.id));
    const closedV = { ...defaultValues(), ParamMouthOpenY: 0 };
    const closedVis = visibility(closedV, ids);
    expect(partAlpha('mouth_cavity', closedV, closedVis)).toBe(0);
    expect(partAlpha('mouth_teeth_upper', closedV, closedVis)).toBe(0);
    expect(partAlpha('mouth_tongue', closedV, closedVis)).toBe(0);
    expect(partAlpha('mouth_lip_upper', closedV, closedVis)).toBe(1);
    expect(partAlpha('mouth_lip_lower', closedV, closedVis)).toBe(1);

    const openV = { ...defaultValues(), ParamMouthOpenY: 0.85 };
    const openVis = visibility(openV, ids);
    expect(partAlpha('mouth_cavity', openV, openVis)).toBe(1);
    expect(partAlpha('mouth_teeth_upper', openV, openVis)).toBeGreaterThan(0.9);
    expect(partAlpha('mouth_teeth_lower', openV, openVis)).toBeGreaterThan(0.9);
    expect(partAlpha('mouth_tongue', openV, openVis)).toBeGreaterThan(0.9);
    // Upper and lower lips physically separate vertically when ParamMouthOpenY rises
    const rig = buildRig(res.parts, LAYOUT, { width: 320, height: 460 });
    const upPart = rig.parts.find((p) => p.id === 'mouth_lip_upper')!;
    const loPart = rig.parts.find((p) => p.id === 'mouth_lip_lower')!;
    const meanY = (arr: Float32Array) => {
      let s = 0;
      for (let i = 1; i < arr.length; i += 2) s += arr[i];
      return s / (arr.length / 2);
    };
    const gapClosed = meanY(deformPart(makeCtx(rig, closedV), loPart)) - meanY(deformPart(makeCtx(rig, closedV), upPart));
    const gapOpen = meanY(deformPart(makeCtx(rig, openV), loPart)) - meanY(deformPart(makeCtx(rig, openV), upPart));
    expect(gapOpen).toBeGreaterThan(gapClosed + 6);
  });

  it('subdivideArticulatedArms segments arms into upper, forearm, and hand with hierarchical elbow & wrist bending', () => {
    const armLImg = solid(34, 130, [215, 220, 238, 255]);
    const armRImg = solid(34, 130, [215, 220, 238, 255]);
    const parts: Part[] = [
      { id: 'body', name: 'Body', group: 'body', head: false, image: solid(90, 180, [70, 80, 120, 255]), x: 115, y: 170, z: 3 },
      { id: 'arm_l', name: 'Left Arm', group: 'body', head: false, image: armLImg, x: 80, y: 175, z: 4.5, pivot: { x: 110, y: 185 } },
      { id: 'arm_r', name: 'Right Arm', group: 'body', head: false, image: armRImg, x: 206, y: 175, z: 4.5, pivot: { x: 210, y: 185 } },
    ];

    const res = subdivideArticulatedArms(parts, LAYOUT);
    expect(res.addedIds).toEqual(
      expect.arrayContaining(['arm_l_upper', 'arm_l_forearm', 'arm_l_hand', 'arm_r_upper', 'arm_r_forearm', 'arm_r_hand']),
    );
    expect(res.parts.some((p) => p.id === 'arm_l')).toBe(false);

    const forearmL = res.parts.find((p) => p.id === 'arm_l_forearm')!;
    const handL = res.parts.find((p) => p.id === 'arm_l_hand')!;
    expect(forearmL.parentId).toBe('arm_l_upper');
    expect(handL.parentId).toBe('arm_l_forearm');
    expect(forearmL.pivot).toBeDefined();
    expect(handL.pivot).toBeDefined();

    // Rig wires hierarchical shoulder -> elbow -> wrist deformers and lagged forearm physics
    const rig = buildRig(res.parts, LAYOUT, { width: 320, height: 460 });
    expect(rig.physics.some((p) => p.id === 'arm_forearm' && p.parent === 'arm')).toBe(true);
    const rigUpper = rig.parts.find((p) => p.id === 'arm_l_upper')!;
    const rigHand = rig.parts.find((p) => p.id === 'arm_l_hand')!;
    expect(rigHand.deformers.some((d) => d.startsWith('wrist_'))).toBe(true);
    expect(rigHand.deformers.some((d) => d.startsWith('elbow_'))).toBe(true);
    expect(rigHand.deformers.some((d) => d.startsWith('arm_'))).toBe(true);

    // Bending ParamArmL moves the hand strictly further than the upper arm
    const restV = { ...defaultValues(), ParamArmL: 0 };
    const bentV = { ...defaultValues(), ParamArmL: 1 };
    const disp = (rp: typeof rigUpper) => {
      const a = deformPart(makeCtx(rig, restV), rp);
      const b = deformPart(makeCtx(rig, bentV), rp);
      let maxD = 0;
      for (let i = 0; i < a.length; i += 2) maxD = Math.max(maxD, Math.hypot(b[i] - a[i], b[i + 1] - a[i + 1]));
      return maxD;
    };
    expect(disp(rigHand)).toBeGreaterThan(disp(rigUpper) * 1.4);
  });

  it('subdivideFineHairStrands splits bangs into 3 locks, side hair into tips, and back_hair_low into a 3-lock fan', () => {
    const parts: Part[] = [
      { id: 'back_hair', name: 'Back Hair', group: 'hair', head: true, image: solid(160, 140, [190, 195, 235, 255]), x: 80, y: 24, z: 1 },
      { id: 'back_hair_low', name: 'Back Hair Tips', group: 'hair', head: true, image: solid(160, 130, [190, 195, 235, 255]), x: 80, y: 155, z: 0.9 },
      { id: 'front_hair', name: 'Front Hair', group: 'hair', head: true, image: solid(120, 64, [215, 218, 248, 255]), x: 100, y: 24, z: 11 },
      { id: 'hair_side_l', name: 'Left Side Hair', group: 'hair', head: true, image: solid(36, 140, [215, 218, 248, 255]), x: 84, y: 74, z: 10.5 },
      { id: 'hair_side_r', name: 'Right Side Hair', group: 'hair', head: true, image: solid(36, 140, [215, 218, 248, 255]), x: 200, y: 74, z: 10.5 },
    ];

    const res = subdivideFineHairStrands(parts, LAYOUT);
    expect(res.addedIds).toEqual(
      expect.arrayContaining([
        'front_hair_l',
        'front_hair_r',
        'hair_side_l_low',
        'hair_side_r_low',
        'back_hair_low_l',
        'back_hair_low_r',
      ]),
    );
    // Center bangs and center back-hair tips retain canonical ids for downstream compatibility
    expect(res.parts.some((p) => p.id === 'front_hair')).toBe(true);
    expect(res.parts.some((p) => p.id === 'back_hair_low')).toBe(true);

    const rig = buildRig(res.parts, LAYOUT, { width: 320, height: 460 });
    expect(rig.physics.some((p) => p.id === 'hair_front_l')).toBe(true);
    expect(rig.physics.some((p) => p.id === 'hair_front_r')).toBe(true);
    expect(rig.physics.some((p) => p.id === 'hair_side_l_low' && p.parent === 'hair_side_l')).toBe(true);
    expect(rig.physics.some((p) => p.id === 'hair_back_low_l' && p.parent === 'hair_back')).toBe(true);
  });

  it('deriveExpressionFxLayers creates dynamic FX parts driven by expression presets and hidden in rest Cubism PSD', () => {
    const parts: Part[] = [
      { id: 'face', name: 'Face', group: 'head', head: true, image: solid(104, 110, [248, 224, 210, 255]), x: 108, y: 54, z: 7 },
    ];
    const res = deriveExpressionFxLayers(parts, LAYOUT);
    expect(res.addedIds).toEqual(
      expect.arrayContaining(['fx_tears_l', 'fx_tears_r', 'fx_sweat', 'fx_anger', 'fx_sparkle', 'fx_heart', 'fx_gloom']),
    );
    for (const id of res.addedIds) expect(isDynamicVariantId(id)).toBe(true);

    const ids = new Set(res.parts.map((p) => p.id));
    expect(partAlpha('fx_tears_l', EXPRESSIONS.normal, visibility(EXPRESSIONS.normal, ids))).toBe(0);
    expect(partAlpha('fx_tears_l', EXPRESSIONS.cry, visibility(EXPRESSIONS.cry, ids))).toBe(1);
    expect(partAlpha('fx_anger', EXPRESSIONS.angry, visibility(EXPRESSIONS.angry, ids))).toBe(1);
    expect(partAlpha('fx_sweat', EXPRESSIONS.surprised, visibility(EXPRESSIONS.surprised, ids))).toBeGreaterThan(0.5);
    expect(partAlpha('fx_heart', EXPRESSIONS.shy, visibility(EXPRESSIONS.shy, ids))).toBeGreaterThan(0.5);
    expect(partAlpha('fx_sparkle', EXPRESSIONS.laugh, visibility(EXPRESSIONS.laugh, ids))).toBeGreaterThan(0.5);
    expect(partAlpha('fx_gloom', EXPRESSIONS.sad, visibility(EXPRESSIONS.sad, ids))).toBeGreaterThan(0.5);

    // Cubism PSD hides dynamic FX layers by default and preserves gloom multiply clipping
    const psdBytes = buildPartsPsd(res.parts, { width: 320, height: 460 }, { groupFolders: true });
    const parsed = readPsd(psdBytes);
    const tearLayer = parsed.layers.find((l) => l.name === 'fx_tears_l')!;
    const gloomLayer = parsed.layers.find((l) => l.name === 'fx_gloom')!;
    expect(tearLayer.visible).toBe(false);
    expect(gloomLayer.visible).toBe(false);
    expect(gloomLayer.blendMode).toBe('multiply');
    expect(gloomLayer.clipping).toBe(true);
  });

  it('applyCommercialStage2 expands a full character rig while preserving high rest-pose composite PSNR', () => {
    const W = 320;
    const H = 460;
    const source = createImage(W, H);
    fillRect(source, 0, 0, W, H, [255, 255, 255, 255]);
    fillRect(source, 80, 24, 160, 260, [190, 195, 235, 255]); // back hair
    fillRect(source, 115, 170, 90, 180, [70, 80, 120, 255]); // body
    fillRect(source, 80, 175, 34, 130, [215, 220, 238, 255]); // arm L
    fillRect(source, 206, 175, 34, 130, [215, 220, 238, 255]); // arm R
    fillRect(source, 108, 54, 104, 110, [248, 224, 210, 255]); // face
    fillRect(source, 118, 102, 28, 24, [255, 255, 255, 255]); // eye L sclera
    fillRect(source, 120, 103, 24, 22, [75, 105, 195, 255]); // eye L iris
    fillRect(source, 128, 110, 8, 8, [18, 22, 42, 255]); // eye L pupil
    fillRect(source, 174, 102, 28, 24, [255, 255, 255, 255]); // eye R sclera
    fillRect(source, 176, 103, 24, 22, [75, 105, 195, 255]); // eye R iris
    fillRect(source, 184, 110, 8, 8, [18, 22, 42, 255]); // eye R pupil
    fillRect(source, 148, 144, 24, 10, [195, 92, 106, 255]); // mouth
    fillRect(source, 100, 24, 120, 52, [215, 218, 248, 255]); // bangs

    const makeIris = () => {
      const img = solid(24, 22, [75, 105, 195, 255]);
      fillRect(img, 8, 7, 8, 8, [18, 22, 42, 255]);
      return img;
    };

    const baseParts: Part[] = [
      { id: 'back_hair', name: 'Back Hair', group: 'hair', head: true, image: solid(160, 140, [190, 195, 235, 255]), x: 80, y: 24, z: 1 },
      { id: 'back_hair_low', name: 'Back Hair Low', group: 'hair', head: true, image: solid(160, 120, [190, 195, 235, 255]), x: 80, y: 164, z: 0.9 },
      { id: 'body', name: 'Body', group: 'body', head: false, image: solid(90, 180, [70, 80, 120, 255]), x: 115, y: 170, z: 3 },
      { id: 'arm_l', name: 'Left Arm', group: 'body', head: false, image: solid(34, 130, [215, 220, 238, 255]), x: 80, y: 175, z: 4.5, pivot: { x: 110, y: 185 } },
      { id: 'arm_r', name: 'Right Arm', group: 'body', head: false, image: solid(34, 130, [215, 220, 238, 255]), x: 206, y: 175, z: 4.5, pivot: { x: 210, y: 185 } },
      { id: 'face', name: 'Face', group: 'head', head: true, image: solid(104, 110, [248, 224, 210, 255]), x: 108, y: 54, z: 7 },
      { id: 'eye_l_sclera', name: 'L Sclera', group: 'face', head: true, image: solid(28, 24, [255, 255, 255, 255]), x: 118, y: 102, z: 9 },
      { id: 'eye_l_iris', name: 'L Iris', group: 'face', head: true, image: makeIris(), x: 120, y: 103, z: 9.1 },
      { id: 'eye_r_sclera', name: 'R Sclera', group: 'face', head: true, image: solid(28, 24, [255, 255, 255, 255]), x: 174, y: 102, z: 9 },
      { id: 'eye_r_iris', name: 'R Iris', group: 'face', head: true, image: makeIris(), x: 176, y: 103, z: 9.1 },
      { id: 'mouth', name: 'Mouth', group: 'face', head: true, image: solid(24, 10, [195, 92, 106, 255]), x: 148, y: 144, z: 9.2 },
      { id: 'front_hair', name: 'Front Hair', group: 'hair', head: true, image: solid(120, 52, [215, 218, 248, 255]), x: 100, y: 24, z: 11 },
    ];

    const res = applyCommercialStage2(baseParts, LAYOUT, source);
    expect(res.parts.length).toBeGreaterThanOrEqual(baseParts.length + 14);
    expect(res.stats.eyeParts.length).toBeGreaterThanOrEqual(4);
    expect(res.stats.mouthParts.length).toBeGreaterThanOrEqual(6);
    expect(res.stats.armParts.length).toBe(6);
    expect(res.stats.hairParts.length).toBeGreaterThanOrEqual(4);
    // Non-artwork procedural FX layers are OFF by default during splitting
    expect(res.stats.fxParts).toEqual([]);
    expect(res.parts.some((p) => p.id.startsWith('fx_'))).toBe(false);

    // Rest-pose composite QA remains nearly pixel-exact (dynamic mouth layers excluded, seams lossless)
    const qa = evaluateCompositeQA(
      res.parts.map((p) => ({
        id: p.id,
        image: p.image,
        x: p.x,
        y: p.y,
        z: p.z,
        ...(p.clippingId ? { clippingId: p.clippingId } : {}),
        ...(p.blendMode ? { blendMode: p.blendMode } : {}),
      })),
      source,
    );
    expect(qa.fgIoU).toBeGreaterThan(0.98);
    expect(qa.psnr).toBeGreaterThan(32);

    // On-demand editor FX toggle mounts and removes individual FX kinds cleanly
    expect(hasExpressionFx(res.parts, 'tear')).toBe(false);
    const withTears = toggleExpressionFx(res.parts, LAYOUT, 'tear', true);
    expect(hasExpressionFx(withTears, 'tear')).toBe(true);
    expect(withTears.some((p) => p.id === 'fx_tears_l')).toBe(true);
    expect(withTears.some((p) => p.id === 'fx_tears_r')).toBe(true);
    expect(hasExpressionFx(withTears, 'anger')).toBe(false);

    const removedTears = toggleExpressionFx(withTears, LAYOUT, 'tear', false);
    expect(hasExpressionFx(removedTears, 'tear')).toBe(false);
    expect(removedTears.length).toBe(res.parts.length);
  });

  it('foldSkippedParts merges skipped optional parts seamlessly back onto their parent layer in true Z order', () => {
    const parts: Part[] = [
      { id: 'tail', name: 'Tail', group: 'body', head: false, image: solid(50, 50, [255, 0, 0, 255]), x: 105, y: 180, z: 2.5 },
      { id: 'leg_l', name: 'Left Leg', group: 'body', head: false, image: solid(30, 80, [0, 255, 0, 255]), x: 110, y: 210, z: 2.8 },
      { id: 'body', name: 'Body', group: 'body', head: false, image: solid(60, 80, [80, 90, 120, 255]), x: 100, y: 170, z: 3 },
      { id: 'skirt', name: 'Skirt', group: 'body', head: false, image: solid(80, 60, [140, 60, 100, 255]), x: 90, y: 230, z: 4 },
      { id: 'front_hair', name: 'Front Hair', group: 'hair', head: true, image: solid(90, 50, [40, 45, 70, 255]), x: 85, y: 40, z: 11 },
      { id: 'headwear', name: 'Headwear', group: 'accessory', head: true, image: solid(70, 30, [220, 210, 230, 255]), x: 95, y: 20, z: 12 },
    ];
    const folded = foldSkippedParts(parts, new Set(['tail', 'leg_l', 'skirt', 'headwear']));
    expect(folded.map((p) => p.id)).toEqual(['body', 'front_hair']);
    const body = folded.find((p) => p.id === 'body')!;
    const hair = folded.find((p) => p.id === 'front_hair')!;
    // Merged bounds cover both parent and folded children
    expect(body.y + body.image.height).toBeGreaterThanOrEqual(290);
    expect(hair.y).toBeLessThanOrEqual(20);
    // True Z-order check: at (120, 200) body (z=3) must cover tail (z=2.5), NOT be overwritten by tail!
    const px = (x: number, y: number) => {
      const o = ((y - body.y) * body.image.width + (x - body.x)) * 4;
      return [body.image.data[o], body.image.data[o + 1], body.image.data[o + 2]];
    };
    expect(px(120, 200)).toEqual([80, 90, 120]); // body covers tail
    expect(px(120, 240)).toEqual([140, 60, 100]); // skirt (z=4) covers body (z=3) and leg_l (z=2.8)
    expect(px(120, 285)).toEqual([140, 60, 100]); // skirt covers lower leg
  });

  it('subdivideCommercialMouth derives roll from actual tilted eye parts, re-centers drifted mouth_cavity, and skips redundant procedural teeth when mouth_open exists', () => {
    // Tilted head (~26° clockwise), while heuristic layout.eyeL/eyeR are horizontal!
    const roll = (26 * Math.PI) / 180;
    const ct = Math.cos(roll);
    const st = Math.sin(roll);
    const mCx = 160;
    const mCy = 170;
    const lipImg = createImage(48, 36);
    for (let y = 0; y < 36; y++) {
      for (let x = 0; x < 48; x++) {
        const dx = x - 24;
        const dy = y - 18;
        const lu = dx * ct + dy * st;
        const lv = -dx * st + dy * ct;
        if (Math.abs(lu) <= 18 && Math.abs(lv) <= 6) {
          lipImg.data.set([205, 110, 118, 255], (y * 48 + x) * 4);
        }
      }
    }
    const levelLayout: Layout = {
      ...LAYOUT,
      eyeL: { x: 110, y: 100, w: 28, h: 20 },
      eyeR: { x: 182, y: 100, w: 28, h: 20 }, // level y=100 in layout!
      mouth: { x: mCx - 24, y: mCy - 18, w: 48, h: 36 },
    };
    const parts: Part[] = [
      { id: 'face', name: 'Face', group: 'head', head: true, image: solid(140, 150, [245, 224, 218, 255]), x: 90, y: 50, z: 7 },
      // Actual eye parts sit at a 26° tilt (y=88 vs y=126)
      { id: 'eye_l_sclera', name: 'L Sclera', group: 'face', head: true, image: solid(26, 18, [255, 255, 255, 255]), x: 106, y: 88, z: 9 },
      { id: 'eye_r_sclera', name: 'R Sclera', group: 'face', head: true, image: solid(26, 18, [255, 255, 255, 255]), x: 184, y: 126, z: 9 },
      // Drifted AI mouth_cavity sitting way up under the nose!
      { id: 'mouth_cavity', name: 'Mouth Cavity', group: 'face', head: true, image: solid(30, 18, [120, 35, 48, 255]), x: mCx + 14, y: mCy - 46, z: 8.8 },
      { id: 'mouth_lip', name: 'Lips', group: 'face', head: true, image: lipImg, x: mCx - 24, y: mCy - 18, z: 9.4 },
      { id: 'mouth_open', name: 'Mouth Open', group: 'face', head: true, image: solid(34, 22, [160, 60, 72, 255]), x: mCx - 17, y: mCy - 11, z: 10 },
    ];

    const res = subdivideCommercialMouth(parts, levelLayout);
    const up = res.parts.find((p) => p.id === 'mouth_lip_upper')!;
    const lo = res.parts.find((p) => p.id === 'mouth_lip_lower')!;
    const cav = res.parts.find((p) => p.id === 'mouth_cavity')!;
    expect(up).toBeDefined();
    expect(lo).toBeDefined();

    // Both lips span almost the full tilted mouth width (NOT sliced horizontally into left-half vs right-half!)
    expect(up.image.width).toBeGreaterThan(28);
    expect(lo.image.width).toBeGreaterThan(28);
    // Drifted mouth_cavity was re-centered onto the real lips instead of sitting up under the nose
    const cavCy = cav.y + cav.image.height / 2;
    expect(Math.abs(cavCy - mCy)).toBeLessThan(8);
    // Complete AI viseme mouth_open exists -> no dead unrotated procedural teeth/tongue stamped on top
    expect(res.parts.some((p) => p.id === 'mouth_teeth_upper')).toBe(false);
    expect(res.parts.some((p) => p.id === 'mouth_tongue')).toBe(false);
  });

  it('alignMouthVariantsToLips re-centers drifted mouth_open, mouth_smile, and mouth_cavity with its clipped children onto the real lips', () => {
    const mCx = 160;
    const mCy = 180;
    const parts: Part[] = [
      { id: 'mouth_lip_upper', name: 'Upper Lip', group: 'face', head: true, image: solid(34, 8, [210, 120, 126, 255]), x: mCx - 17, y: mCy - 6, z: 9.44 },
      { id: 'mouth_lip_lower', name: 'Lower Lip', group: 'face', head: true, image: solid(34, 8, [210, 120, 126, 255]), x: mCx - 17, y: mCy, z: 9.4 },
      // Drifted up under the nose (45px too high)
      { id: 'mouth_open', name: 'Mouth Open', group: 'face', head: true, image: solid(32, 20, [160, 50, 62, 255]), x: mCx - 4, y: mCy - 55, z: 10 },
      { id: 'mouth_smile', name: 'Mouth Smile', group: 'face', head: true, image: solid(34, 14, [200, 110, 120, 255]), x: mCx + 8, y: mCy - 48, z: 10 },
      { id: 'mouth_cavity', name: 'Mouth Cavity', group: 'face', head: true, image: solid(30, 18, [120, 35, 48, 255]), x: mCx - 2, y: mCy - 52, z: 8.8 },
      { id: 'mouth_teeth_upper', name: 'Upper Teeth', group: 'face', head: true, clippingId: 'mouth_cavity', image: solid(24, 6, [250, 248, 246, 255]), x: mCx + 1, y: mCy - 50, z: 8.85 },
    ];

    const res = alignMouthVariantsToLips(parts, LAYOUT);
    expect(res.movedIds).toEqual(expect.arrayContaining(['mouth_open', 'mouth_smile', 'mouth_cavity']));
    for (const id of ['mouth_open', 'mouth_smile', 'mouth_cavity']) {
      const p = res.parts.find((q) => q.id === id)!;
      expect(Math.abs(p.x + p.image.width / 2 - mCx)).toBeLessThan(6);
      expect(Math.abs(p.y + p.image.height / 2 - mCy)).toBeLessThan(8);
    }
    const cav = res.parts.find((q) => q.id === 'mouth_cavity')!;
    const teeth = res.parts.find((q) => q.id === 'mouth_teeth_upper')!;
    expect(teeth.y).toBe(cav.y + 2);
  });

  it('alignMouthVariantsToLips proportionally downscales oversized AI mouth_a so laughing does not look gigantic', () => {
    const mCx = 160;
    const mCy = 180;
    const parts: Part[] = [
      { id: 'face', name: 'Face', group: 'head', head: true, image: solid(104, 110, [242, 224, 226, 255]), x: 108, y: 54, z: 7 },
      { id: 'mouth_lip_upper', name: 'Upper Lip', group: 'face', head: true, image: solid(22, 6, [210, 120, 126, 255]), x: mCx - 11, y: mCy - 4, z: 9.44 },
      { id: 'mouth_lip_lower', name: 'Lower Lip', group: 'face', head: true, image: solid(22, 6, [210, 120, 126, 255]), x: mCx - 11, y: mCy, z: 9.4 },
      // Oversized mouth_a (64x52 on a 104px wide face!)
      { id: 'mouth_a', name: 'Mouth A', group: 'face', head: true, image: solid(64, 52, [145, 52, 62, 255]), x: mCx - 32, y: mCy - 26, z: 10 },
    ];
    const aligned = alignMouthVariantsToLips(parts, LAYOUT);
    expect(aligned.movedIds).toContain('mouth_a');
    const nextA = aligned.parts.find((x) => x.id === 'mouth_a')!;
    expect(nextA.image.width).toBeLessThanOrEqual(40);
    expect(nextA.image.height).toBeLessThanOrEqual(32);
  });

  it('subdivideArticulatedLegs splits full-body legs into thigh/calf/foot and half-body legs into thigh/calf with hierarchical rig joints', () => {
    // Full-body left leg (220px tall vs face.h=110 -> 3 segments) and shorter cropped right leg (96px -> 2 segments)
    const fullLeg = solid(36, 220, [238, 212, 216, 255]);
    const shortLeg = solid(36, 96, [238, 212, 216, 255]);
    const parts: Part[] = [
      { id: 'leg_l', name: 'Left Leg', group: 'body', head: false, image: fullLeg, x: 112, y: 240, z: 2.8 },
      { id: 'leg_r', name: 'Right Leg', group: 'body', head: false, image: shortLeg, x: 172, y: 240, z: 2.8 },
    ];
    const res = subdivideArticulatedLegs(parts, LAYOUT);
    expect(res.addedIds).toEqual(
      expect.arrayContaining(['leg_l_thigh', 'leg_l_calf', 'leg_l_foot', 'leg_r_thigh', 'leg_r_calf']),
    );
    expect(res.addedIds).not.toContain('leg_r_foot');

    const footL = res.parts.find((p) => p.id === 'leg_l_foot')!;
    const calfL = res.parts.find((p) => p.id === 'leg_l_calf')!;
    expect(calfL.parentId).toBe('leg_l_thigh');
    expect(footL.parentId).toBe('leg_l_calf');

    const rig = buildRig(res.parts, LAYOUT, { width: 320, height: 500 });
    const rigFoot = rig.parts.find((p) => p.id === 'leg_l_foot')!;
    expect(rigFoot.deformers.some((id) => id.startsWith('ankle_'))).toBe(true);
    expect(rigFoot.deformers.some((id) => id.startsWith('knee_'))).toBe(true);
    expect(rigFoot.deformers.some((id) => id.startsWith('leg_'))).toBe(true);
  });

  it('subdivideLayeredSkirt splits skirt into stable skirt_waist plus 3 independent swinging panels with lossless rest-pose composite', () => {
    const W = 320;
    const H = 460;
    const source = createImage(W, H);
    fillRect(source, 0, 0, W, H, [255, 255, 255, 255]);
    fillRect(source, 86, 220, 148, 110, [182, 28, 38, 255]);
    const parts: Part[] = [
      { id: 'skirt', name: 'Skirt', group: 'body', head: false, image: solid(148, 110, [182, 28, 38, 255]), x: 86, y: 220, z: 4 },
    ];
    const res = subdivideLayeredSkirt(parts, LAYOUT);
    expect(res.addedIds).toEqual(expect.arrayContaining(['skirt_waist', 'skirt_l', 'skirt_c', 'skirt_r']));
    expect(res.parts.find((p) => p.id === 'skirt_l')?.parentId).toBe('skirt_waist');

    const qa = evaluateCompositeQA(
      res.parts.map((p) => ({ id: p.id, image: p.image, x: p.x, y: p.y, z: p.z })),
      source,
    );
    expect(qa.fgIoU).toBeGreaterThan(0.99);
    expect(qa.psnr).toBeGreaterThan(38);

    const rig = buildRig(res.parts, LAYOUT, { width: W, height: H });
    const physIds = rig.physics.map((p) => p.id);
    expect(physIds).toEqual(expect.arrayContaining(['skirt_waist', 'skirt_l', 'skirt_c', 'skirt_r']));
    expect(rig.physics.find((p) => p.id === 'skirt_l')?.parent).toBe('skirt_waist');
  });

  it('subdivideFineHairStrands expands Nano Banana Fine/Ultra hair (front bangs 3-way, tall hair_tip_l/r ends, and whole back_hair fan)', () => {
    const parts: Part[] = [
      { id: 'back_hair', name: 'Back Hair', group: 'hair', head: true, image: solid(160, 240, [152, 44, 38, 255]), x: 80, y: 24, z: 1 },
      { id: 'hair_tip_l', name: 'Left Hair Tips', group: 'hair', head: true, image: solid(44, 110, [152, 44, 38, 255]), x: 64, y: 150, z: 5 },
      { id: 'hair_tip_r', name: 'Right Hair Tips', group: 'hair', head: true, image: solid(44, 110, [152, 44, 38, 255]), x: 212, y: 150, z: 5 },
      { id: 'front_hair', name: 'Front Hair', group: 'hair', head: true, image: solid(120, 52, [164, 48, 42, 255]), x: 100, y: 24, z: 11 },
    ];
    const res = subdivideFineHairStrands(parts, LAYOUT);
    expect(res.addedIds).toEqual(
      expect.arrayContaining([
        'front_hair_l',
        'front_hair_r',
        'hair_tip_l_low',
        'hair_tip_r_low',
        'back_hair_low_l',
        'back_hair_low',
        'back_hair_low_r',
      ]),
    );
    const rig = buildRig(res.parts, LAYOUT, { width: 320, height: 460 });
    expect(rig.physics.find((p) => p.id === 'hair_tip_l_low')?.parent).toBe('hair_tip_l');
  });
});
