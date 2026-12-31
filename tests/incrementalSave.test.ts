import { describe, expect, it, vi } from 'vitest';

import { affectedPartIdsForSplitLayers, mergeIncrementalSplitParts, rawImagesEqual } from '../src/core/incrementalSplit.ts';
import type { Part, RawImage } from '../src/core/types.ts';
import { setPlatform } from '../src/platform/index.ts';
import { createLocalPlatform } from '../src/platform/local.ts';
import type { Model } from '../src/ui/model.ts';
import { Studio } from '../src/ui/runtime.ts';

const makeImg = (w: number, h: number, fill: [number, number, number, number]): RawImage => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = fill[0];
    data[i + 1] = fill[1];
    data[i + 2] = fill[2];
    data[i + 3] = fill[3];
  }
  return { data, height: h, width: w };
};

const makePart = (id: string, fill: [number, number, number, number], z = 5): Part => ({
  id,
  image: makeImg(4, 4, fill),
  name: id,
  x: 10,
  y: 20,
  z,
});

describe('rawImagesEqual', () => {
  it('detects identical images and single-byte differences', () => {
    const a = makeImg(4, 4, [10, 20, 30, 255]);
    const b = makeImg(4, 4, [10, 20, 30, 255]);
    expect(rawImagesEqual(a, b)).toBe(true);

    b.data[b.data.length - 2] = 31;
    expect(rawImagesEqual(a, b)).toBe(false);
    expect(rawImagesEqual(a, makeImg(4, 3, [10, 20, 30, 255]))).toBe(false);
  });

  it('handles unaligned Uint8ClampedArray views safely', () => {
    const buf = new ArrayBuffer(1 + 16);
    const viewA = new Uint8ClampedArray(buf, 1, 16);
    viewA.fill(77);
    const b = makeImg(2, 2, [77, 77, 77, 77]);
    expect(rawImagesEqual({ data: viewA, height: 2, width: 2 }, b)).toBe(true);
    viewA[3] = 76;
    expect(rawImagesEqual({ data: viewA, height: 2, width: 2 }, b)).toBe(false);
  });
});

describe('affectedPartIdsForSplitLayers', () => {
  const sampleParts = [
    'back_hair',
    'back_hair_low',
    'hair_tip_l',
    'hair_tip_r',
    'body',
    'neck',
    'chin_shadow_on_neck',
    'arm_l_upper',
    'arm_l_forearm',
    'arm_l_hand',
    'arm_r_upper',
    'leg_l_thigh',
    'leg_r_thigh',
    'skirt_l',
    'skirt_back',
    'face',
    'eye_l_sclera',
    'eye_l_iris',
    'eye_l_closed',
    'eye_r_closed',
    'mouth_lip',
    'mouth_open',
    'brow_l',
    'brow_r',
    'front_hair',
    'hair_side_l',
    'hair_shadow_on_face',
    'headwear',
    'chest_bow',
    'custom_ribbon',
  ];

  it('isolates independent headwear / accessories / expression variants to only their own parts', () => {
    expect([...affectedPartIdsForSplitLayers(['headwear'], sampleParts)]).toEqual(['headwear']);
    expect([...affectedPartIdsForSplitLayers(['chest_bow'], sampleParts)]).toEqual(['chest_bow']);
    expect([...affectedPartIdsForSplitLayers(['custom_ribbon'], sampleParts)]).toEqual(['custom_ribbon']);
    expect([...affectedPartIdsForSplitLayers(['eyes_closed'], sampleParts)].sort()).toEqual(['eye_l_closed', 'eye_r_closed']);
    expect([...affectedPartIdsForSplitLayers(['mouth_open'], sampleParts)]).toEqual(['mouth_open']);
  });

  it('keeps coupled seam neighbors in the affected closure for core structural layers', () => {
    const armAffected = affectedPartIdsForSplitLayers(['arm_l'], sampleParts);
    expect(armAffected.has('arm_l_upper')).toBe(true);
    expect(armAffected.has('arm_l_forearm')).toBe(true);
    expect(armAffected.has('arm_l_hand')).toBe(true);
    expect(armAffected.has('body')).toBe(true);
    expect(armAffected.has('face')).toBe(false);
    expect(armAffected.has('eye_l_sclera')).toBe(false);
    expect(armAffected.has('skirt_l')).toBe(false);

    const backHairAffected = affectedPartIdsForSplitLayers(['back_hair'], sampleParts);
    expect(backHairAffected.has('back_hair')).toBe(true);
    expect(backHairAffected.has('back_hair_low')).toBe(true);
    expect(backHairAffected.has('hair_tip_l')).toBe(true);
    expect(backHairAffected.has('neck')).toBe(true);
    expect(backHairAffected.has('face')).toBe(false);
    expect(backHairAffected.has('front_hair')).toBe(false);
  });
});

