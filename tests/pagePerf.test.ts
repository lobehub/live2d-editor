import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Controller } from '../src/core/controller.ts';
import { deformPart, makeCtx, transformPoint } from '../src/core/deform.ts';
import { PhysicsSimulator } from '../src/core/physics.ts';
import { buildRig } from '../src/core/rig.ts';
import type { RawImage } from '../src/core/types.ts';
import { setPlatform } from '../src/platform/index.ts';
import { createLocalPlatform } from '../src/platform/local.ts';
import * as imageio from '../src/ui/imageio.ts';
import * as modelMod from '../src/ui/model.ts';
import type { Model } from '../src/ui/model.ts';
import { Studio } from '../src/ui/runtime.ts';

function fakeRaw(w = 32, h = 32, seed = 1): RawImage {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 4; y < h - 4; y++) {
    for (let x = 4; x < w - 4; x++) {
      const i = (y * w + x) * 4;
      data[i] = (seed * 47 + x) & 255;
      data[i + 1] = 160;
      data[i + 2] = 180;
      data[i + 3] = 255;
    }
  }
  return { data, height: h, width: w };
}

function fakeModel(name: string, partIds: string[]): Model {
  const parts = partIds.map((id, i) => ({ id, image: fakeRaw(8, 8, i + 1), x: 0, y: 0, z: i }));
  const textures = new Map(partIds.map((id) => [id, { height: 8, width: 8 } as unknown as HTMLCanvasElement]));
  return {
    canvas: { height: 16, width: 16 },
    layout: {} as Model['layout'],
    mode: 'layered',
    name,
    notes: [],
    owner: null,
    parts: parts as unknown as Model['parts'],
    rig: { parts: [] } as unknown as Model['rig'],
    source: fakeRaw(8, 8),
    textures,
  };
}

