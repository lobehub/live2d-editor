import { describe, expect, it } from 'vitest';
import { createImage } from '../src/core/image.ts';
import {
  alignLayerToSource,
  dropStrayNoise,
  isDynamicVariantId,
  padAlphaEdges,
  refinePlacedLayer,
  restoreVisibleSourceRgb,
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

  it('alignLayerToSource recovers pixel drift even when part of the layer is occluded/inpainted', () => {
    const source = createImage(120, 120);
    // White background
    fillRect(source, 0, 0, 120, 120, [255, 255, 255, 255]);
    // Face silhouette at (30, 30, 50x60) with distinct jawline/cheek shading
    fillRect(source, 30, 30, 50, 60, [245, 215, 195, 255]);
    // Dark outline around the face
    fillRect(source, 30, 30, 50, 2, [45, 30, 35, 255]);
    fillRect(source, 30, 88, 50, 2, [45, 30, 35, 255]);
    fillRect(source, 30, 30, 2, 60, [45, 30, 35, 255]);
    fillRect(source, 78, 30, 2, 60, [45, 30, 35, 255]);
    // Purple bangs occluding the top 22px of the face in the original artwork
    fillRect(source, 28, 28, 54, 24, [70, 50, 130, 255]);

    // AI face layer: full bare skin (including inpainted forehead where purple bangs were), slightly softened color,
    // placed with a (+5, -4) drift at (35, 26) instead of (30, 30).
    const faceLayer = createImage(50, 60);
    fillRect(faceLayer, 0, 0, 50, 60, [240, 210, 190, 255]);
    fillRect(faceLayer, 0, 0, 50, 2, [55, 40, 45, 255]);
    fillRect(faceLayer, 0, 58, 50, 2, [55, 40, 45, 255]);
    fillRect(faceLayer, 0, 0, 2, 60, [55, 40, 45, 255]);
    fillRect(faceLayer, 48, 0, 2, 60, [55, 40, 45, 255]);

    const shift = alignLayerToSource(faceLayer, 35, 26, source, { maxShift: 10 });
    expect(shift.improved).toBe(true);
    expect(shift.dx).toBe(-5);
    expect(shift.dy).toBe(4);
  });

  it('refinePlacedLayer aligns static layers before source RGB transfer and leaves dynamic variants unshifted', () => {
    const source = createImage(80, 80);
    fillRect(source, 0, 0, 80, 80, [245, 215, 195, 255]);
    // Crisp dark mouth at (30, 40, 12x4)
    fillRect(source, 30, 40, 12, 4, [90, 40, 45, 255]);

    // Drifted static mouth (+3, -2) with slightly shifted AI RGB
    const mouth = createImage(12, 4);
    fillRect(mouth, 0, 0, 12, 4, [105, 52, 55, 240]);
    const refinedMouth = refinePlacedLayer('mouth', mouth, 33, 38, { source });
    expect(refinedMouth).not.toBeNull();
    expect(refinedMouth!.x).toBe(30);
    expect(refinedMouth!.y).toBe(40);
    // Source RGB copied from aligned coordinates
    expect(refinedMouth!.image.data[0]).toBe(90);
    expect(refinedMouth!.image.data[1]).toBe(40);
    expect(refinedMouth!.image.data[2]).toBe(45);

    // Dynamic expression variant should NOT be shifted even if colors differ
    const openMouth = createImage(12, 10);
    fillRect(openMouth, 0, 0, 12, 10, [160, 45, 65, 255]);
    const refinedDyn = refinePlacedLayer('mouth_a', openMouth, 33, 38, { source });
    expect(refinedDyn!.x).toBe(33);
    expect(refinedDyn!.y).toBe(38);
    expect(isDynamicVariantId('mouth_a')).toBe(true);
    expect(isDynamicVariantId('eye_l_closed')).toBe(true);
    expect(isDynamicVariantId('front_hair')).toBe(false);
  });

  it('restoreVisibleSourceRgb restores unoccluded matching pixels while protecting occluded/inpainted and blush-covered regions', () => {
    const source = createImage(80, 80);
    // White background
    fillRect(source, 0, 0, 80, 80, [255, 255, 255, 255]);
    // Original visible skin at (10..69, 10..69)
    fillRect(source, 10, 10, 60, 60, [250, 220, 200, 255]);
    // Original purple bangs covering top of face (10..69, 10..29)
    fillRect(source, 10, 10, 60, 20, [65, 45, 125, 255]);
    // Original pink blush patch on right cheek (45..59, 45..54)
    fillRect(source, 45, 45, 15, 10, [248, 175, 180, 255]);

    // Front hair layer (z=11): slightly shifted AI purple, plus a 4px mask overflow onto white background at y=6..9
    // and a semi-transparent anti-aliased bottom edge pixel at y=23 (alpha=100) that must NOT absorb blended source color.
    const frontHair = createImage(60, 24);
    fillRect(frontHair, 0, 0, 60, 23, [75, 55, 135, 255]);
    fillRect(frontHair, 0, 23, 60, 1, [75, 55, 135, 100]);

    // Blush layer (z=7.5): semi-transparent pink on cheek
    const blush = createImage(15, 10);
    fillRect(blush, 0, 0, 15, 10, [245, 140, 155, 90]);

    // Bare face layer (z=7): slightly duller AI skin everywhere including under bangs & blush
    const face = createImage(60, 60);
    fillRect(face, 0, 0, 60, 60, [240, 210, 190, 255]);

    // Dynamic closed eye (z=10): sits at (20..35, 40..44) — must NOT be restored and must NOT block face underneath
    const closedEye = createImage(16, 5);
    fillRect(closedEye, 0, 0, 16, 5, [30, 25, 40, 255]);

    restoreVisibleSourceRgb(
      [
        { id: 'front_hair', image: frontHair, x: 10, y: 6, z: 11 },
        { id: 'eye_l_closed', image: closedEye, x: 20, y: 40, z: 10 },
        { id: 'blush', image: blush, x: 45, y: 45, z: 7.5 },
        { id: 'face', image: face, x: 10, y: 10, z: 7 },
      ],
      source,
      { maxBlend: 1 },
    );

    // 1. Visible front_hair pixel at canvas (20, 15) -> local (10, 9): restored to crisp original purple [65, 45, 125]
    const hairVis = (9 * 60 + 10) * 4;
    expect([frontHair.data[hairVis], frontHair.data[hairVis + 1], frontHair.data[hairVis + 2]]).toEqual([65, 45, 125]);

    // 2. Overflowed front_hair pixel on white background at canvas (20, 7) -> local (10, 1): color gate rejects white, keeps AI purple
    const hairOverflow = (1 * 60 + 10) * 4;
    expect([frontHair.data[hairOverflow], frontHair.data[hairOverflow + 1], frontHair.data[hairOverflow + 2]]).toEqual([75, 55, 135]);

    // 3. Exposed face skin at canvas (25, 42) (even under dynamic closedEye!) -> local (15, 32): restored to original skin [250, 220, 200]
    const faceVis = (32 * 60 + 15) * 4;
    expect([face.data[faceVis], face.data[faceVis + 1], face.data[faceVis + 2]]).toEqual([250, 220, 200]);

    // 4. Face skin occluded by bangs at canvas (25, 15) -> local (15, 5): kept as clean AI skin [240, 210, 190]
    const faceUnderHair = (5 * 60 + 15) * 4;
    expect([face.data[faceUnderHair], face.data[faceUnderHair + 1], face.data[faceUnderHair + 2]]).toEqual([240, 210, 190]);

    // 5. Face skin occluded by translucent blush at canvas (50, 50) -> local (40, 40): kept as clean bare skin (no double blush!)
    const faceUnderBlush = (40 * 60 + 40) * 4;
    expect([face.data[faceUnderBlush], face.data[faceUnderBlush + 1], face.data[faceUnderBlush + 2]]).toEqual([240, 210, 190]);

    // 6. Semi-transparent anti-aliased edge pixel on front_hair stays pure foreground RGB (never contaminated by source)
    const hairAa = (23 * 60 + 10) * 4;
    expect([frontHair.data[hairAa], frontHair.data[hairAa + 1], frontHair.data[hairAa + 2], frontHair.data[hairAa + 3]]).toEqual([75, 55, 135, 100]);

    // 7. Dynamic closedEye stays completely untouched
    expect([closedEye.data[0], closedEye.data[1], closedEye.data[2]]).toEqual([30, 25, 40]);
  });
});
