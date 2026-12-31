import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';

import { createImage } from '../src/core/image.ts';
import { evaluateProductionQA, measurePixelOverlap } from '../src/core/productionQA.ts';
import {
  appendRepairAddendum,
  autoHealProductionQA,
  modelPartToRedrawLayerId,
  planTargetedRedraws,
} from '../src/core/qaAutoHeal.ts';
import {
  ensureEyeIrisContainedFallback,
  extendLegUnderSkirt,
  extendShoulderCapUnderTorso,
  type CompositeQAReport,
} from '../src/core/splitRefine.ts';
import type { Layout, Part, RawImage } from '../src/core/types.ts';
import { assembleLayered, layoutFromParts } from '../src/core/zip.ts';

function solidRect(w: number, h: number, rgba: [number, number, number, number] = [200, 150, 140, 255]): RawImage {
  const img = createImage(w, h);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    img.data[o] = rgba[0];
    img.data[o + 1] = rgba[1];
    img.data[o + 2] = rgba[2];
    img.data[o + 3] = rgba[3];
  }
  return img;
}

function composite(parts: readonly Part[], w: number, h: number): RawImage {
  const out = createImage(w, h);
  const sorted = [...parts].sort((a, b) => a.z - b.z);
  for (const p of sorted) {
    const ox = Math.round(p.x);
    const oy = Math.round(p.y);
    for (let y = 0; y < p.image.height; y++) {
      const gy = oy + y;
      if (gy < 0 || gy >= h) continue;
      for (let x = 0; x < p.image.width; x++) {
        const gx = ox + x;
        if (gx < 0 || gx >= w) continue;
        const so = (y * p.image.width + x) * 4;
        const sa = p.image.data[so + 3] / 255;
        if (sa <= 0) continue;
        const doff = (gy * w + gx) * 4;
        const da = out.data[doff + 3] / 255;
        const oa = sa + da * (1 - sa);
        if (oa <= 0) continue;
        out.data[doff] = Math.round((p.image.data[so] * sa + out.data[doff] * da * (1 - sa)) / oa);
        out.data[doff + 1] = Math.round((p.image.data[so + 1] * sa + out.data[doff + 1] * da * (1 - sa)) / oa);
        out.data[doff + 2] = Math.round((p.image.data[so + 2] * sa + out.data[doff + 2] * da * (1 - sa)) / oa);
        out.data[doff + 3] = Math.round(oa * 255);
      }
    }
  }
  return out;
}

const layout160: Layout = {
  axisX: 80,
  bounds: { h: 150, w: 100, x: 30, y: 5 },
  eyeL: { h: 8, w: 10, x: 64, y: 26 },
  eyeR: { h: 8, w: 10, x: 86, y: 26 },
  face: { h: 32, w: 32, x: 64, y: 12 },
  mouth: { h: 4, w: 8, x: 76, y: 36 },
  neckY: 44,
};

const part = (id: string, image: RawImage, x: number, y: number, z: number, extra: Partial<Part> = {}): Part => ({
  id,
  image,
  name: id,
  x,
  y,
  z,
  ...extra,
});

function buildCompleteCharacter(overrides: Partial<Record<string, Part>> = {}): Part[] {
  const defaults: Part[] = [
    part('back_hair', solidRect(64, 90, [50, 40, 80, 255]), 48, 8, 1),
    part('leg_l', solidRect(14, 48, [245, 215, 200, 255]), 62, 108, 2.5),
    part('leg_r', solidRect(14, 48, [245, 215, 200, 255]), 84, 108, 2.5),
    part('body', solidRect(36, 48, [180, 40, 50, 255]), 62, 42, 3),
    part('skirt', solidRect(60, 34, [195, 30, 45, 255]), 50, 80, 4),
    part('arm_l', solidRect(14, 44, [180, 40, 50, 255]), 50, 46, 2.8),
    part('arm_r', solidRect(14, 44, [180, 40, 50, 255]), 96, 46, 2.8),
    part('face', solidRect(32, 32, [250, 224, 210, 255]), 64, 12, 7),
    part('eye_l_sclera', solidRect(10, 8, [252, 252, 255, 255]), 66, 24, 9),
    part('eye_l_iris', solidRect(6, 6, [60, 120, 220, 255]), 68, 25, 9.1, { clippingId: 'eye_l_sclera' }),
    part('eye_r_sclera', solidRect(10, 8, [252, 252, 255, 255]), 84, 24, 9),
    part('eye_r_iris', solidRect(6, 6, [60, 120, 220, 255]), 86, 25, 9.1, { clippingId: 'eye_r_sclera' }),
    part('brow_l', solidRect(8, 3, [60, 45, 70, 255]), 67, 20, 9.6),
    part('brow_r', solidRect(8, 3, [60, 45, 70, 255]), 85, 20, 9.6),
    part('mouth', solidRect(8, 4, [210, 100, 110, 255]), 76, 36, 9),
    part('mouth_open', solidRect(8, 6, [180, 60, 80, 255]), 76, 36, 9.2),
    part('eye_l_closed', solidRect(10, 3, [50, 35, 60, 255]), 66, 27, 10),
    part('hair_side_l', solidRect(14, 46, [60, 50, 95, 255]), 52, 18, 10.5),
    part('hair_side_r', solidRect(14, 46, [60, 50, 95, 255]), 94, 18, 10.5),
    part('front_hair', solidRect(54, 24, [60, 50, 95, 255]), 53, 8, 11),
  ];
  return defaults.map((p) => overrides[p.id] ?? p);
}

