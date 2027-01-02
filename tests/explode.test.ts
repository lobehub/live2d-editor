import { describe, expect, it } from 'vitest';

import type { Box, Rig, RigPart } from '../src/core/types.ts';
import {
  buildExplodeScene,
  explodeAxisWeights,
  explodeCameraPreset,
  explodeRotation,
  explodeViewAngles,
  hitTestExplodeStratum,
  oppositeViewPole,
  pickLabeledStrata,
  projectExplodePoint,
  projectGizmoPoles,
  sortExplodeStrata,
} from '../src/render/explode.ts';
import { planPasses } from '../src/render/passes.ts';
import { Studio } from '../src/ui/runtime.ts';

function makePart(id: string, z: number, bounds: Box, extra: Partial<RigPart> = {}): RigPart {
  return {
    id,
    name: id,
    texture: `${id}.png`,
    bounds,
    z,
    depth: 0,
    anchor: { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 },
    mesh: { cols: 1, rows: 1, vertices: [], uvs: [], triangles: [] },
    deformers: [],
    ...extra,
  };
}

function makeRig(parts: RigPart[]): Rig {
  return {
    format: 'lobehub-live2d-studio/rig@1',
    generator: 'test',
    canvas: { width: 1000, height: 1400 },
    layout: {
      bounds: { x: 200, y: 100, w: 600, h: 1200 },
      axisX: 500,
      face: { x: 380, y: 220, w: 240, h: 260 },
      eyeL: { x: 420, y: 310, w: 50, h: 40 },
      eyeR: { x: 530, y: 310, w: 50, h: 40 },
      mouth: { x: 470, y: 410, w: 60, h: 30 },
      neckY: 480,
    },
    parameters: [],
    parts,
    deformers: [],
    physics: [],
  };
}

