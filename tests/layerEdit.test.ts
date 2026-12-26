import { describe, expect, it } from 'vitest';

import { createImage } from '../src/core/image.ts';
import {
  applyBrushStroke,
  deletePart,
  findMergeDownTarget,
  mergeParts,
  reorderPartZ,
  updatePartProps,
  wouldCreateClipCycle,
} from '../src/core/layerEdit.ts';
import type { Part, RawImage } from '../src/core/types.ts';

function paintRect(
  img: RawImage,
  x: number,
  y: number,
  w: number,
  h: number,
  rgba: [number, number, number, number],
): void {
  const x0 = Math.max(0, Math.round(x));
  const y0 = Math.max(0, Math.round(y));
  const x1 = Math.min(img.width, Math.round(x + w));
  const y1 = Math.min(img.height, Math.round(y + h));
  for (let py = y0; py < y1; py++) {
    for (let px = x0; px < x1; px++) {
      const o = (py * img.width + px) * 4;
      img.data[o] = rgba[0];
      img.data[o + 1] = rgba[1];
      img.data[o + 2] = rgba[2];
      img.data[o + 3] = rgba[3];
    }
  }
}

function makePart(id: string, z: number, rgba: [number, number, number, number] = [120, 140, 180, 255], x = 10, y = 10, w = 24, h = 24): Part {
  const img = createImage(w, h);
  paintRect(img, 0, 0, w, h, rgba);
  return { id, image: img, name: id, x, y, z };
}