describe('M2 closed-loop QA auto-heal & complex-pose seam healing', () => {
  it('heals flush-cut flared Christmas skirt / leg gaps losslessly with zero rest-pose change', () => {
    // Skirt ends at y=114; legs start flush at y=114 (0px overlap!)
    const parts = buildCompleteCharacter({
      leg_l: part('leg_l', solidRect(14, 42, [245, 215, 200, 255]), 62, 114, 2.5),
      leg_r: part('leg_r', solidRect(14, 42, [245, 215, 200, 255]), 84, 114, 2.5),
    });

    const beforeComp = composite(parts, 160, 160);
    const qaBefore = evaluateProductionQA(parts, layout160, { height: 160, width: 160 });
    expect(qaBefore.issues.some((i) => i.code === 'leg_skirt_gap')).toBe(true);

    const ext = extendLegUnderSkirt(parts, layout160);
    expect(ext.extendedIds).toEqual(expect.arrayContaining(['leg_l', 'leg_r']));

    const healed = autoHealProductionQA(parts, layout160, { height: 160, width: 160 });
    expect(healed.improved).toBe(true);
    expect(healed.actions.some((a) => a.kind === 'extend_leg_skirt')).toBe(true);
    expect(healed.after.issues.some((i) => i.code === 'leg_skirt_gap')).toBe(false);
    expect(healed.after.scores.seamSafety).toBe(100);

    // Rest-pose composite must remain 100% pixel-identical (extension strictly inside skirt interior)
    const afterComp = composite(healed.parts, 160, 160);
    let maxDiff = 0;
    for (let i = 0; i < beforeComp.data.length; i++) {
      const d = Math.abs(beforeComp.data[i] - afterComp.data[i]);
      if (d > maxDiff) maxDiff = d;
    }
    expect(maxDiff).toBe(0);
  });

  it('heals flush-cut shoulders while preserving foreground akimbo / hand-on-hip arms', () => {
    // Left arm is flush-cut at x=48..62 against body x=62..98 (0px overlap, uniform width — not pinched!)
    // Right arm is an akimbo/front-crossing arm whose lower half crosses in front of body (z=5 > body.z=3)
    const akimboImg = createImage(26, 44);
    for (let y = 0; y < 44; y++) {
      for (let x = 0; x < 26; x++) {
        // Upper arm outside torso, lower forearm bending left onto body front
        const inUpper = y < 22 && x >= 12;
        const inForearm = y >= 22 && x < 20;
        if (!inUpper && !inForearm) continue;
        const o = (y * 26 + x) * 4;
        akimboImg.data[o] = 180;
        akimboImg.data[o + 1] = 40;
        akimboImg.data[o + 2] = 50;
        akimboImg.data[o + 3] = 255;
      }
    }

    const parts = buildCompleteCharacter({
      arm_l: part('arm_l', solidRect(14, 44, [180, 40, 50, 255]), 48, 46, 2.8),
      arm_r: part('arm_r', akimboImg, 84, 46, 5),
    });

    const qaBefore = evaluateProductionQA(parts, layout160, { height: 160, width: 160 });
    expect(qaBefore.issues.some((i) => i.code === 'arm_shoulder_gap' && i.partIds.includes('arm_l'))).toBe(true);

    const cap = extendShoulderCapUnderTorso(parts, layout160);
    expect(cap.extendedIds).toContain('arm_l');
    // Akimbo arm stays above body (never buried behind torso!)
    const armR = cap.parts.find((p) => p.id === 'arm_r')!;
    expect(armR.z).toBe(5);

    const healed = autoHealProductionQA(parts, layout160, { height: 160, width: 160 });
    expect(healed.after.issues.some((i) => i.code === 'arm_shoulder_gap')).toBe(false);
    expect(healed.after.scores.seamSafety).toBe(100);
  });

  it('heals simultaneous neck, hair root, and eye iris containment defects in one closed loop', () => {
    // Chin at y=44, body starts flush at y=44 (neck_seam_gap)
    // front_hair ends at y=32, hair_side_l starts flush at y=33 (hair_root_gap)
    // eye_l_sclera drifted right by 14px so eye_l_iris is uncontained (eye_iris_uncontained)
    // Plus a stray 0-pixel empty layer
    const parts: Part[] = [
      ...buildCompleteCharacter({
        body: part('body', solidRect(36, 46, [180, 40, 50, 255]), 62, 44, 3),
        eye_l_sclera: part('eye_l_sclera', solidRect(10, 8, [252, 252, 255, 255]), 80, 24, 9),
        hair_side_l: part('hair_side_l', solidRect(14, 36, [60, 50, 95, 255]), 52, 33, 10.5),
      }),
      part('acc_empty_stray', createImage(12, 12), 0, 0, 12),
    ];

    const qaBefore = evaluateProductionQA(parts, layout160, { height: 160, width: 160 });
    const beforeCodes = new Set(qaBefore.issues.map((i) => i.code));
    expect(beforeCodes.has('neck_seam_gap')).toBe(true);
    expect(beforeCodes.has('hair_root_gap')).toBe(true);
    expect(beforeCodes.has('eye_iris_uncontained')).toBe(true);
    expect(beforeCodes.has('empty_layer')).toBe(true);
    expect(qaBefore.grade).not.toBe('S');

    const eyeFb = ensureEyeIrisContainedFallback(parts);
    expect(eyeFb.healedSides).toContain('l');

    const healed = autoHealProductionQA(parts, layout160, { height: 160, width: 160 });
    expect(healed.improved).toBe(true);
    expect(healed.after.overall).toBeGreaterThan(healed.before.overall);
    expect(healed.after.scores.seamSafety).toBe(100);
    expect(healed.after.issues.length).toBe(0);
    expect(healed.after.grade).toBe('S');
    expect(healed.parts.some((p) => p.id === 'acc_empty_stray')).toBe(false);

    // Verify real pixel overlap between face & body is now >= 4 rows
    const face = healed.parts.find((p) => p.id === 'face')!;
    const body = healed.parts.find((p) => p.id === 'body')!;
    expect(measurePixelOverlap(face, [body]).overlapRows).toBeGreaterThanOrEqual(4);
  });

  it('plans deduplicated targeted AI redraws with idempotent diagnostic prompt addenda', () => {
    // Strip brows and expression variants, and inject a low-fidelity composite QA report
    const parts = buildCompleteCharacter().filter(
      (p) => !/^brow_/.test(p.id) && p.id !== 'eye_l_closed' && p.id !== 'mouth_open',
    );
    const badComposite: CompositeQAReport = {
      fgIoU: 0.89,
      flaggedLayers: ['arm_l_upper', 'eye_l_iris'],
      holeRatio: 0.08,
      meanL1: 22,
      overflowRatio: 0.04,
      passed: false,
      perLayer: {},
      psnr: 26.4,
    };

    const report = evaluateProductionQA(parts, layout160, { height: 160, width: 160 }, { compositeQA: badComposite });
    const plans = planTargetedRedraws(report, parts);
    const layerIds = plans.map((p) => p.layerId);

    expect(layerIds).toContain('brow');
    expect(layerIds).toContain('arm_l');
    expect(layerIds).toContain('eye_iris');
    expect(layerIds).toContain('eyes_closed');
    expect(layerIds).toContain('mouth_open');
    expect(modelPartToRedrawLayerId('arm_l_upper')).toBe('arm_l');
    expect(modelPartToRedrawLayerId('leg_r_thigh')).toBe('leg_r');
    expect(modelPartToRedrawLayerId('eye_r_closed')).toBe('eyes_closed');

    // Prompt addendum helper must be idempotent
    const once = appendRepairAddendum('Only the eyebrows', plans[0].promptAddendum);
    const twice = appendRepairAddendum(once, plans[0].promptAddendum);
    expect(twice).toBe(once);
    expect(once).toContain(plans[0].promptAddendum);
  });

  it('upgrades bundled moon-pianist-ultra from B(73) to S(100) with zero remaining issues', () => {
    const dir = join('public/sample', 'moon-pianist-ultra');
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    const entries = (manifest.parts as { file: string }[])
      .filter((m) => existsSync(join(dir, m.file)))
      .map((m) => {
        const png = PNG.sync.read(readFileSync(join(dir, m.file)));
        return { name: m.file, image: { data: new Uint8ClampedArray(png.data), height: png.height, width: png.width } };
      });
    const res = assembleLayered(entries, manifest);
    const layout = res.layout ?? layoutFromParts(res.parts, res.canvas);

    const healed = autoHealProductionQA(res.parts, layout, res.canvas);
    expect(healed.before.grade).toBe('B');
    expect(healed.after.grade).toBe('S');
    expect(healed.after.overall).toBe(100);
    expect(healed.after.edgeHaloRatio).toBeLessThan(0.01);
    expect(healed.after.scores.seamSafety).toBe(100);
    expect(healed.after.issues).toEqual([]);
  }, 30_000);

  it('produces targeted AI redraw fallback when an arm_l_upper gap is too wide for deterministic pixel healing', () => {
    const parts = buildCompleteCharacter().filter((p) => p.id !== 'arm_l');
    // Place arm_l_upper 36px away from body (exceeds maxGapProbe=14 for faceW=32)
    parts.push(part('arm_l_upper', solidRect(14, 24, [180, 40, 50, 255]), 12, 46, 2.8));

    const healed = autoHealProductionQA(parts, layout160, { height: 160, width: 160 });
    expect(healed.after.issues.some((i) => i.code === 'arm_shoulder_gap' && i.partIds.includes('arm_l_upper'))).toBe(true);
    expect(healed.remainingRedrawTargets).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          issueCodes: expect.arrayContaining(['arm_shoulder_gap']),
          layerId: 'arm_l',
        }),
      ]),
    );
  });
});