describe('page performance regressions', () => {
  beforeEach(() => {
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('batched deformPart matches per-vertex transformPoint across all deformer types', () => {
    const parts = [
      { id: 'back_hair', name: 'Back hair', image: fakeRaw(40, 60, 1), x: 30, y: 10, z: 1 },
      { id: 'body', name: 'Body', image: fakeRaw(50, 70, 2), x: 25, y: 60, z: 2 },
      { id: 'arm_l', name: 'Arm L', image: fakeRaw(20, 40, 3), x: 10, y: 65, z: 3 },
      { id: 'leg_r', name: 'Leg R', image: fakeRaw(20, 40, 4), x: 55, y: 110, z: 4 },
      { id: 'face', name: 'Face', image: fakeRaw(36, 36, 5), x: 32, y: 20, z: 5 },
      { id: 'eye_l_iris', name: 'Eye L Iris', image: fakeRaw(10, 10, 6), x: 38, y: 32, z: 6 },
      { id: 'brow_l', name: 'Brow L', image: fakeRaw(12, 6, 7), x: 36, y: 26, z: 7 },
      { id: 'mouth', name: 'Mouth', image: fakeRaw(14, 10, 8), x: 43, y: 46, z: 8 },
      { id: 'mouth_cavity', name: 'Mouth cavity', image: fakeRaw(12, 8, 9), x: 44, y: 47, z: 8 },
      { id: 'front_hair', name: 'Front hair', image: fakeRaw(38, 30, 10), x: 31, y: 16, z: 10 },
      { id: 'cat_ear_l', name: 'Cat ear L', image: fakeRaw(12, 12, 11), x: 30, y: 8, z: 11 },
    ];
    const layout = {
      bounds: { x: 10, y: 8, w: 80, h: 142 },
      axisX: 50,
      face: { x: 32, y: 20, w: 36, h: 36 },
      eyeL: { x: 36, y: 30, w: 12, h: 10 },
      eyeR: { x: 52, y: 31, w: 12, h: 10 },
      mouth: { x: 43, y: 46, w: 14, h: 10 },
      neckY: 56,
    };
    const rig = buildRig(parts, layout, { width: 100, height: 160 });
    const ctrl = new Controller();
    ctrl.setExpression('happy');
    ctrl.setBase('ParamAngleX', 24);
    ctrl.setBase('ParamAngleY', -18);
    ctrl.setBase('ParamAngleZ', 14);
    ctrl.setBase('ParamBodyAngleX', 7);
    ctrl.setBase('ParamBodyAngleZ', -5);
    ctrl.setBase('ParamMouthOpenY', 0.8);
    ctrl.setBase('ParamMouthForm', 0.5);
    ctrl.setBase('ParamEyeLOpen', 0.6);
    ctrl.setBase('ParamEyeBallX', 0.6);
    ctrl.setBase('ParamEyeBallY', -0.4);
    ctrl.setBase('ParamBrowLY', 0.4);
    ctrl.setBase('ParamBrowLAngle', -0.3);
    ctrl.setBase('ParamArmL', 0.7);
    ctrl.setBase('ParamLegR', -0.5);
    ctrl.setBase('ParamCatEarBounce', 0.6);
    ctrl.triggerMotion('jump');
    const phys = new PhysicsSimulator();
    const v = ctrl.update(0.08);
    const ph = phys.step(0.08, rig.physics, v, true, ctrl.settings);
    const ctx = makeCtx(rig, v, ph, { stencil: true });

    let maxDiff = 0;
    for (const part of rig.parts) {
      const batched = deformPart(ctx, part);
      const src = part.mesh.vertices;
      const out = [0, 0];
      for (let i = 0; i < src.length; i += 2) {
        transformPoint(ctx, part, src[i], src[i + 1], out);
        maxDiff = Math.max(maxDiff, Math.abs(batched[i] - out[0]), Math.abs(batched[i + 1] - out[1]));
      }
    }
    expect(maxDiff).toBeLessThan(1e-3);
  });

  it('reuses hash-cached decoded parts across historical version switches and skips redundant refine passes', async () => {
    const hashShared = 'a'.repeat(64);
    const hashV2 = 'b'.repeat(64);
    const hashV1 = 'c'.repeat(64);
    const fetchedFiles: string[] = [];
    const refineArgs: (boolean | undefined)[] = [];

    const blobSpy = vi.spyOn(imageio, 'blobToRaw').mockImplementation(async () => fakeRaw(8, 8));
    vi.spyOn(modelMod, 'layeredModel').mockImplementation((name, entries, _manifest, opts) => {
      refineArgs.push(opts?.refine);
      return fakeModel(name, entries.map((e) => e.name.replace(/\.png$/, '')));
    });

    const base = createLocalPlatform();
    setPlatform({
      ...base,
      projects: {
        ...base.projects,
        fetchProjectFile: async (_id, name, version) => {
          fetchedFiles.push(`${version ?? 'cur'}:${name}`);
          return new Blob(['png'], { type: 'image/png' });
        },
        getProject: async (id, version) => ({
          createdAt: '2026-12-27T00:00:00Z',
          id,
          manifest: {
            canvas: { height: 16, width: 16 },
            format: 'lobehub-live2d-studio/parts@1',
            name: `hero-v${version}`,
            parts: [
              { file: 'body.png', hash: hashShared, id: 'body', x: 0, y: 0, z: 0 },
              { file: 'face.png', hash: version === 1 ? hashV1 : hashV2, id: 'face', x: 0, y: 0, z: 1 },
            ],
          } as never,
          name: `hero-v${version}`,
          parts: 2,
          thumb: null,
          updatedAt: '2026-12-28T00:00:00Z',
          version: version ?? 2,
        }),
      },
    });

    const studio = new Studio();
    await studio.openProject('prj_cachetest001', 2);
    expect(fetchedFiles).toEqual(['2:body.png', '2:face.png']);
    expect(blobSpy).toHaveBeenCalledTimes(2);
    expect(refineArgs).toEqual([false]);

    // Switching to v1 must reuse cached `body.png` (same SHA-256 hash) and only fetch & decode changed `face.png`
    fetchedFiles.length = 0;
    blobSpy.mockClear();
    await studio.openProject('prj_cachetest001', 1);
    expect(fetchedFiles).toEqual(['1:face.png']);
    expect(blobSpy).toHaveBeenCalledTimes(1);
    expect(refineArgs).toEqual([false, false]);

    // Switching back to v2 hits cache for BOTH parts (0 network fetches, 0 decodes!)
    fetchedFiles.length = 0;
    blobSpy.mockClear();
    await studio.openProject('prj_cachetest001', 2);
    expect(fetchedFiles).toEqual([]);
    expect(blobSpy).toHaveBeenCalledTimes(0);
  });

  it('isolates perf telemetry (fps/triangles) from global Snapshot listeners', () => {
    const studio = new Studio();
    let globalCalls = 0;
    let perfCalls = 0;
    studio.subscribe(() => { globalCalls++; });
    studio.subscribePerf(() => { perfCalls++; });

    expect(studio.getPerf()).toEqual({ fps: 0, triangles: 0 });
    expect(globalCalls).toBe(0);
    expect(perfCalls).toBe(0);
  });
});