describe('layerEdit', () => {
  it('reorders layer Z cleanly up/down and breaks equal-Z ties', () => {
    const parts = [makePart('back', 1), makePart('mid', 5), makePart('front', 5)];
    const movedUp = reorderPartZ(parts, 'back', 'up');
    expect(movedUp).not.toBeNull();
    expect(movedUp!.find((p) => p.id === 'back')!.z).toBe(5);
    expect(movedUp!.find((p) => p.id === 'mid')!.z).toBe(1);

    // Moving mid above equal-Z front bumps Z strictly above front
    const tieMove = reorderPartZ(parts, 'mid', 'up');
    expect(tieMove).not.toBeNull();
    expect(tieMove!.find((p) => p.id === 'mid')!.z).toBeGreaterThan(tieMove!.find((p) => p.id === 'front')!.z);

    // Out-of-bounds moves return null
    expect(reorderPartZ(parts, 'back', 'down')).toBeNull();
    expect(reorderPartZ(parts, 'front', 'up')).toBeNull();
  });

  it('updates blendMode and clippingId while rejecting self-clipping and clipping cycles', () => {
    const parts = [makePart('face', 7), makePart('blush', 7.5), makePart('shadow', 8)];

    const clipped = updatePartProps(parts, 'blush', { blendMode: 'multiply', clippingId: 'face' });
    expect(clipped).not.toBeNull();
    expect(clipped!.find((p) => p.id === 'blush')?.clippingId).toBe('face');
    expect(clipped!.find((p) => p.id === 'blush')?.blendMode).toBe('multiply');

    // Chain shadow -> blush -> face is valid, then face -> shadow must be rejected as a cycle
    const chained = updatePartProps(clipped!, 'shadow', { clippingId: 'blush' });
    expect(chained).not.toBeNull();
    expect(wouldCreateClipCycle(chained!, 'face', 'shadow')).toBe(true);
    expect(updatePartProps(chained!, 'face', { clippingId: 'shadow' })).toBeNull();
    expect(updatePartProps(chained!, 'face', { clippingId: 'face' })).toBeNull();

    // Resetting blendMode back to normal removes optional field cleanly
    const reset = updatePartProps(chained!, 'blush', { blendMode: 'normal', clippingId: null });
    expect(reset).not.toBeNull();
    expect(reset!.find((p) => p.id === 'blush')?.blendMode).toBeUndefined();
    expect(reset!.find((p) => p.id === 'blush')?.clippingId).toBeUndefined();
  });

  it('merges a top layer down with multiply blending, expands bounds, and remaps clipping refs', () => {
    const bottom = makePart('face', 7, [200, 200, 200, 255], 20, 20, 40, 40);
    const top: Part = { ...makePart('shadow', 7.5, [128, 128, 128, 255], 40, 20, 40, 40), blendMode: 'multiply' };
    const clippedKid: Part = { ...makePart('sparkle', 8, [255, 255, 255, 255], 30, 30, 10, 10), clippingId: 'shadow' };

    const target = findMergeDownTarget([bottom, top, clippedKid], 'shadow');
    expect(target?.id).toBe('face');

    const merged = mergeParts([bottom, top, clippedKid], 'shadow', 'face');
    expect(merged).not.toBeNull();
    expect(merged!.map((p) => p.id)).toEqual(['face', 'sparkle']);

    // Bounds expanded to cover x=[20..80) -> width=60
    const face = merged!.find((p) => p.id === 'face')!;
    expect(face.x).toBe(20);
    expect(face.image.width).toBe(60);

    // Overlap region (x=45 -> local x=25) was multiplied: ~200 * 128 / 255 ≈ 100
    const o = (10 * face.image.width + 25) * 4;
    expect(face.image.data[o]).toBeGreaterThanOrEqual(98);
    expect(face.image.data[o]).toBeLessThanOrEqual(103);

    // Dangling clippingId pointing to removed top ('shadow') remapped to 'face'
    expect(merged!.find((p) => p.id === 'sparkle')?.clippingId).toBe('face');
  });

  it('deletes a layer, clears dangling references, and refuses deleting the last layer', () => {
    const face = makePart('face', 7);
    const blush: Part = { ...makePart('blush', 7.5), clippingId: 'face', parentId: 'face' };

    const after = deletePart([face, blush], 'face');
    expect(after).not.toBeNull();
    expect(after).toHaveLength(1);
    expect(after![0].clippingId).toBeUndefined();
    expect(after![0].parentId).toBeUndefined();

    // Cannot delete the final remaining layer
    expect(deletePart(after!, 'blush')).toBeNull();
  });

  it('erases stray pixels cleanly with soft brush without disturbing untouched pixels', () => {
    const part = makePart('front_hair', 11, [90, 60, 140, 255], 10, 10, 50, 50);
    const edited = applyBrushStroke(part, {
      hardness: 0.9,
      mode: 'erase',
      points: [{ x: 35, y: 35 }],
      radius: 8,
      strength: 1,
    });

    const cx = 35 - edited.x;
    const cy = 35 - edited.y;
    expect(edited.image.data[(cy * edited.image.width + cx) * 4 + 3]).toBe(0);
    // Corner pixel far from brush remains untouched
    const cornerOff = ((12 - edited.y) * edited.image.width + (12 - edited.x)) * 4;
    expect(edited.image.data[cornerOff + 3]).toBe(255);
  });

  it('restores missing source pixels outside the original layer bounds with exact canvas alignment', () => {
    const source = createImage(120, 120);
    paintRect(source, 0, 0, 120, 120, [255, 255, 255, 255]);
    // Bright crimson ribbon sitting at x=[70..95], y=[40..65]
    paintRect(source, 70, 40, 25, 25, [220, 42, 68, 255]);

    // Original layer only covers x=[20..50], y=[40..65] (missed the ribbon!)
    const part = makePart('hair_side_r', 10.5, [45, 50, 100, 255], 20, 40, 30, 25);
    const restored = applyBrushStroke(
      part,
      { hardness: 0.85, mode: 'restore', points: [{ x: 82, y: 52 }], radius: 10, strength: 1 },
      source,
      { height: 120, width: 120 },
    );

    // Layer bounds automatically expanded rightward to include x=82
    expect(restored.x + restored.image.width).toBeGreaterThan(85);
    const rx = 82 - restored.x;
    const ry = 52 - restored.y;
    const ro = (ry * restored.image.width + rx) * 4;
    expect(restored.image.data[ro]).toBe(220);
    expect(restored.image.data[ro + 1]).toBe(42);
    expect(restored.image.data[ro + 2]).toBe(68);
    expect(restored.image.data[ro + 3]).toBe(255);
  });

  it('heals a transparent hole inside a layer using surrounding color smoothly', () => {
    const img = createImage(60, 60);
    paintRect(img, 0, 0, 60, 60, [242, 210, 196, 255]);
    // Punch a 12x12 transparent hole in the center
    paintRect(img, 24, 24, 12, 12, [0, 0, 0, 0]);
    const part: Part = { id: 'face', image: img, name: 'Face', x: 10, y: 10, z: 7 };

    const healed = applyBrushStroke(part, {
      hardness: 0.8,
      mode: 'heal',
      points: [{ x: 40, y: 40 }],
      radius: 9,
      strength: 1,
    });

    const hx = 40 - healed.x;
    const hy = 40 - healed.y;
    const ho = (hy * healed.image.width + hx) * 4;
    expect(healed.image.data[ho + 3]).toBeGreaterThan(230);
    expect(Math.abs(healed.image.data[ho] - 242)).toBeLessThanOrEqual(4);
    expect(Math.abs(healed.image.data[ho + 1] - 210)).toBeLessThanOrEqual(4);
    expect(Math.abs(healed.image.data[ho + 2] - 196)).toBeLessThanOrEqual(4);
  });
});