describe('mergeIncrementalSplitParts', () => {
  it('preserves ~49 untouched parts when generating 1 headwear part even if reassembled pixels drift slightly', () => {
    const prevParts: Part[] = [
      makePart('face', [250, 220, 200, 255], 5),
      makePart('body', [80, 90, 120, 255], 3),
      makePart('front_hair', [240, 150, 180, 255], 11),
      ...Array.from({ length: 47 }, (_, i) => makePart(`part_${i}`, [10 + i, 20 + i, 30 + i, 255], 4)),
    ];

    // Simulate WebP/pipeline drift (+1 RGB) on every part plus a brand-new `headwear` layer
    const nextParts: Part[] = [
      ...prevParts.map((p) => makePart(p.id, [p.image.data[0] + 1, p.image.data[1], p.image.data[2], 255], p.z)),
      makePart('headwear', [30, 20, 50, 255], 14),
    ];

    const res = mergeIncrementalSplitParts(prevParts, nextParts, ['headwear']);
    expect(res.parts).toHaveLength(51);
    expect(res.reusedIds.size).toBe(50);
    expect(res.reusedIds.has('headwear')).toBe(false);
    expect(res.reusedIds.has('face')).toBe(true);
    // Untouched parts keep exact original image references
    expect(res.parts.find((p) => p.id === 'face')?.image).toBe(prevParts[0].image);
    expect(res.parts.find((p) => p.id === 'headwear')?.image).toBe(nextParts[50].image);
  });

  it('replaces all drifted parts on a full reassemble (no changedLayerIds) while still reusing byte-identical ones', () => {
    const prevParts = [
      makePart('face', [250, 220, 200, 255], 5),
      makePart('body', [80, 90, 120, 255], 3),
    ];
    const nextParts = [
      makePart('face', [250, 220, 200, 255], 5), // byte-identical
      makePart('body', [81, 90, 120, 255], 3), // drifted
    ];

    const res = mergeIncrementalSplitParts(prevParts, nextParts);
    expect(res.reusedIds.has('face')).toBe(true);
    expect(res.reusedIds.has('body')).toBe(false);
    expect(res.parts[0].image).toBe(prevParts[0].image);
    expect(res.parts[1].image).toBe(nextParts[1].image);
  });
});

