import { describe, expect, it } from 'vitest';
import { createImage } from '../src/core/image.ts';
import {
  dropStrayNoise,
  padAlphaEdges,
  refinePlacedLayer,
  shrinkBackHairCrown,
  splitLeftRightCC,
  transferSourceRgb,
} from '../src/core/splitRefine.ts';

function fillRect(img: ReturnType<typeof createImage>, x0: number, y0: number, w: number, h: number, rgba: [number, number, number, number]) {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      img.data.set(rgba, (y * img.width + x) * 4);
    }
  }
}

describe('splitRefine (See-through post-processing)', () => {
  it('dropStrayNoise removes tiny floating AI specks while preserving main components', () => {
    const img = createImage(60, 60);
    fillRect(img, 10, 10, 20, 20, [200, 120, 100, 255]); // 400 px main shape
    fillRect(img, 50, 50, 2, 2, [200, 120, 100, 255]); // 4 px stray speck
    fillRect(img, 2, 2, 4, 4, [200, 120, 100, 10]); // faint noise below threshold

    dropStrayNoise(img, { minArea: 20 });
    expect(img.data[(15 * 60 + 15) * 4 + 3]).toBe(255);
    expect(img.data[(50 * 60 + 50) * 4 + 3]).toBe(0);
    expect(img.data[(3 * 60 + 3) * 4 + 3]).toBe(0);
  });

  it('splitLeftRightCC separates tilted / 3-quarter eyes without slicing through one eye at axisX', () => {
    const img = createImage(100, 40);
    // Left eye sits across x=40..56 (straddling naive axisX=50 on a 3/4-turned face!)
    fillRect(img, 40, 10, 16, 12, [40, 60, 220, 255]);
    // Lower lash fragment near left eye
    fillRect(img, 44, 24, 6, 2, [20, 20, 40, 255]);
    // Right eye sits at x=72..86
    fillRect(img, 72, 12, 14, 12, [40, 60, 220, 255]);

    const [left, right] = splitLeftRightCC(img, 100, 200, 150); // localAxis = 50 (right inside left eye!)
    expect(left).not.toBeNull();
    expect(right).not.toBeNull();
    // Left eye kept whole (width 16), NOT sliced at x=50!
    expect(left!.x).toBe(140);
    expect(left!.image.width).toBe(16);
    expect(left!.image.height).toBe(16); // includes lower lash fragment at y=24..25
    expect(right!.x).toBe(172);
    expect(right!.image.width).toBe(14);
  });

  it('splitLeftRightCC falls back to axisX when both sides are fused into one region', () => {
    const img = createImage(60, 20);
    fillRect(img, 10, 5, 40, 8, [100, 50, 50, 255]); // one continuous bar spanning x=10..49
    const [left, right] = splitLeftRightCC(img, 0, 0, 30);
    expect(left).not.toBeNull();
    expect(right).not.toBeNull();
    expect(left!.image.width).toBe(20);
    expect(right!.x).toBe(30);
    expect(right!.image.width).toBe(20);
  });

  it('padAlphaEdges bleeds RGB into adjacent transparent pixels without changing alpha', () => {
    const img = createImage(16, 16);
    fillRect(img, 6, 6, 4, 4, [240, 80, 120, 255]);
    padAlphaEdges(img, 3);

    // Adjacent transparent pixel (5,6) gets RGB bled from foreground, alpha stays 0
    const adj = (6 * 16 + 5) * 4;
    expect(img.data[adj]).toBe(240);
    expect(img.data[adj + 1]).toBe(80);
    expect(img.data[adj + 2]).toBe(120);
    expect(img.data[adj + 3]).toBe(0);

    // 3 pixels away (3,6) also padded; 5 pixels away (1,6) untouched
    expect(img.data[(6 * 16 + 3) * 4]).toBe(240);
    expect(img.data[(6 * 16 + 1) * 4]).toBe(0);
  });

  it('transferSourceRgb copies crisp source RGB inside layer alpha mask only', () => {
    const source = createImage(40, 40);
    fillRect(source, 0, 0, 40, 40, [255, 220, 200, 255]);
    fillRect(source, 15, 20, 4, 2, [120, 60, 50, 255]); // crisp nose shadow in source

    const layer = createImage(10, 10);
    // Drifted color from AI, positioned at (12, 16)
    fillRect(layer, 3, 4, 4, 2, [180, 140, 140, 220]);

    transferSourceRgb(layer, 12, 16, source);
    const p = (4 * 10 + 3) * 4;
    expect([layer.data[p], layer.data[p + 1], layer.data[p + 2], layer.data[p + 3]]).toEqual([120, 60, 50, 220]);
    // Transparent pixel stays transparent
    expect(layer.data[3]).toBe(0);
  });

  it('shrinkBackHairCrown erodes upper crown silhouette while preserving lower back hair', () => {
    const img = createImage(80, 120);
    fillRect(img, 10, 5, 60, 110, [60, 40, 90, 255]);
    const face = { x: 20, y: 20, w: 40, h: 40 };

    shrinkBackHairCrown(img, 0, 0, face, { maxShrinkPx: 8 });
    // Near top edge (y=7, x=12, dist=2 <= 8) should be eroded away
    expect(img.data[(7 * 80 + 12) * 4 + 3]).toBe(0);
    // Deep interior at crown (y=25, x=40) stays opaque
    expect(img.data[(25 * 80 + 40) * 4 + 3]).toBe(255);
    // Below jaw (y=90, x=11, edge pixel) stays opaque
    expect(img.data[(90 * 80 + 11) * 4 + 3]).toBe(255);
  });

  it('refinePlacedLayer drops stray specks, re-trims bbox, and pads transparent corners', () => {
    const img = createImage(50, 50);
    fillRect(img, 20, 20, 12, 12, [100, 180, 220, 255]);
    fillRect(img, 0, 0, 2, 2, [100, 180, 220, 255]); // stray speck at corner

    const res = refinePlacedLayer('face', img, 100, 200);
    expect(res).not.toBeNull();
    expect(res!.x).toBe(120);
    expect(res!.y).toBe(220);
    expect(res!.image.width).toBe(12);
    expect(res!.image.height).toBe(12);
  });
});
