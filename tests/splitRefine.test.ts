import { describe, expect, it } from 'vitest';
import { createImage } from '../src/core/image.ts';
import {
  alignLayerToSource,
  dropStrayNoise,
  inferOcclusionZOrder,
  isDynamicVariantId,
  matchLayerToneToSource,
  padAlphaEdges,
  refinePlacedLayer,
  restoreFeatheredFaceShading,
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

  it('refinePlacedLayer aligns static layers before nose RGB transfer, preserves inpainted lip color, and leaves dynamic variants unshifted', () => {
    const source = createImage(80, 80);
    fillRect(source, 0, 0, 80, 80, [245, 215, 195, 255]);
    // Crisp nose shadow at (36, 30, 8x4)
    fillRect(source, 36, 30, 8, 4, [150, 105, 95, 255]);
    // Mouth at (30, 40, 12x4) with a pale finger overlapping the middle (34..37)
    fillRect(source, 30, 40, 12, 4, [195, 95, 95, 255]);
    fillRect(source, 34, 40, 4, 4, [240, 210, 200, 255]);

    // Drifted static nose_shadow (+3, -2) -> aligns and copies crisp source RGB
    const nose = createImage(8, 4);
    fillRect(nose, 0, 0, 8, 4, [165, 118, 108, 240]);
    const refinedNose = refinePlacedLayer('nose_shadow', nose, 39, 28, { source });
    expect(refinedNose).not.toBeNull();
    expect(refinedNose!.x).toBe(36);
    expect(refinedNose!.y).toBe(30);
    expect(refinedNose!.image.data[0]).toBe(150);
    expect(refinedNose!.image.data[1]).toBe(105);
    expect(refinedNose!.image.data[2]).toBe(95);

    // Drifted static mouth (+2, -2) -> aligns cleanly while preserving AI-completed lip color over the finger area
    const mouth = createImage(12, 4);
    fillRect(mouth, 0, 0, 12, 4, [200, 100, 100, 240]);
    const refinedMouth = refinePlacedLayer('mouth', mouth, 32, 38, { source });
    expect(refinedMouth).not.toBeNull();
    expect(refinedMouth!.x).toBe(30);
    expect(refinedMouth!.y).toBe(40);
    const midLip = (1 * 12 + 5) * 4;
    expect([refinedMouth!.image.data[midLip], refinedMouth!.image.data[midLip + 1], refinedMouth!.image.data[midLip + 2]]).toEqual([200, 100, 100]);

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

  it('matchLayerToneToSource smoothly matches global skin tone without stamping bangs/finger ghosts or washing out dark lineart', () => {
    const source = createImage(80, 80);
    // White background
    fillRect(source, 0, 0, 80, 80, [255, 255, 255, 255]);
    // Original cool porcelain skin at (10..69, 10..69)
    fillRect(source, 10, 10, 60, 60, [226, 210, 216, 255]);
    // Original purple bangs covering top of face (10..69, 10..29)
    fillRect(source, 10, 10, 60, 20, [65, 45, 125, 255]);
    // Original fingers touching lower chin (35..44, 55..69) — different warm color
    fillRect(source, 35, 55, 10, 15, [245, 195, 185, 255]);

    // Front hair layer (z=11)
    const frontHair = createImage(60, 20);
    fillRect(frontHair, 0, 0, 60, 20, [65, 45, 125, 255]);

    // AI face layer (z=7): uniform warmer/brighter skin [246, 230, 224] + dark outline [20, 15, 20] on left edge
    const face = createImage(60, 60);
    fillRect(face, 0, 0, 60, 60, [246, 230, 224, 255]);
    fillRect(face, 0, 0, 2, 60, [20, 15, 20, 255]);

    // Dynamic closed eye (z=10) — must stay untouched
    const closedEye = createImage(16, 5);
    fillRect(closedEye, 0, 0, 16, 5, [30, 25, 40, 255]);

    matchLayerToneToSource(
      [
        { id: 'front_hair', image: frontHair, x: 10, y: 10, z: 11 },
        { id: 'eye_l_closed', image: closedEye, x: 20, y: 40, z: 10 },
        { id: 'face', image: face, x: 10, y: 10, z: 7 },
      ],
      source,
      { strength: 1 },
    );

    // 1. Exposed face skin shifts uniformly to exact cool porcelain tone [226, 210, 216]
    const faceVis = (35 * 60 + 15) * 4;
    expect([face.data[faceVis], face.data[faceVis + 1], face.data[faceVis + 2]]).toEqual([226, 210, 216]);

    // 2. Forehead under bangs receives the EXACT same smooth tone shift — zero hard bangs cutout!
    const faceUnderHair = (5 * 60 + 15) * 4;
    expect([face.data[faceUnderHair], face.data[faceUnderHair + 1], face.data[faceUnderHair + 2]]).toEqual([226, 210, 216]);

    // 3. Lower chin where fingers touched in source receives the EXACT same smooth tone — zero finger ghost!
    const faceUnderFinger = (50 * 60 + 30) * 4;
    expect([face.data[faceUnderFinger], face.data[faceUnderFinger + 1], face.data[faceUnderFinger + 2]]).toEqual([226, 210, 216]);

    // 4. Deep dark lineart (lum < 30) stays crisp and unshifted
    const outline = (35 * 60 + 0) * 4;
    expect([face.data[outline], face.data[outline + 1], face.data[outline + 2]]).toEqual([20, 15, 20]);

    // 5. Dynamic closedEye stays completely untouched
    expect([closedEye.data[0], closedEye.data[1], closedEye.data[2]]).toEqual([30, 25, 40]);
  });

  it('inferOcclusionZOrder promotes arms raised over face/mouth while keeping them behind occluding front hair', () => {
    const source = createImage(100, 100);
    fillRect(source, 0, 0, 100, 100, [255, 255, 255, 255]);
    // Face at (20..79, 10..69) in cool light tone with dark jawline at y=66..69
    fillRect(source, 20, 10, 60, 60, [235, 220, 225, 255]);
    fillRect(source, 20, 66, 60, 4, [60, 40, 45, 255]);
    // Mouth at (40..59, 48..55) in coral pink
    fillRect(source, 40, 48, 20, 8, [205, 95, 100, 255]);
    // Raised arm_l finger covers chin + left half of mouth (42..50, 46..85) in warm beige
    fillRect(source, 42, 46, 9, 40, [242, 205, 190, 255]);
    // Arm_l shoulder at (10..29, 55..85) in white sleeve, occluded by black front_hair strand at (15..24, 20..80)
    fillRect(source, 10, 55, 20, 30, [245, 245, 250, 255]);
    fillRect(source, 15, 20, 10, 60, [25, 20, 35, 255]);

    const face = createImage(60, 60);
    fillRect(face, 0, 0, 60, 60, [235, 220, 225, 255]);
    fillRect(face, 0, 56, 60, 4, [60, 40, 45, 255]);

    const mouth = createImage(20, 8);
    fillRect(mouth, 0, 0, 20, 8, [205, 95, 100, 255]);

    const frontHair = createImage(10, 60);
    fillRect(frontHair, 0, 0, 10, 60, [25, 20, 35, 255]);

    const armL = createImage(45, 45);
    fillRect(armL, 0, 9, 20, 30, [245, 245, 250, 255]); // sleeve overlapping front_hair at x=15..24
    fillRect(armL, 32, 0, 9, 40, [242, 205, 190, 255]); // finger overlapping mouth & chin at x=42..50

    const layers = [
      { id: 'front_hair', image: frontHair, x: 15, y: 20, z: 11 },
      { id: 'mouth', image: mouth, x: 40, y: 48, z: 9 },
      { id: 'face', image: face, x: 20, y: 10, z: 7 },
      { id: 'arm_l', image: armL, x: 10, y: 46, z: 4.5 },
    ];

    const promoted = inferOcclusionZOrder(layers, source);
    const armZ = layers.find((l) => l.id === 'arm_l')!.z;
    expect(promoted.arm_l).toBe(armZ);
    expect(armZ).toBeGreaterThan(10); // clears mouth (z=9) and dynamic mouth variants (z=10)
    expect(armZ).toBeLessThan(11); // stays behind occluding front_hair (z=11)
  });

  it('inferOcclusionZOrder leaves normal arms hanging behind front hair untouched', () => {
    const source = createImage(80, 80);
    fillRect(source, 0, 0, 80, 80, [255, 255, 255, 255]);
    // Black front hair hangs in front of white arm sleeve
    fillRect(source, 20, 20, 20, 40, [245, 245, 250, 255]);
    fillRect(source, 25, 10, 12, 50, [25, 20, 35, 255]);

    const frontHair = createImage(12, 50);
    fillRect(frontHair, 0, 0, 12, 50, [25, 20, 35, 255]);
    const armL = createImage(20, 40);
    fillRect(armL, 0, 0, 20, 40, [245, 245, 250, 255]);

    const layers = [
      { id: 'front_hair', image: frontHair, x: 25, y: 10, z: 11 },
      { id: 'arm_l', image: armL, x: 20, y: 20, z: 4.5 },
    ];
    const promoted = inferOcclusionZOrder(layers, source);
    expect(promoted).toEqual({});
    expect(layers[1].z).toBe(4.5);
  });

  it('restoreFeatheredFaceShading brings back interior lighting/highlights with smooth Hermite falloff near occluders', () => {
    const source = createImage(100, 100);
    fillRect(source, 0, 0, 100, 100, [255, 255, 255, 255]);
    // Exposed face with sculpted lighting: cool shaded right side [212, 200, 210], bright nose highlight [252, 245, 248]
    fillRect(source, 10, 10, 80, 80, [212, 200, 210, 255]);
    fillRect(source, 46, 46, 8, 8, [252, 245, 248, 255]);
    // Dark bangs covering top 20px of face (y=10..29)
    fillRect(source, 10, 10, 80, 20, [30, 22, 42, 255]);
    // Raised finger covering lower center (x=45..54, y=70..89)
    fillRect(source, 45, 70, 10, 20, [242, 196, 188, 255]);

    const frontHair = createImage(80, 20);
    fillRect(frontHair, 0, 0, 80, 20, [30, 22, 42, 255]);
    const armL = createImage(10, 20);
    fillRect(armL, 0, 0, 10, 20, [242, 196, 188, 255]);
    // Tone-matched flat AI face [230, 218, 224]
    const face = createImage(80, 80);
    fillRect(face, 0, 0, 80, 80, [230, 218, 224, 255]);

    restoreFeatheredFaceShading(
      [
        { id: 'front_hair', image: frontHair, x: 10, y: 10, z: 11 },
        { id: 'arm_l', image: armL, x: 45, y: 70, z: 10.2 },
        { id: 'face', image: face, x: 10, y: 10, z: 7 },
      ],
      source,
      { featherPx: 10, marginPx: 3, maxBlend: 1 },
    );

    // 1. Deep exposed nose highlight at canvas (50, 50) -> local (40, 40): restored to crisp original [252, 245, 248]
    const nose = (40 * 80 + 40) * 4;
    expect([face.data[nose], face.data[nose + 1], face.data[nose + 2]]).toEqual([252, 245, 248]);

    // 2. Deep exposed shaded cheek at canvas (30, 50) -> local (20, 40): restored to cool shadow [212, 200, 210]
    const cheek = (40 * 80 + 20) * 4;
    expect([face.data[cheek], face.data[cheek + 1], face.data[cheek + 2]]).toEqual([212, 200, 210]);

    // 3. Under bangs at local (40, 10): stays completely clean AI tone [230, 218, 224]
    const underBangs = (10 * 80 + 40) * 4;
    expect([face.data[underBangs], face.data[underBangs + 1], face.data[underBangs + 2]]).toEqual([230, 218, 224]);

    // 4. Under raised finger at local (40, 68): stays completely clean AI tone (zero finger ghost!)
    const underFinger = (68 * 80 + 40) * 4;
    expect([face.data[underFinger], face.data[underFinger + 1], face.data[underFinger + 2]]).toEqual([230, 218, 224]);

    // 5. Midway inside feather band (local x=20, y=27 -> 8px below bangs): smoothly between 230 and 212
    const midFeather = (27 * 80 + 20) * 4;
    expect(face.data[midFeather]).toBeLessThan(230);
    expect(face.data[midFeather]).toBeGreaterThan(212);
  });
});