describe('3D explode scene layout & 3-axis projection', () => {
  const rig = makeRig([
    makePart('back_hair', 1, { x: 240, y: 120, w: 520, h: 900 }),
    makePart('arm_l', 2, { x: 220, y: 520, w: 120, h: 360 }),
    makePart('arm_r', 3, { x: 660, y: 520, w: 120, h: 360 }),
    makePart('body', 4, { x: 320, y: 480, w: 360, h: 720 }),
    makePart('face', 5, { x: 380, y: 220, w: 240, h: 260 }),
    makePart('eye_l_sclera', 6, { x: 420, y: 310, w: 50, h: 40 }),
    makePart('eye_l_iris', 7, { x: 430, y: 315, w: 30, h: 30 }, { clippingId: 'eye_l_sclera' }),
    makePart('eye_r_sclera', 8, { x: 530, y: 310, w: 50, h: 40 }),
    makePart('eye_r_iris', 9, { x: 540, y: 315, w: 30, h: 30 }, { clippingId: 'eye_r_sclera' }),
    makePart('mouth', 10, { x: 470, y: 410, w: 60, h: 30 }),
    makePart('front_hair', 11, { x: 340, y: 140, w: 320, h: 280 }),
    makePart('ribbon_head', 12, { x: 420, y: 110, w: 160, h: 90 }),
  ]);
  const plan = planPasses(rig.parts);

  it('groups symmetric L/R pairs and clipped children onto coherent strata with monotonic order', () => {
    const scene = buildExplodeScene(rig, plan, { amount: 0.7, yaw: 0.56, pitch: -0.14, axis: 'z' }, new Set());

    // arm_l + arm_r share a stratum; eye_* parts share the eye stratum
    expect(scene.stratumOf.get('arm_l')).toBe(scene.stratumOf.get('arm_r'));
    expect(scene.stratumOf.get('eye_l_sclera')).toBe(scene.stratumOf.get('eye_l_iris'));
    expect(scene.stratumOf.get('eye_l_sclera')).toBe(scene.stratumOf.get('eye_r_sclera'));
    expect(scene.stratumOf.get('eye_r_sclera')).toBe(scene.stratumOf.get('eye_r_iris'));

    // Face anchors at t = 0 (orbit pivot), back_hair behind (< 0), front_hair & ribbon in front (> 0)
    const faceIdx = scene.stratumOf.get('face')!;
    const backIdx = scene.stratumOf.get('back_hair')!;
    const frontIdx = scene.stratumOf.get('front_hair')!;
    expect(scene.strata[faceIdx].t).toBeCloseTo(0, 5);
    expect(scene.strata[backIdx].t).toBeLessThan(0);
    expect(scene.strata[frontIdx].t).toBeGreaterThan(0);

    // Strictly increasing t along strata
    for (let i = 1; i < scene.strata.length; i++) {
      expect(scene.strata[i].t).toBeGreaterThan(scene.strata[i - 1].t);
    }
  });

  it('separates strata cleanly along Z, X, and Y axes', () => {
    const zScene = buildExplodeScene(rig, plan, { amount: 0.8, yaw: 0.56, pitch: -0.14, axis: 'z' }, new Set());
    const xScene = buildExplodeScene(rig, plan, { amount: 0.8, yaw: -0.24, pitch: -0.10, axis: 'x' }, new Set());
    const yScene = buildExplodeScene(rig, plan, { amount: 0.8, yaw: 0.44, pitch: -0.44, axis: 'y' }, new Set());

    const zFirst = zScene.strata[0].shift;
    const zLast = zScene.strata[zScene.strata.length - 1].shift;
    expect(zLast[2] - zFirst[2]).toBeGreaterThan(400);
    expect(zLast[0]).toBeCloseTo(0, 5);
    expect(zLast[1]).toBeCloseTo(0, 5);

    const xFirst = xScene.strata[0].shift;
    const xLast = xScene.strata[xScene.strata.length - 1].shift;
    expect(xLast[0] - xFirst[0]).toBeGreaterThan(500);
    expect(xLast[1]).toBeCloseTo(0, 5);
    // Subtle Z stagger prevents z-fighting during X-axis spread
    expect(xLast[2] - xFirst[2]).toBeGreaterThan(20);

    const yFirst = yScene.strata[0].shift;
    const yLast = yScene.strata[yScene.strata.length - 1].shift;
    // Canvas +Y is down, so front layers lift upward (more negative Y)
    expect(yLast[1] - yFirst[1]).toBeLessThan(-500);
    expect(yLast[0]).toBeCloseTo(0, 5);
    expect(yLast[2] - yFirst[2]).toBeGreaterThan(20);
  });

  it('sorts parallel strata strictly back-to-front regardless of part X center and flips when viewed from behind', () => {
    const frontScene = buildExplodeScene(rig, plan, { amount: 0.7, yaw: 0.6, pitch: -0.1, axis: 'z' }, new Set());
    const frontOrder = sortExplodeStrata(frontScene).map((s) => s.index);
    expect(frontOrder).toEqual(frontScene.strata.map((s) => s.index));

    // Orbit 180 deg behind the character (yaw = PI) -> painter's order must reverse cleanly
    const backScene = buildExplodeScene(rig, plan, { amount: 0.7, yaw: Math.PI, pitch: 0, axis: 'z' }, new Set());
    const backOrder = sortExplodeStrata(backScene).map((s) => s.index);
    expect(backOrder).toEqual([...backScene.strata.map((s) => s.index)].reverse());
  });

  it('hit-tests the frontmost stratum plate under projected screen coordinates', () => {
    const scene = buildExplodeScene(rig, plan, { amount: 0.75, yaw: 0.6, pitch: -0.12, axis: 'z' }, new Set());
    const view = { scale: 0.5, tx: 400, ty: 100 };
    const topStratum = scene.strata[scene.strata.length - 1];
    const center3d: [number, number, number] = [
      topStratum.bounds.x + topStratum.bounds.w / 2 + topStratum.shift[0],
      topStratum.bounds.y + topStratum.bounds.h / 2 + topStratum.shift[1],
      topStratum.shift[2],
    ];
    const projected = projectExplodePoint(scene, view, center3d);
    const hit = hitTestExplodeStratum(scene, view, projected.x, projected.y);
    expect(hit?.id).toBe(topStratum.id);

    // Far away outside the character returns null
    expect(hitTestExplodeStratum(scene, view, -999, -999)).toBeNull();
  });

  it('prioritizes group boundaries and focused stratum in pickLabeledStrata', () => {
    const scene = buildExplodeScene(rig, plan, { amount: 0.6, yaw: 0.5, pitch: -0.1, axis: 'z' }, new Set());
    const focusedId = scene.strata[2].id;
    const picked = pickLabeledStrata(scene.strata, focusedId, 4);
    expect(picked.length).toBeLessThanOrEqual(4);
    expect(picked.some((s) => s.id === focusedId)).toBe(true);
    expect(picked[0].index).toBe(0);
    expect(picked[picked.length - 1].index).toBe(scene.strata.length - 1);
  });

  it('provides distinct camera presets for all 3 axes including pure front (+Z)', () => {
    const frontView = explodeViewAngles('+z');
    for (const axis of ['z', 'x', 'y'] as const) {
      expect(explodeAxisWeights(axis)[axis]).toBe(1);
      const front = explodeCameraPreset(axis, 'front');
      const p = explodeCameraPreset(axis, 'perspective');
      const iso = explodeCameraPreset(axis, 'iso');
      const side = explodeCameraPreset(axis, 'side');
      expect(front).toEqual(frontView);
      expect(front).toEqual({ yaw: 0, pitch: 0 });
      expect(Number.isFinite(p.yaw) && Number.isFinite(p.pitch)).toBe(true);
      expect(iso.pitch).toBeLessThan(p.pitch); // isometric looks down steeper than default perspective
      expect(side).not.toEqual(iso);
    }
  });
});

