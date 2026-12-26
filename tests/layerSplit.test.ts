import { describe, expect, it } from 'vitest';

import { createImage } from '../src/core/image.ts';
import {
  computeLineSplitMask,
  computePointSplitMask,
  nextSplitPartId,
  splitPartAtPoint,
  splitPartByLine,
} from '../src/core/layerSplit.ts';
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

function compositeOver(base: RawImage, parts: Part[]): RawImage {
  const out = createImage(base.width, base.height);
  const sorted = [...parts].sort((a, b) => a.z - b.z);
  for (const p of sorted) {
    const { width: pw, height: ph, data: pd } = p.image;
    for (let py = 0; py < ph; py++) {
      const dy = p.y + py;
      if (dy < 0 || dy >= out.height) continue;
      for (let px = 0; px < pw; px++) {
        const dx = p.x + px;
        if (dx < 0 || dx >= out.width) continue;
        const so = (py * pw + px) * 4;
        const sa = pd[so + 3] / 255;
        if (sa <= 0) continue;
        const doff = (dy * out.width + dx) * 4;
        const da = out.data[doff + 3] / 255;
        const oa = sa + da * (1 - sa);
        if (oa <= 0) continue;
        out.data[doff] = Math.round((pd[so] * sa + out.data[doff] * da * (1 - sa)) / oa);
        out.data[doff + 1] = Math.round((pd[so + 1] * sa + out.data[doff + 1] * da * (1 - sa)) / oa);
        out.data[doff + 2] = Math.round((pd[so + 2] * sa + out.data[doff + 2] * da * (1 - sa)) / oa);
        out.data[doff + 3] = Math.round(oa * 255);
      }
    }
  }
  return out;
}