describe('Studio incremental save hash/blob reuse', () => {
  it('reuses cached blobs/hashes for untouched parts and estimates only dirty uploads', async () => {
    const base = createLocalPlatform();
    const saveCalls: { files: { blob: Blob; hash?: string; name: string }[]; thumb: Blob }[] = [];
    setPlatform({
      ...base,
      projects: {
        ...base.projects,
        saveProject: vi.fn(async (input) => {
          saveCalls.push({ files: input.files, thumb: input.thumb });
          return {
            createdAt: '2026-12-31T00:00:00Z',
            id: input.id ?? 'prj_incsave0001',
            name: input.name,
            parts: input.manifest.parts.length,
            thumb: 'b'.repeat(64),
            updatedAt: '2026-12-31T00:00:00Z',
            version: saveCalls.length,
          };
        }),
      },
    });

    const studio = new Studio();
    studio.setDraftsEnabled(true);

    const makeFakeCanvas = (tag: string) => ({ tag } as unknown as HTMLCanvasElement);
    const parts = Array.from({ length: 10 }, (_, i) => makePart(`p${i}`, [i * 10, 20, 30, 255], i));
    const textures = new Map<string, HTMLCanvasElement>(parts.map((p) => [p.id, makeFakeCanvas(p.id)]));
    const model = {
      canvas: { height: 100, width: 100 },
      layout: { axisX: 50, bounds: { h: 100, w: 100, x: 0, y: 0 }, eyeL: { h: 10, w: 10, x: 30, y: 30 }, eyeR: { h: 10, w: 10, x: 60, y: 30 }, face: { h: 40, w: 40, x: 30, y: 20 }, mouth: { h: 10, w: 10, x: 45, y: 50 }, neckY: 60 },
      mode: 'layered',
      name: 'hero',
      notes: [],
      owner: null,
      parts,
      rig: { parts: [] },
      source: makeImg(4, 4, [0, 0, 0, 0]),
      textures,
    } as unknown as Model;

    // Seed verified server blobs/hashes on all 10 existing part canvases (as openProject does)
    const textureBlobs = (studio as unknown as { textureBlobs: WeakMap<HTMLCanvasElement, { blob: Blob; hash?: string }> }).textureBlobs;
    const savedBlobs = new Map<string, { blob: Blob; hash: string }>();
    for (let i = 0; i < parts.length; i++) {
      const hash = `${i.toString(16)}`.repeat(64).slice(0, 64);
      const blob = new Blob([`part-${i}`], { type: 'image/png' });
      savedBlobs.set(parts[i].id, { blob, hash });
      textureBlobs.set(textures.get(parts[i].id)!, { blob, hash });
    }

    // Seed a mock thumb cache so compose() doesn't need DOM canvas
    const modelThumbs = (studio as unknown as { modelThumbs: WeakMap<Model, { blob: Blob; hash?: string }> }).modelThumbs;
    modelThumbs.set(model, { blob: new Blob(['thumb'], { type: 'image/png' }), hash: 'c'.repeat(64) });

    studio.setModel(model, false, true);
    (studio as unknown as { set: (p: object) => void }).set({ projectId: 'prj_incsave0001', projectName: 'hero' });

    // All 10 parts have verified hashes + cached thumb hash => pending upload estimate is 0
    const est0 = (studio as unknown as { estimatePendingUploads: () => number }).estimatePendingUploads();
    expect(est0).toBe(0);

    // Replace only 1 part canvas (simulating editing 1 part without touching the other 9)
    const dirtyCanvas = makeFakeCanvas('p0-dirty');
    const dirtyBlob = new Blob(['part-0-new'], { type: 'image/png' });
    textures.set('p0', dirtyCanvas);
    textureBlobs.set(dirtyCanvas, { blob: dirtyBlob });

    // Pending upload estimate should be 2 (1 dirty part + 1 thumb), NOT 11!
    const est1 = (studio as unknown as { estimatePendingUploads: () => number }).estimatePendingUploads();
    expect(est1).toBe(2);

    await studio.flushDraft();
    expect(saveCalls).toHaveLength(1);
    const sent = saveCalls[0].files;
    expect(sent).toHaveLength(10);
    // Untouched parts kept their exact original Blob reference and verified hash
    for (let i = 1; i < 10; i++) {
      const f = sent.find((x) => x.name === `p${i}.png`);
      expect(f?.blob).toBe(savedBlobs.get(`p${i}`)?.blob);
      expect(f?.hash).toBe(savedBlobs.get(`p${i}`)?.hash);
    }
    // Changed part has no verified hash (will be hashed & uploaded)
    const f0 = sent.find((x) => x.name === 'p0.png');
    expect(f0?.blob).toBe(dirtyBlob);
    expect(f0?.hash).toBeUndefined();
  });
});