describe('Studio 3D explode state controls', () => {
  it('switches 3 axes, camera presets, guide/label toggles, and resets focus cleanly', () => {
    const studio = new Studio();
    expect(studio.getSnapshot().explodeAxis).toBe('z');
    expect(studio.getSnapshot().explodeGuides).toBe(true);
    expect(studio.getSnapshot().explodeLabels).toBe(true);

    studio.setExplode(true);
    expect(studio.getSnapshot().explode).toBe(true);

    studio.setExplodeAxis('x');
    expect(studio.getSnapshot().explodeAxis).toBe('x');

    studio.setExplodeAxis('y');
    expect(studio.getSnapshot().explodeAxis).toBe('y');

    studio.setExplodePreset('front');
    expect(studio.getSnapshot().explodePreset).toBe('front');
    expect(studio.getSnapshot().explodeView).toBe('+z');

    // Clicking +Z on gizmo while in front preset flips cleanly to back (-Z)
    studio.snapExplodeView('+z');
    expect(studio.getSnapshot().explodeView).toBe('-z');
    expect(studio.getSnapshot().explodePreset).toBeNull();

    // Snapping back to +Z re-syncs the front preset
    studio.snapExplodeView('+z');
    expect(studio.getSnapshot().explodeView).toBe('+z');
    expect(studio.getSnapshot().explodePreset).toBe('front');

    studio.setExplodePreset('iso');
    expect(studio.getSnapshot().explodePreset).toBe('iso');
    expect(studio.getSnapshot().explodeView).toBeNull();

    studio.setExplodeGuides(false);
    expect(studio.getSnapshot().explodeGuides).toBe(false);

    studio.setExplodeLabels(false);
    expect(studio.getSnapshot().explodeLabels).toBe(false);

    studio.setExplodeFocus('face');
    expect(studio.getSnapshot().explodeFocus).toBe('face');

    // Blender-style 6-view gizmo snapping + click-again opposite flip
    studio.snapExplodeView('+x');
    expect(studio.getSnapshot().explodeView).toBe('+x');
    expect(studio.getSnapshot().explodePreset).toBeNull();
    studio.snapExplodeView('+x');
    expect(studio.getSnapshot().explodeView).toBe('-x');
    studio.snapExplodeView('+y');
    expect(studio.getSnapshot().explodeView).toBe('+y');

    // Dragging gizmo clears snapped view
    studio.orbitExplodeBy(0.2, -0.1);
    expect(studio.getSnapshot().explodeView).toBeNull();

    studio.resetOrbit();
    expect(studio.getSnapshot().explodePreset).toBe('perspective');
    expect(studio.getSnapshot().explodeView).toBeNull();
    expect(studio.getSnapshot().explodeFocus).toBeNull();

    studio.setExplode(false);
    expect(studio.getSnapshot().explode).toBe(false);
  });

  it('projects 3D orientation gizmo poles so the snapped pole always faces directly toward the viewer', () => {
    for (const pole of ['+x', '-x', '+y', '-y', '+z', '-z'] as const) {
      expect(oppositeViewPole(oppositeViewPole(pole))).toBe(pole);
      const { yaw, pitch } = explodeViewAngles(pole);
      const poles = projectGizmoPoles(explodeRotation(yaw, pitch));
      // Sorted back-to-front: the last pole is the closest to the camera
      const frontmost = poles[poles.length - 1];
      expect(frontmost.pole).toBe(pole);
      expect(frontmost.z).toBeGreaterThan(0.95);
    }
  });
});