describe('layerSplit', () => {
  it('generates collision-free child ids across repeated splits', () => {
    expect(nextSplitPartId('front_hair')).toBe('front_hair_sub_1');
    expect(nextSplitPartId('front_hair', ['front_hair', 'front_hair_sub_1'])).toBe('front_hair_sub_2');
    expect(nextSplitPartId('front_hair_sub_1', ['front_hair', 'front_hair_sub_1'])).toBe('front_hair_sub_2');
  });

  it('extracts a disconnected island cleanly when clicking one of multiple shapes', () => {
    const img = createImage(120, 80);
    // Two separate earrings/ornaments on the same layer
    paintRect(img, 10, 20, 26, 36, [230, 80, 90, 255]);
    paintRect(img, 80, 20, 26, 36, [230, 80, 90, 255]);

    const part: Part = {
      group: 'accessory',
      head: true,
      id: 'hair_ornament',
      image: img,
      name: 'Hair Ornaments',
      nameZh: '发饰',
      x: 50,
      y: 40,
      z: 11.5,
    };

    const res = splitPartAtPoint(part, 92, 36, { existingIds: ['hair_ornament'] });
    expect(res).not.toBeNull();
    expect(res!.strategy).toBe('island');
    expect(res!.child.id).toBe('hair_ornament_sub_1');
    expect(res!.child.head).toBe(true);
    expect(res!.child.group).toBe('accessory');
    expect(res!.child.parentId).toBe('hair_ornament');
    expect(res!.child.z).toBeGreaterThan(res!.parent.z);

    // Child covers the right island (~x=50+80=130), parent keeps the left island (~x=50+10=60)
    expect(res!.child.x).toBeGreaterThan(120);
    expect(res!.parent.x).toBeLessThan(70);
    expect(res!.parent.x + res!.parent.image.width).toBeLessThan(120);
  });

  it('splits an edge-bounded color region out of a connected part and fills parent seam backing', () => {
    const img = createImage(120, 120);
    // Blue dress base
    paintRect(img, 10, 10, 100, 100, [48, 76, 152, 255]);
    // Dark outline around a golden chest ribbon
    paintRect(img, 42, 42, 36, 26, [24, 24, 32, 255]);
    // Bright gold ribbon interior
    paintRect(img, 45, 45, 30, 20, [242, 198, 64, 255]);

    const part: Part = {
      group: 'body',
      head: false,
      id: 'body',
      image: img,
      name: 'Body',
      nameZh: '身体',
      x: 0,
      y: 0,
      z: 3,
    };

    const res = splitPartAtPoint(part, 60, 55, { fillParentHole: true, tolerance: 36 });
    expect(res).not.toBeNull();
    expect(res!.strategy).toBe('color');
    expect(res!.child.id).toBe('body_sub_1');
    // Child bounding box tightly surrounds the ribbon (~30x20 plus 2px trim margin)
    expect(res!.child.image.width).toBeLessThan(48);
    expect(res!.child.image.height).toBeLessThan(40);

    // Parent has backing pixels filled beneath the carved ribbon center (no transparent hole)
    const cx = 60 - res!.parent.x;
    const cy = 55 - res!.parent.y;
    const parentCenterAlpha = res!.parent.image.data[(cy * res!.parent.image.width + cx) * 4 + 3];
    expect(parentCenterAlpha).toBeGreaterThan(120);

    // Static rest-pose composite preserves 100% opacity and ribbon RGB faithfully
    const comp = compositeOver(img, [res!.parent, res!.child]);
    const compOff = (55 * 120 + 60) * 4;
    expect(comp.data[compOff + 3]).toBe(255);
    expect(Math.abs(comp.data[compOff] - 242)).toBeLessThanOrEqual(2);
    expect(Math.abs(comp.data[compOff + 1] - 198)).toBeLessThanOrEqual(2);
  });

  it('returns null when clicking transparent background away from artwork', () => {
    const img = createImage(80, 80);
    paintRect(img, 40, 40, 20, 20, [180, 120, 200, 255]);
    const part: Part = { id: 'front_hair', image: img, name: 'Front Hair', x: 0, y: 0, z: 11 };

    expect(computePointSplitMask(part, 4, 4)).toBeNull();
    expect(splitPartAtPoint(part, 4, 4)).toBeNull();
  });

  it('bisects a hair strand by cut line with zero-gap asymmetric crossfade feathering', () => {
    const img = createImage(80, 140);
    paintRect(img, 20, 10, 40, 120, [145, 92, 188, 255]);

    const part: Part = {
      clippingId: undefined,
      group: 'hair',
      head: true,
      id: 'hair_side_l',
      image: img,
      name: 'Left Side Hair',
      nameZh: '左侧发',
      x: 100,
      y: 200,
      z: 10.5,
    };

    // Horizontal cut at y=90 (lower tip is smaller -> becomes child)
    const preview = computeLineSplitMask(part, { x: 10, y: 90 }, { x: 70, y: 90 }, { feather: 12 });
    expect(preview).not.toBeNull();
    expect(preview!.strategy).toBe('line');

    const res = splitPartByLine(part, { x: 10, y: 90 }, { x: 70, y: 90 }, { feather: 12 });
    expect(res).not.toBeNull();
    expect(res!.strategy).toBe('line');
    expect(res!.child.id).toBe('hair_side_l_sub_1');
    expect(res!.child.head).toBe(true);
    expect(res!.child.z).toBeGreaterThan(res!.parent.z);
    // Child pivot anchors cleanly right on the cut seam in canvas coords
    expect(res!.child.pivot).toBeDefined();
    expect(Math.abs(res!.child.pivot!.y - (200 + 90))).toBeLessThan(2);

    // Static composite across the entire original hair rectangle must have ZERO seam gap (alpha === 255)
    const canvas = createImage(260, 400);
    const comp = compositeOver(canvas, [res!.parent, res!.child]);
    let minAlpha = 255;
    let maxRgbErr = 0;
    for (let y = 10; y < 130; y++) {
      for (let x = 20; x < 60; x++) {
        const o = ((200 + y) * 260 + (100 + x)) * 4;
        if (comp.data[o + 3] < minAlpha) minAlpha = comp.data[o + 3];
        maxRgbErr = Math.max(
          maxRgbErr,
          Math.abs(comp.data[o] - 145),
          Math.abs(comp.data[o + 1] - 92),
          Math.abs(comp.data[o + 2] - 188),
        );
      }
    }
    expect(minAlpha).toBeGreaterThanOrEqual(254);
    expect(maxRgbErr).toBeLessThanOrEqual(2);
  });

  it('returns null when a cut line misses the layer or has degenerate length', () => {
    const img = createImage(80, 80);
    paintRect(img, 20, 20, 40, 40, [100, 150, 200, 255]);
    const part: Part = { id: 'front_hair', image: img, name: 'Front Hair', x: 0, y: 0, z: 11 };

    expect(splitPartByLine(part, { x: 40, y: 40 }, { x: 40.5, y: 40.5 })).toBeNull();
    expect(splitPartByLine(part, { x: 0, y: 5 }, { x: 80, y: 5 })).toBeNull();
  });
});
