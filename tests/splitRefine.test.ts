import { describe, expect, it } from 'vitest';
import { createImage } from '../src/core/image.ts';
import {
  alignEyeScleraToPeers,
  alignLayerScaleAndTranslate,
  alignLayerToSource,
  applyScaleToLayer,
  carveDuplicateLimbsFromBody,
  carveFrontHairFaceHole,
  cleanFaceBrowResidue,
  cleanFaceFeatureResidue,
  dropStrayNoise,
  ensureEyeIrisesInSclera,
  evaluateCompositeQA,
  evaluateSourceAlignment,
  extendArmUnderBody,
  extendHairRootsUnderParent,
  extendNeckUnderFace,
  facialFeatureBoxesOf,
  harmonizeFaceVariantsToFace,
  healSkirtHemCreaseOnLegs,
  inferOcclusionZOrder,
  isDynamicVariantId,
  isLayerMisplaced,
  padAlphaEdges,
  promoteOccludingArmSegments,
  pruneBogusResidualLimbAccessories,
  refinePlacedLayer,
  restoreTuckedFrontHands,
  restoreVisibleSourcePixels,
  sanitizeClosedEyeVariants,
  sanitizeEyeHighlightsInSclera,
  shrinkBackHairCrown,
  solveOcclusionDag,
  splitLeftRightCC,
  stripOpaqueFlatBackdrop,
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

  it('carveFrontHairFaceHole removes hallucinated solid-black face fill while preserving real bangs that match source', () => {
    const source = createImage(120, 120);
    fillRect(source, 0, 0, 120, 120, [255, 255, 255, 255]);
    // Real black bangs across top of forehead (x=20..100, y=10..42) and side locks (x=20..30, x=90..100)
    fillRect(source, 20, 10, 80, 32, [18, 18, 22, 255]);
    fillRect(source, 20, 42, 10, 60, [18, 18, 22, 255]);
    fillRect(source, 90, 42, 10, 60, [18, 18, 22, 255]);
    // Pale face inside (x=30..90, y=42..92) with a dark pupil at (45..51, 58..64)
    fillRect(source, 30, 42, 60, 50, [210, 196, 202, 255]);
    fillRect(source, 45, 58, 6, 6, [15, 15, 18, 255]);

    const face = { x: 28, y: 24, w: 64, h: 70 };

    // Broken front_hair: solid black across the ENTIRE head silhouette (including the pale face cavity!)
    const brokenFront = createImage(80, 92);
    fillRect(brokenFront, 0, 0, 80, 92, [4, 4, 6, 255]);
    carveFrontHairFaceHole(brokenFront, 20, 10, source, face);

    // Real bangs at global (50, 30) -> local (30, 20) stay completely opaque
    expect(brokenFront.data[(20 * 80 + 30) * 4 + 3]).toBe(255);
    // Real side hair at global (24, 60) -> local (4, 50) stays completely opaque
    expect(brokenFront.data[(50 * 80 + 4) * 4 + 3]).toBe(255);
    // Hallucinated black fill over pale cheek at global (60, 60) -> local (40, 50) is carved transparent!
    expect(brokenFront.data[(50 * 80 + 40) * 4 + 3]).toBe(0);
    // Enclosed dark pupil at global (47, 60) -> local (27, 50) is ALSO carved transparent (no floating black dot over eye!)
    expect(brokenFront.data[(50 * 80 + 27) * 4 + 3]).toBe(0);

    // Clean front_hair (only real bangs + side locks, already transparent over face) is untouched
    const cleanFront = createImage(80, 92);
    fillRect(cleanFront, 0, 0, 80, 32, [20, 20, 24, 255]);
    fillRect(cleanFront, 0, 32, 10, 60, [20, 20, 24, 255]);
    fillRect(cleanFront, 70, 32, 10, 60, [20, 20, 24, 255]);
    carveFrontHairFaceHole(cleanFront, 20, 10, source, face);
    expect(cleanFront.data[(20 * 80 + 30) * 4 + 3]).toBe(255);
    expect(cleanFront.data[(50 * 80 + 4) * 4 + 3]).toBe(255);
  });

  it('cleanFaceBrowResidue erases stubborn brow strokes on face while preserving lighting gradient and clean faces', () => {
    // 100x100 face with a smooth horizontal lighting gradient across the forehead (246 -> 218)
    const face = createImage(100, 100);
    for (let y = 6; y < 94; y++) {
      for (let x = 6; x < 94; x++) {
        const t = (x - 6) / 88;
        const r = Math.round(246 - t * 28);
        const g = Math.round(220 - t * 24);
        const b = Math.round(212 - t * 20);
        face.data.set([r, g, b, 255], (y * 100 + x) * 4);
      }
    }
    // Residual dark brown eyebrow left on face at (22..46, 30..34), shifted 3px above the placed brow mask
    fillRect(face, 22, 30, 24, 4, [75, 48, 42, 255]);
    // Nearby dark eyelid line below the brow area (must NOT bleed into forehead fill)
    fillRect(face, 22, 46, 24, 2, [30, 24, 28, 255]);

    const browL = createImage(24, 6);
    fillRect(browL, 0, 1, 24, 4, [70, 44, 38, 255]);

    const cleaned = cleanFaceBrowResidue(face, 100, 200, [{ image: browL, x: 122, y: 232 }]);
    expect(cleaned).toBe(true);

    // Residual dark stroke at (34, 32) is smoothly filled back to surrounding forehead skin tone
    const mid = (32 * 100 + 34) * 4;
    expect(face.data[mid]).toBeGreaterThan(225);
    expect(face.data[mid + 1]).toBeGreaterThan(200);
    expect(face.data[mid + 3]).toBe(255);

    // Silhouette alpha outside face remains untouched
    expect(face.data[3]).toBe(0);

    // An already-clean face with a smooth lighting gradient is untouched and returns false
    const cleanFace = createImage(80, 80);
    for (let y = 6; y < 74; y++) {
      for (let x = 6; x < 74; x++) {
        const t = (x - 6) / 68;
        cleanFace.data.set([Math.round(244 - t * 20), Math.round(218 - t * 18), Math.round(210 - t * 16), 255], (y * 80 + x) * 4);
      }
    }
    const before = new Uint8ClampedArray(cleanFace.data);
    expect(cleanFaceBrowResidue(cleanFace, 0, 0, [{ image: browL, x: 20, y: 24 }])).toBe(false);
    expect(cleanFace.data).toEqual(before);

    // Thin 2px anime brow stroke (< 5% of the dilated mask area) is still detected and erased
    const thinFace = createImage(180, 180);
    fillRect(thinFace, 10, 10, 160, 160, [242, 218, 210, 255]);
    fillRect(thinFace, 40, 52, 64, 2, [65, 42, 38, 255]);
    const thinBrow = createImage(64, 4);
    fillRect(thinBrow, 0, 1, 64, 2, [65, 42, 38, 255]);
    expect(cleanFaceBrowResidue(thinFace, 0, 0, [{ image: thinBrow, x: 40, y: 58 }])).toBe(true);
    const thinMid = (53 * 180 + 72) * 4;
    expect(thinFace.data[thinMid]).toBeGreaterThan(230);
    expect(thinFace.data[thinMid + 1]).toBeGreaterThan(208);
  });

  it('isLayerMisplaced catches layers floating off-silhouette or mismatched on RGB while sparing aligned, dynamic, and occluded base layers', () => {
    const source = createImage(120, 120);
    fillRect(source, 0, 0, 120, 120, [255, 255, 255, 255]); // white background
    fillRect(source, 40, 20, 40, 80, [40, 50, 70, 255]); // dark character body
    fillRect(source, 48, 22, 24, 16, [180, 40, 60, 255]); // red hat on crown
    const fgData = new Uint8Array(120 * 120);
    for (let y = 20; y < 100; y++) for (let x = 40; x < 80; x++) fgData[y * 120 + x] = 1;
    const fg = { data: fgData, height: 120, width: 120 };

    const hat = createImage(24, 16);
    fillRect(hat, 0, 0, 24, 16, [180, 40, 60, 255]);

    // Aligned hat matches both foreground and RGB
    const ok = evaluateSourceAlignment(hat, 48, 22, source, { foreground: fg });
    expect(ok.fgOverlap).toBe(1);
    expect(ok.rgbMatch).toBe(1);
    expect(isLayerMisplaced('headwear', hat, 48, 22, source, { foreground: fg })).toBe(false);

    // Floating off-silhouette in white background -> flagged
    expect(isLayerMisplaced('headwear', hat, 4, 4, source, { foreground: fg })).toBe(true);

    // Inside foreground silhouette but completely wrong color region (e.g. red hat shifted down onto dark torso) -> flagged
    expect(isLayerMisplaced('headwear', hat, 48, 70, source, { foreground: fg })).toBe(true);

    // Dynamic expression variants and heavily occluded base layers are never flagged
    expect(isLayerMisplaced('eyes_closed', hat, 4, 4, source, { foreground: fg })).toBe(false);
    expect(isLayerMisplaced('back_hair', hat, 4, 4, source, { foreground: fg })).toBe(false);
    expect(isLayerMisplaced('body', hat, 4, 4, source, { foreground: fg })).toBe(false);
    expect(isLayerMisplaced('face', hat, 4, 4, source, { foreground: fg })).toBe(false);
  });

  it('refinePlacedLayer carves hallucinated headwear underside covering pale face/eye while keeping real crown and real face masks intact', () => {
    const source = createImage(160, 160);
    fillRect(source, 0, 0, 160, 160, [255, 255, 255, 255]);
    // Real black beret on top of crown (x=36..124, y=12..46)
    fillRect(source, 36, 12, 88, 34, [20, 20, 26, 255]);
    // Pale face below beret (x=46..114, y=46..112) with blue left eye at (56..70, 60..70)
    fillRect(source, 46, 46, 68, 66, [242, 224, 220, 255]);
    fillRect(source, 56, 60, 14, 10, [90, 180, 235, 255]);
    fillRect(source, 61, 63, 4, 4, [15, 18, 25, 255]); // dark pupil inside eye

    const face = { x: 44, y: 40, w: 72, h: 74 };

    // Broken headwear: real beret at top + giant hallucinated black underside drooping across upper face & left eye (y=46..80)
    const droopingBeret = createImage(88, 68);
    fillRect(droopingBeret, 0, 0, 88, 68, [18, 18, 24, 255]);

    const refined = refinePlacedLayer('headwear', droopingBeret, 36, 12, { face, source });
    expect(refined).not.toBeNull();
    // Real crown beret at global (80, 24) stays opaque
    const crownX = 80 - refined!.x;
    const crownY = 24 - refined!.y;
    expect(refined!.image.data[(crownY * refined!.image.width + crownX) * 4 + 3]).toBe(255);
    // Hallucinated black underside over pale cheek & blue eye at global (62, 65) is carved transparent!
    const eyeX = 62 - refined!.x;
    const eyeY = 65 - refined!.y;
    const eyeInside = eyeX >= 0 && eyeX < refined!.image.width && eyeY >= 0 && eyeY < refined!.image.height;
    if (eyeInside) {
      expect(refined!.image.data[(eyeY * refined!.image.width + eyeX) * 4 + 3]).toBe(0);
    }

    // Intentional black eye-mask present in source is NOT carved because it matches source RGB
    const maskedSource = createImage(160, 160);
    maskedSource.data.set(source.data);
    fillRect(maskedSource, 46, 54, 68, 22, [20, 20, 26, 255]); // real mask across eyes in source
    const realMask = createImage(68, 22);
    fillRect(realMask, 0, 0, 68, 22, [22, 22, 28, 255]);
    const refinedMask = refinePlacedLayer('headwear', realMask, 46, 54, { face, source: maskedSource });
    expect(refinedMask).not.toBeNull();
    expect(refinedMask!.image.data[(10 * refinedMask!.image.width + 34) * 4 + 3]).toBe(255);
  });

  it('refinePlacedLayer recovers large translation drift (>12px) on full-canvas garments like skirt without snapping mismatched hallucinations', () => {
    const W = 240;
    const H = 320;
    const source = createImage(W, H);
    fillRect(source, 0, 0, W, H, [255, 255, 255, 255]);
    // Torso (80..150, 90..180) and thighs (86..144, 240..300)
    fillRect(source, 80, 90, 70, 90, [40, 42, 52, 255]);
    fillRect(source, 86, 240, 58, 60, [242, 215, 205, 255]);
    // Distinct black pleated skirt with silver belt and purple gem at (76..156, 180..240)
    fillRect(source, 76, 180, 80, 60, [22, 22, 28, 255]);
    fillRect(source, 78, 186, 76, 8, [210, 215, 225, 255]); // silver belt
    fillRect(source, 132, 198, 12, 12, [150, 80, 210, 255]); // purple gem
    fillRect(source, 92, 204, 8, 24, [225, 225, 232, 255]); // hanging cross

    const fgData = new Uint8Array(W * H);
    for (let y = 90; y < 300; y++) {
      for (let x = 76; x < 156; x++) fgData[y * W + x] = 1;
    }
    const foreground = { data: fgData, height: H, width: W };

    // Skirt layer matching source appearance, but drifted +36px right and +12px down (well beyond ±12px local align!)
    const driftedSkirt = createImage(80, 60);
    fillRect(driftedSkirt, 0, 0, 80, 60, [24, 24, 30, 255]);
    fillRect(driftedSkirt, 2, 6, 76, 8, [208, 212, 222, 255]);
    fillRect(driftedSkirt, 56, 18, 12, 12, [148, 82, 208, 255]);
    fillRect(driftedSkirt, 16, 24, 8, 24, [222, 222, 230, 255]);

    const recovered = refinePlacedLayer('skirt', driftedSkirt, 112, 192, { foreground, source });
    expect(recovered).not.toBeNull();
    expect(Math.abs(recovered!.x - 76)).toBeLessThanOrEqual(1);
    expect(Math.abs(recovered!.y - 180)).toBeLessThanOrEqual(1);
    expect(isLayerMisplaced('skirt', recovered!.image, recovered!.x, recovered!.y, source, { foreground })).toBe(false);

    // A hallucinated green rectangle in the margin must NOT false-snap onto the dark torso/skirt
    const hallucinated = createImage(48, 48);
    fillRect(hallucinated, 0, 0, 48, 48, [40, 190, 90, 255]);
    const stayed = refinePlacedLayer('skirt', hallucinated, 170, 210, { foreground, source });
    expect(stayed).not.toBeNull();
    expect(stayed!.x).toBe(170);
    expect(stayed!.y).toBe(210);
    expect(isLayerMisplaced('skirt', stayed!.image, stayed!.x, stayed!.y, source, { foreground })).toBe(true);
  });

  it('alignLayerScaleAndTranslate recovers a 5% scale drift + shift while keeping properly scaled layers at scale=1', () => {
    const W = 200;
    const H = 200;
    const source = createImage(W, H);
    fillRect(source, 0, 0, W, H, [255, 255, 255, 255]);
    // Textured badge at (50..150, 40..160) with distinct internal bands & border
    fillRect(source, 50, 40, 100, 120, [50, 60, 120, 255]);
    fillRect(source, 50, 40, 100, 5, [20, 20, 30, 255]);
    fillRect(source, 50, 155, 100, 5, [20, 20, 30, 255]);
    fillRect(source, 50, 40, 5, 120, [20, 20, 30, 255]);
    fillRect(source, 145, 40, 5, 120, [20, 20, 30, 255]);
    fillRect(source, 66, 60, 68, 12, [230, 180, 70, 255]);
    fillRect(source, 72, 118, 56, 14, [210, 70, 110, 255]);

    // Build an AI layer shrunk by ~0.95x (so recovering to source needs scale ~1.05x) and shifted by (+4, -3)
    const exact = createImage(100, 120);
    for (let y = 0; y < 120; y++) {
      for (let x = 0; x < 100; x++) {
        const so = ((40 + y) * W + (50 + x)) * 4;
        exact.data.set(source.data.subarray(so, so + 4), (y * 100 + x) * 4);
      }
    }
    const shrunk = applyScaleToLayer(exact, 50, 40, 0.95, 100, 100, 4, -3);
    const fit = alignLayerScaleAndTranslate(shrunk.image, shrunk.x, shrunk.y, source, { maxShift: 10 });
    expect(fit.improved).toBe(true);
    expect(fit.scale).toBeGreaterThan(1.03);
    expect(fit.scale).toBeLessThan(1.07);
    const fixed = applyScaleToLayer(shrunk.image, shrunk.x, shrunk.y, fit.scale, fit.cx, fit.cy, fit.dx, fit.dy);
    expect(Math.abs(fixed.x - 50)).toBeLessThanOrEqual(2);
    expect(Math.abs(fixed.y - 40)).toBeLessThanOrEqual(2);
    expect(Math.abs(fixed.image.width - 100)).toBeLessThanOrEqual(3);

    // An already accurately scaled layer (only pure shift) stays at scale = 1
    const shiftedOnly = alignLayerScaleAndTranslate(exact, 54, 37, source, { maxShift: 10 });
    expect(shiftedOnly.improved).toBe(true);
    expect(shiftedOnly.scale).toBe(1);
    expect(shiftedOnly.dx).toBe(-4);
    expect(shiftedOnly.dy).toBe(3);
  });

  it('solveOcclusionDag reorders arbitrary cross-occluding layers globally, anchors variants, and breaks cycles deterministically', () => {
    const source = createImage(120, 120);
    fillRect(source, 0, 0, 120, 120, [255, 255, 255, 255]);
    // Scenario:
    // - face (20..90, 10..70) skin
    // - mouth (45..65, 48..56) red
    // - hair_side_l (15..45, 20..95) dark blue — sits BEHIND chest_bow (25..75, 72..98) crimson in source!
    // - arm_l (42..58, 44..105) warm beige — raised IN FRONT OF mouth & face, BEHIND front_hair (15..95, 10..32)!
    fillRect(source, 20, 10, 70, 60, [240, 220, 210, 255]);
    fillRect(source, 45, 48, 20, 8, [200, 60, 80, 255]);
    fillRect(source, 15, 20, 30, 75, [30, 45, 110, 255]);
    fillRect(source, 25, 72, 50, 26, [195, 35, 65, 255]); // chest_bow visibly ON TOP of hair_side_l
    fillRect(source, 42, 44, 16, 61, [242, 200, 180, 255]); // arm_l visibly ON TOP of mouth & chest_bow
    fillRect(source, 15, 10, 80, 22, [28, 42, 108, 255]); // front_hair on top of forehead

    const makeSolid = (w: number, h: number, rgba: [number, number, number, number]) => {
      const im = createImage(w, h);
      fillRect(im, 0, 0, w, h, rgba);
      return im;
    };

    const layers = [
      { id: 'face', image: makeSolid(70, 60, [240, 220, 210, 255]), x: 20, y: 10, z: 7 },
      { id: 'mouth', image: makeSolid(20, 8, [200, 60, 80, 255]), x: 45, y: 48, z: 9 },
      { id: 'mouth_open', image: makeSolid(20, 12, [170, 40, 60, 255]), x: 45, y: 47, z: 10 },
      { id: 'hair_side_l', image: makeSolid(30, 75, [30, 45, 110, 255]), x: 15, y: 20, z: 10.5 },
      { id: 'chest_bow', image: makeSolid(50, 26, [195, 35, 65, 255]), x: 25, y: 72, z: 5 },
      { id: 'arm_l', image: makeSolid(16, 61, [242, 200, 180, 255]), x: 42, y: 44, z: 4.5 },
      { id: 'front_hair', image: makeSolid(80, 22, [28, 42, 108, 255]), x: 15, y: 10, z: 11 },
    ];

    const res = solveOcclusionDag(layers, source);
    const zOf = (id: string) => layers.find((l) => l.id === id)!.z;
    // chest_bow promoted above hair_side_l (even though chest_bow isn't arm/acc!)
    expect(zOf('chest_bow')).toBeGreaterThan(zOf('hair_side_l'));
    // arm_l promoted above mouth, mouth_open variant, and chest_bow
    expect(zOf('arm_l')).toBeGreaterThan(zOf('mouth'));
    expect(zOf('arm_l')).toBeGreaterThan(zOf('mouth_open'));
    expect(zOf('arm_l')).toBeGreaterThan(zOf('chest_bow'));
    // Anatomical priors preserved: face < mouth < front_hair
    expect(zOf('face')).toBeLessThan(zOf('mouth'));
    expect(zOf('face')).toBeLessThan(zOf('front_hair'));
    expect(res.edgeCount).toBeGreaterThanOrEqual(3);

    // Cycle test: A covers B, B covers C, C covers A -> breaks weakest edge and still returns valid total order
    const cycSrc = createImage(90, 90);
    fillRect(cycSrc, 0, 0, 90, 90, [255, 255, 255, 255]);
    // Overlap AB (10..30, 10..30): A (red) wins strongly (400 px)
    fillRect(cycSrc, 10, 10, 20, 20, [220, 40, 40, 255]);
    // Overlap BC (40..60, 10..30): B (green) wins strongly (400 px)
    fillRect(cycSrc, 40, 10, 20, 20, [40, 210, 50, 255]);
    // Overlap CA (10..20, 40..50): C (blue) wins weakly (100 px)
    fillRect(cycSrc, 10, 40, 10, 10, [40, 70, 230, 255]);

    const lA = createImage(30, 50);
    fillRect(lA, 0, 0, 20, 20, [220, 40, 40, 255]);
    fillRect(lA, 0, 30, 10, 10, [220, 40, 40, 255]);
    const lB = createImage(50, 20);
    fillRect(lB, 0, 0, 50, 20, [40, 210, 50, 255]);
    const lC = createImage(50, 50);
    fillRect(lC, 30, 0, 20, 20, [40, 70, 230, 255]);
    fillRect(lC, 0, 30, 10, 10, [40, 70, 230, 255]);

    const cycLayers = [
      { id: 'acc_hard_body_a', image: lA, x: 10, y: 10, z: 1 },
      { id: 'acc_hard_body_b', image: lB, x: 10, y: 10, z: 2 },
      { id: 'acc_hard_body_c', image: lC, x: 10, y: 10, z: 3 },
    ];
    const cycRes = solveOcclusionDag(cycLayers, cycSrc);
    expect(cycRes.conflicts.some((c) => c.reason === 'cycle_broken')).toBe(true);
    expect(cycRes.order).toHaveLength(3);
    // Strong edges (A > B > C) survive while the weakest edge (C > A) is dropped
    expect(cycRes.order.indexOf('acc_hard_body_a')).toBeGreaterThan(cycRes.order.indexOf('acc_hard_body_b'));
    expect(cycRes.order.indexOf('acc_hard_body_b')).toBeGreaterThan(cycRes.order.indexOf('acc_hard_body_c'));
  });

  it('restoreVisibleSourcePixels restores crisp original source RGB on visible pixels, tone-matches occluded inpainting, and lifts QA PSNR', () => {
    const W = 80;
    const H = 80;
    const source = createImage(W, H);
    fillRect(source, 0, 0, W, H, [255, 255, 255, 255]);
    // Crisp face (15..65, 20..70) with fine blush/shading detail
    fillRect(source, 15, 20, 50, 50, [248, 220, 206, 255]);
    fillRect(source, 30, 52, 20, 4, [235, 195, 185, 255]); // subtle nose/cheek shading visible below bangs
    // Crisp bangs (12..68, 12..36) covering the top of the face
    fillRect(source, 12, 12, 56, 24, [62, 50, 125, 255]);
    fillRect(source, 24, 18, 12, 6, [110, 95, 180, 255]); // crisp hair highlight on bangs

    const fgData = new Uint8Array(W * H);
    for (let y = 12; y < 70; y++) for (let x = 12; x < 68; x++) fgData[y * W + x] = 1;
    const foreground = { data: fgData, width: W, height: H };

    // AI face: slightly warmer/dimmer color drift (-14, -12, -10) everywhere, including AI-inpainted forehead under bangs
    const aiFace = createImage(50, 50);
    fillRect(aiFace, 0, 0, 50, 50, [234, 208, 196, 255]);
    // AI front_hair: softened/blurred bangs without the crisp highlight
    const aiBangs = createImage(56, 24);
    fillRect(aiBangs, 0, 0, 56, 24, [72, 60, 134, 255]);

    const layers = [
      { id: 'face', image: aiFace, x: 15, y: 20, z: 7 },
      { id: 'front_hair', image: aiBangs, x: 12, y: 12, z: 11 },
    ];

    const qaBefore = evaluateCompositeQA(layers, source, { foreground });
    const stats = restoreVisibleSourcePixels(layers, source);
    const qaAfter = evaluateCompositeQA(layers, source, { foreground });

    expect(stats.layersProcessed).toBe(2);
    expect(stats.restoredPixels).toBeGreaterThan(2000);
    // Visible face detail at global (35, 53) -> local (20, 33) is restored 100% crisply from source
    const visFace = (33 * 50 + 20) * 4;
    expect([...aiFace.data.slice(visFace, visFace + 4)]).toEqual([235, 195, 185, 255]);
    // Occluded forehead under bangs at global (35, 24) -> local (20, 4) stays skin (NOT overwritten by purple bangs!)
    // AND was gently tone-matched closer to source skin (R > 234)!
    const occFace = (4 * 50 + 20) * 4;
    expect(aiFace.data[occFace]).toBeGreaterThan(240);
    expect(aiFace.data[occFace + 2]).toBeGreaterThan(198);
    // Visible bangs highlight at global (28, 20) -> local (16, 8) is restored crisply from source
    const visHair = (8 * 56 + 16) * 4;
    expect([...aiBangs.data.slice(visHair, visHair + 4)]).toEqual([110, 95, 180, 255]);

    // QA metrics show dramatic improvement in PSNR and L1
    expect(qaAfter.psnr).toBeGreaterThan(qaBefore.psnr + 10);
    expect(qaAfter.meanL1).toBeLessThan(qaBefore.meanL1 * 0.2);
    expect(qaAfter.passed).toBe(true);
  });

  it('stripOpaqueFlatBackdrop strips solid opaque white backdrop on eye_iris while leaving transparent PNGs untouched', () => {
    // Opaque white backdrop PNG with two dark irises inside
    const opaqueImg = createImage(80, 40);
    fillRect(opaqueImg, 0, 0, 80, 40, [255, 255, 255, 255]);
    fillRect(opaqueImg, 16, 12, 14, 14, [130, 40, 50, 255]);
    fillRect(opaqueImg, 50, 12, 14, 14, [130, 40, 50, 255]);
    expect(stripOpaqueFlatBackdrop(opaqueImg)).toBe(true);
    // Border white is now transparent, while both dark irises remain fully opaque
    expect(opaqueImg.data[(0 * 80 + 0) * 4 + 3]).toBe(0);
    expect(opaqueImg.data[(18 * 80 + 22) * 4 + 3]).toBe(255);
    expect(opaqueImg.data[(18 * 80 + 56) * 4 + 3]).toBe(255);

    // Genuinely transparent PNG is left completely untouched
    const transpImg = createImage(80, 40);
    fillRect(transpImg, 16, 12, 14, 14, [130, 40, 50, 255]);
    expect(stripOpaqueFlatBackdrop(transpImg)).toBe(false);
    expect(transpImg.data[(18 * 80 + 22) * 4 + 3]).toBe(255);
  });

  it('ensureEyeIrisesInSclera recovers missing/blank irises from source, snaps drifted irises back into sclera, and leaves healthy irises untouched', () => {
    const makeSolid = (w: number, h: number, rgba: [number, number, number, number]) => {
      const img = createImage(w, h);
      fillRect(img, 0, 0, w, h, rgba);
      return img;
    };
    const W = 120;
    const H = 80;
    const source = createImage(W, H);
    fillRect(source, 0, 0, W, H, [242, 220, 214, 255]); // face skin
    // Left eyeball (20..50, 25..47) with crimson iris (28..42, 28..44)
    fillRect(source, 20, 25, 30, 22, [248, 245, 248, 255]);
    fillRect(source, 28, 28, 14, 16, [138, 42, 52, 255]);
    // Right eyeball (70..100, 28..50) with crimson iris (78..92, 31..47)
    fillRect(source, 70, 28, 30, 22, [248, 245, 248, 255]);
    fillRect(source, 78, 31, 14, 16, [138, 42, 52, 255]);

    const scleraL = { id: 'eye_l_sclera', image: makeSolid(30, 22, [248, 245, 248, 255]), name: 'L sclera', x: 20, y: 25, z: 9 };
    const scleraR = { id: 'eye_r_sclera', image: makeSolid(30, 22, [248, 245, 248, 255]), name: 'R sclera', x: 70, y: 28, z: 9 };

    // Case 1: Both irises missing (empty eye_iris output) -> recovered cleanly from source inside each sclera
    const recMissing = ensureEyeIrisesInSclera([scleraL, scleraR], source);
    expect(recMissing.recoveredSides).toEqual(['l', 'r']);
    const irisL = recMissing.parts.find((p) => p.id === 'eye_l_iris')!;
    const irisR = recMissing.parts.find((p) => p.id === 'eye_r_iris')!;
    expect(irisL).toBeDefined();
    expect(irisR).toBeDefined();
    expect(irisL.clippingId).toBe('eye_l_sclera');
    expect(irisR.clippingId).toBe('eye_r_sclera');
    expect(irisL.x).toBeGreaterThanOrEqual(26);
    expect(irisL.x).toBeLessThanOrEqual(30);
    expect(irisR.x).toBeGreaterThanOrEqual(76);
    expect(irisR.x).toBeLessThanOrEqual(80);
    // Recovered iris preserves crimson RGB
    const midL = (Math.floor(irisL.image.height / 2) * irisL.image.width + Math.floor(irisL.image.width / 2)) * 4;
    expect(irisL.image.data[midL]).toBe(138);
    expect(irisL.image.data[midL + 1]).toBe(42);

    // Case 2: Left iris drifted 35px away (completely clipped out by sclera) -> snapped right back into sclera
    const driftedL = { id: 'eye_l_iris', image: makeSolid(14, 16, [138, 42, 52, 255]), name: 'L iris', x: 0, y: 0, z: 9.1, clippingId: 'eye_l_sclera' };
    const healthyR = { id: 'eye_r_iris', image: makeSolid(14, 16, [138, 42, 52, 255]), name: 'R iris', x: 78, y: 31, z: 9.1, clippingId: 'eye_r_sclera' };
    const recSnap = ensureEyeIrisesInSclera([scleraL, scleraR, driftedL, healthyR], source);
    expect(recSnap.snappedSides).toEqual(['l']);
    expect(recSnap.recoveredSides).toEqual([]);
    const snappedL = recSnap.parts.find((p) => p.id === 'eye_l_iris')!;
    expect(Math.abs(snappedL.x - 28)).toBeLessThanOrEqual(2);
    expect(Math.abs(snappedL.y - 28)).toBeLessThanOrEqual(2);

    // Case 3: Both irises healthy -> untouched
    const healthyL = { id: 'eye_l_iris', image: makeSolid(14, 16, [138, 42, 52, 255]), name: 'L iris', x: 28, y: 28, z: 9.1, clippingId: 'eye_l_sclera' };
    const recHealthy = ensureEyeIrisesInSclera([scleraL, scleraR, healthyL, healthyR], source);
    expect(recHealthy.recoveredSides).toEqual([]);
    expect(recHealthy.snappedSides).toEqual([]);
  });

  it('stripOpaqueFlatBackdrop strips baked fake PNG checkerboards while preserving colored eye layers', () => {
    const img = createImage(80, 40);
    for (let y = 0; y < 40; y++) {
      for (let x = 0; x < 80; x++) {
        const isLight = (((x >> 3) + (y >> 3)) & 1) === 0;
        const v = isLight ? 255 : 204;
        img.data.set([v, v, v, 255], (y * 80 + x) * 4);
      }
    }
    fillRect(img, 16, 12, 14, 14, [130, 40, 50, 255]);
    fillRect(img, 50, 12, 14, 14, [130, 40, 50, 255]);
    expect(stripOpaqueFlatBackdrop(img)).toBe(true);
    expect(img.data[3]).toBe(0);
    expect(img.data[(0 * 80 + 10) * 4 + 3]).toBe(0);
    expect(img.data[(18 * 80 + 22) * 4 + 3]).toBe(255);
    expect(img.data[(18 * 80 + 56) * 4 + 3]).toBe(255);
  });

  it('sanitizeEyeHighlightsInSclera drops opaque highlight blankets covering sclera/iris while preserving small specular dots', () => {
    const makeSolid = (w: number, h: number, rgba: [number, number, number, number]) => {
      const img = createImage(w, h);
      fillRect(img, 0, 0, w, h, rgba);
      return img;
    };
    const scleraL = { id: 'eye_l_sclera', image: makeSolid(32, 22, [248, 245, 248, 255]), name: 'L sclera', x: 20, y: 25, z: 9 };
    const scleraR = { id: 'eye_r_sclera', image: makeSolid(32, 22, [248, 245, 248, 255]), name: 'R sclera', x: 70, y: 28, z: 9 };
    const irisL = { id: 'eye_l_iris', image: makeSolid(16, 18, [30, 80, 190, 255]), name: 'L iris', x: 28, y: 27, z: 9.1, clippingId: 'eye_l_sclera' };
    const irisR = { id: 'eye_r_iris', image: makeSolid(16, 18, [30, 80, 190, 255]), name: 'R iris', x: 78, y: 30, z: 9.1, clippingId: 'eye_r_sclera' };
    const badHlL = { id: 'eye_l_highlight', image: makeSolid(100, 80, [255, 255, 255, 255]), name: 'L highlight', x: 0, y: 0, z: 9.2, clippingId: 'eye_l_sclera' };
    const goodHlR = { id: 'eye_r_highlight', image: makeSolid(4, 4, [255, 255, 255, 255]), name: 'R highlight', x: 82, y: 34, z: 9.2, clippingId: 'eye_r_sclera' };

    const res = sanitizeEyeHighlightsInSclera([scleraL, scleraR, irisL, irisR, badHlL, goodHlR]);
    expect(res.droppedSides).toEqual(['l']);
    expect(res.parts.some((p) => p.id === 'eye_l_highlight')).toBe(false);
    expect(res.parts.some((p) => p.id === 'eye_r_highlight')).toBe(true);
  });

  it('alignEyeScleraToPeers snaps a downward-drifted sclera back into the lash-framed eye socket and keeps lower lashes out of fallback iris extraction', () => {
    const W = 120;
    const H = 80;
    const source = createImage(W, H);
    fillRect(source, 0, 0, W, H, [238, 206, 198, 255]); // warm peach face skin
    // Real left eye socket at x=20..56, y=22..44: white sclera, blue iris, dark upper & lower lashes
    fillRect(source, 20, 22, 36, 22, [248, 248, 252, 255]);
    fillRect(source, 30, 24, 16, 18, [38, 112, 205, 255]); // blue iris
    fillRect(source, 18, 19, 40, 4, [38, 20, 22, 255]); // upper lash line
    fillRect(source, 22, 43, 32, 3, [120, 62, 56, 255]); // lower lash line

    // Accurately aligned lashes layer enclosing the real eye socket
    const lashesImg = createImage(40, 27);
    fillRect(lashesImg, 0, 0, 40, 4, [38, 20, 22, 255]); // y=19..23
    fillRect(lashesImg, 4, 24, 32, 3, [120, 62, 56, 255]); // y=43..46
    const lashesL = { id: 'eye_l_lashes', image: lashesImg, name: 'L lashes', x: 18, y: 19, z: 9.3 };

    // Drifted sclera (shifted +9px down onto the cheek!)
    const scleraImg = createImage(36, 22);
    fillRect(scleraImg, 0, 0, 36, 22, [248, 248, 252, 255]);
    const driftedScleraL = { id: 'eye_l_sclera', image: scleraImg, name: 'L sclera', x: 20, y: 31, z: 9 };

    // Aligned iris at its true location
    const irisImg = createImage(16, 18);
    fillRect(irisImg, 0, 0, 16, 18, [38, 112, 205, 255]);
    const irisL = { id: 'eye_l_iris', image: irisImg, name: 'L iris', x: 30, y: 24, z: 9.1, clippingId: 'eye_l_sclera' };

    const aligned = alignEyeScleraToPeers([driftedScleraL, irisL, lashesL], source);
    expect(aligned.alignedSides).toEqual(['l']);
    const fixedSclera = aligned.parts.find((p) => p.id === 'eye_l_sclera')!;
    expect(Math.abs(fixedSclera.y - 22)).toBeLessThanOrEqual(2);
    expect(Math.abs(fixedSclera.x - 20)).toBeLessThanOrEqual(2);

    // Fallback iris extraction must exclude lower lashes (y=43..46) even when sclera extends down to the lash rim
    const tallSclera = { id: 'eye_l_sclera', image: createImage(36, 26), name: 'L sclera', x: 20, y: 21, z: 9 };
    fillRect(tallSclera.image, 0, 0, 36, 26, [248, 248, 252, 255]);
    const rec = ensureEyeIrisesInSclera([tallSclera, lashesL], source);
    const extractedIris = rec.parts.find((p) => p.id === 'eye_l_iris')!;
    expect(extractedIris).toBeDefined();
    // Bottom of extracted iris must NOT include the lower lash strip (y=43..46)
    expect(extractedIris.y + extractedIris.image.height).toBeLessThanOrEqual(43);
  });

  it('extendNeckUnderFace extends body neck skin upward strictly inside face interior without leaking outside face silhouette', () => {
    const faceImg = createImage(80, 80);
    fillRect(faceImg, 0, 0, 80, 80, [242, 224, 220, 255]); // face at (60..140, 40..120)
    const bodyImg = createImage(100, 100);
    // Neck stops cleanly at y=120 (exact bottom of chin, zero upward overlap!)
    fillRect(bodyImg, 34, 0, 32, 30, [238, 218, 214, 255]); // neck at global (84..116, 120..150)
    fillRect(bodyImg, 0, 30, 100, 70, [180, 30, 40, 255]); // torso/dress at global (50..150, 150..220)

    const layout = {
      axisX: 100,
      bounds: { x: 40, y: 20, w: 120, h: 200 },
      eyeL: { x: 74, y: 72, w: 16, h: 12 },
      eyeR: { x: 110, y: 72, w: 16, h: 12 },
      face: { x: 60, y: 40, w: 80, h: 80 },
      mouth: { x: 92, y: 102, w: 16, h: 6 },
      neckY: 120,
    };
    const parts = [
      { id: 'body', name: 'Body', image: bodyImg, x: 50, y: 120, z: 3 },
      { id: 'face', name: 'Face', image: faceImg, x: 60, y: 40, z: 7 },
    ];

    const res = extendNeckUnderFace(parts, layout);
    expect(res.extended).toBe(true);
    const nextBody = res.parts.find((p) => p.id === 'body')!;
    // Neck now extends at least 12px upward behind face (y <= 108)
    expect(nextBody.y).toBeLessThanOrEqual(108);
    // At global (100, 112) inside face & neck column: opaque neck skin
    const ly = 112 - nextBody.y;
    const lx = 100 - nextBody.x;
    const o = (ly * nextBody.image.width + lx) * 4;
    expect(nextBody.image.data[o + 3]).toBeGreaterThan(200);
    expect(nextBody.image.data[o]).toBeGreaterThan(200);
    // Outside neck column at global (62, 112): stays transparent (does NOT fill cheeks!)
    const cheekO = (ly * nextBody.image.width + (62 - nextBody.x)) * 4;
    expect(nextBody.image.data[cheekO + 3]).toBe(0);
  });

  it('refinePlacedLayer does not isotropically shrink a featureless face oval surrounded by dark hair', () => {
    const W = 160;
    const H = 160;
    const source = createImage(W, H);
    fillRect(source, 0, 0, W, H, [120, 35, 32, 255]); // dark red hair surrounding face
    // Real face at (40..120, 40..120) with dark red bangs over top 24px and dark eyes/mouth inside
    fillRect(source, 40, 40, 80, 80, [242, 224, 220, 255]);
    fillRect(source, 40, 40, 80, 24, [130, 40, 36, 255]); // bangs over forehead
    fillRect(source, 54, 72, 16, 12, [40, 45, 90, 255]); // left eye
    fillRect(source, 90, 72, 16, 12, [40, 45, 90, 255]); // right eye

    // Featureless porcelain face base at exact (40..120, 40..120)
    const face = createImage(80, 80);
    fillRect(face, 0, 0, 80, 80, [242, 224, 220, 255]);

    const refined = refinePlacedLayer('face', face, 40, 40, { source });
    expect(refined).not.toBeNull();
    // Must preserve full 80x80 jawline size (NEVER shrink to 75x75!)
    expect(refined!.image.width).toBe(80);
    expect(refined!.image.height).toBe(80);
  });

  it('stripOpaqueFlatBackdrop with stripEnclosedHoles clears trapped white interior pocket inside a lip ring', () => {
    const img = createImage(60, 40);
    fillRect(img, 0, 0, 60, 40, [255, 255, 255, 255]); // opaque white backdrop
    // Closed pink lip ring at (14..46, 12..28) enclosing a pure-white mouth interior at (20..40, 16..24)
    fillRect(img, 14, 12, 32, 16, [215, 118, 126, 255]);
    fillRect(img, 20, 16, 20, 8, [255, 255, 255, 255]);

    expect(stripOpaqueFlatBackdrop(img, 28, { stripEnclosedHoles: true })).toBe(true);
    // Outer white cleared
    expect(img.data[3]).toBe(0);
    // Pink lip ring preserved
    expect(img.data[(13 * 60 + 25) * 4 + 3]).toBe(255);
    // Trapped pure-white interior pocket ALSO cleared!
    expect(img.data[(20 * 60 + 30) * 4 + 3]).toBe(0);
  });

  it('refinePlacedLayer nose_shadow never copies saturated dark red hair pixels onto a soft skin nose shadow', () => {
    const source = createImage(80, 80);
    fillRect(source, 0, 0, 80, 80, [242, 224, 220, 255]);
    // Soft nose shadow at (34..42, 34..38) with a dark red hair tip touching (40..44, 34..38)
    fillRect(source, 34, 34, 6, 4, [198, 168, 164, 255]);
    fillRect(source, 40, 34, 4, 4, [112, 32, 38, 255]);

    const nose = createImage(10, 4);
    fillRect(nose, 0, 0, 10, 4, [202, 174, 170, 220]);
    const refined = refinePlacedLayer('nose_shadow', nose, 34, 34, { source });
    expect(refined).not.toBeNull();
    // Clean nose pixel at x=2 copies crisp source nose shadow
    const okP = (1 * 10 + 2) * 4;
    expect(refined!.image.data[okP]).toBe(198);
    // Pixel overlapping the dark red hair tip at x=7 does NOT turn dark red!
    const hairP = (1 * 10 + 7) * 4;
    expect(refined!.image.data[hairP]).toBeGreaterThan(170);
    expect(refined!.image.data[hairP + 1]).toBeGreaterThan(140);
  });

  it('extendNeckUnderFace bridges a pre-existing 6px rest-pose gap between neck and chin and extends behind face', () => {
    const faceImg = createImage(80, 80);
    fillRect(faceImg, 0, 0, 80, 80, [242, 224, 220, 255]); // face at (60..140, 40..120)
    const bodyImg = createImage(100, 100);
    // Neck starts at y=126 — leaving a 6px gap below face bottom (y=120)!
    fillRect(bodyImg, 34, 0, 32, 30, [238, 218, 214, 255]);
    fillRect(bodyImg, 0, 30, 100, 70, [180, 30, 40, 255]);

    const layout = {
      axisX: 100,
      bounds: { x: 40, y: 20, w: 120, h: 200 },
      eyeL: { x: 74, y: 72, w: 16, h: 12 },
      eyeR: { x: 110, y: 72, w: 16, h: 12 },
      face: { x: 60, y: 40, w: 80, h: 80 },
      mouth: { x: 92, y: 102, w: 16, h: 6 },
      neckY: 120,
    };
    const res = extendNeckUnderFace(
      [
        { id: 'body', name: 'Body', image: bodyImg, x: 50, y: 126, z: 3 },
        { id: 'face', name: 'Face', image: faceImg, x: 60, y: 40, z: 7 },
      ],
      layout,
    );
    expect(res.extended).toBe(true);
    const nextBody = res.parts.find((p) => p.id === 'body')!;
    // Both the 6px gap at y=123 AND the hidden plug inside face at y=110 must now be opaque neck skin
    for (const gy of [123, 110]) {
      const o = ((gy - nextBody.y) * nextBody.image.width + (100 - nextBody.x)) * 4;
      expect(nextBody.image.data[o + 3]).toBeGreaterThan(200);
    }
  });

  it('restoreVisibleSourcePixels keeps face clean skin inside a hollow mouth_lip opening without baking a ghost mouth', () => {
    const W = 120;
    const H = 120;
    const source = createImage(W, H);
    fillRect(source, 0, 0, W, H, [242, 224, 222, 255]);
    // Original pale-pink mouth with white tooth in source at (46..74, 72..84)
    fillRect(source, 46, 72, 28, 12, [214, 152, 156, 255]);
    fillRect(source, 52, 75, 16, 6, [252, 248, 248, 255]);

    const face = createImage(100, 100);
    fillRect(face, 0, 0, 100, 100, [240, 222, 220, 255]); // clean featureless skin
    // Hollow mouth_lip ring around (46..74, 72..84) with transparent interior (52..68, 75..81)
    const mouthLip = createImage(28, 12);
    fillRect(mouthLip, 0, 0, 28, 12, [214, 152, 156, 255]);
    fillRect(mouthLip, 6, 3, 16, 6, [0, 0, 0, 0]);

    restoreVisibleSourcePixels(
      [
        { id: 'face', image: face, x: 10, y: 10, z: 7 },
        { id: 'mouth_lip', image: mouthLip, x: 46, y: 72, z: 9.4 },
      ],
      source,
    );
    // Center of mouth opening on `face` (global 60, 78 -> local 50, 68) must stay clean skin, NOT turn white tooth!
    const o = (68 * face.width + 50) * 4;
    expect(face.data[o]).toBeLessThan(246);
    expect(face.data[o + 1]).toBeLessThan(232);
  });

  it('refinePlacedLayer prunes hallucinated dark-red lip marks on nose_shadow and disconnected source-contradicting blobs on mouth_lip', () => {
    const source = createImage(100, 100);
    fillRect(source, 0, 0, 100, 100, [242, 226, 224, 255]);
    // Soft nose shadow at (42..54, 42..48)
    fillRect(source, 42, 42, 12, 6, [202, 174, 170, 255]);
    // Real mouth at (38..62, 66..74)
    fillRect(source, 38, 66, 24, 8, [214, 146, 150, 255]);

    // Hallucinated nose_shadow with a dark-red upside-down lip directly below the nostrils (y=50..56)
    const nose = createImage(24, 20);
    fillRect(nose, 4, 2, 12, 6, [202, 174, 170, 240]); // real nose shadow
    fillRect(nose, 2, 12, 18, 6, [132, 22, 28, 255]); // hallucinated dark red lip under nose!
    const refinedNose = refinePlacedLayer('nose_shadow', nose, 38, 40, { source });
    expect(refinedNose).not.toBeNull();
    // Bottom of refined nose_shadow must NOT extend down to y=56 where the hallucinated red lip was
    expect(refinedNose!.y + refinedNose!.image.height).toBeLessThanOrEqual(50);

    // Hallucinated mouth_lip containing BOTH the real mouth AND a disconnected dark-red decoy lip up under the nose
    const lip = createImage(32, 34);
    fillRect(lip, 4, 2, 18, 6, [132, 22, 28, 255]); // decoy dark-red lip under nose (y=46..52)
    fillRect(lip, 4, 22, 24, 8, [214, 146, 150, 255]); // real mouth (y=66..74)
    const refinedLip = refinePlacedLayer('mouth_lip', lip, 34, 44, { source });
    expect(refinedLip).not.toBeNull();
    expect(refinedLip!.y).toBeGreaterThanOrEqual(62);
  });

  it('extendArmUnderBody heals a pinched rear arm_r behind body without leaking outside body and preserves shoulder pivot', () => {
    const bodyImg = createImage(120, 220);
    // Torso/bust occupying global x=60..180, y=80..300
    fillRect(bodyImg, 0, 0, 120, 220, [175, 24, 34, 255]);

    // Pinched right arm at global x=180..224, y=90..290 (height 200)
    // - y=0..16: shoulder cap (18px wide)
    // - y=16..76: severely pinched along bust edge (only 3px wide!)
    // - y=76..155: full crimson sleeve (40px wide, x=0..40)
    // - y=155..200: cuff & hand (24px wide)
    const armImg = createImage(44, 200);
    fillRect(armImg, 0, 0, 18, 16, [235, 205, 200, 255]);
    fillRect(armImg, 0, 16, 3, 60, [150, 20, 28, 255]);
    fillRect(armImg, 0, 76, 40, 80, [156, 22, 30, 255]);
    fillRect(armImg, 8, 156, 24, 44, [235, 205, 200, 255]);

    const layout = {
      axisX: 120,
      bounds: { x: 40, y: 20, w: 200, h: 300 },
      eyeL: { x: 96, y: 46, w: 14, h: 10 },
      eyeR: { x: 130, y: 46, w: 14, h: 10 },
      face: { x: 84, y: 24, w: 72, h: 56 },
      mouth: { x: 112, y: 66, w: 16, h: 6 },
      neckY: 80,
    };
    const origPivot = { x: 184, y: 106 };
    const parts = [
      { id: 'back_hair', name: 'Back Hair', image: createImage(10, 10), x: 80, y: 20, z: 1 },
      { id: 'body', name: 'Body', image: bodyImg, x: 60, y: 80, z: 3 },
      { id: 'arm_r', name: 'Right Arm', image: armImg, x: 180, y: 90, z: 4.5, pivot: origPivot },
    ];

    const res = extendArmUnderBody(parts, layout);
    expect(res.extendedSides).toEqual(['r']);
    const healed = res.parts.find((p) => p.id === 'arm_r')!;
    // Extended leftward strictly behind body (x < 180), tucked behind body (z < 3), pivot preserved
    expect(healed.x).toBeLessThanOrEqual(155);
    expect(healed.z).toBeLessThan(3);
    expect(healed.pivot).toEqual(origPivot);

    // At pinched upper-arm row (global y=135, inside body at x=165): now opaque crimson sleeve!
    const lx = 165 - healed.x;
    const ly = 135 - healed.y;
    const o = (ly * healed.image.width + lx) * 4;
    expect(healed.image.data[o + 3]).toBeGreaterThan(200);
    expect(healed.image.data[o]).toBeGreaterThan(110);
    expect(healed.image.data[o + 1]).toBeLessThan(40);
  });

  it('extendArmUnderBody heals subdivided saved arm_r_upper using forearm width while leaving front-crossing hand-on-hip arm_l untouched', () => {
    const bodyImg = createImage(120, 220);
    fillRect(bodyImg, 0, 0, 120, 220, [175, 24, 34, 255]); // global x=60..180, y=80..300

    // Subdivided pinched right arm (upper pinched to 3px, forearm full 38px)
    const upperR = createImage(20, 90);
    fillRect(upperR, 0, 0, 16, 14, [235, 205, 200, 255]);
    fillRect(upperR, 0, 14, 3, 76, [152, 20, 28, 255]);
    const forearmR = createImage(38, 70);
    fillRect(forearmR, 0, 0, 38, 70, [156, 22, 30, 255]);
    const handR = createImage(24, 40);
    fillRect(handR, 0, 0, 24, 40, [235, 205, 200, 255]);

    // Front-crossing left arm (hand rests on hip INSIDE body at x=60..92, y=180..240!)
    const armL = createImage(52, 160);
    fillRect(armL, 48, 0, 4, 60, [152, 20, 28, 255]); // thin upper part
    fillRect(armL, 12, 60, 40, 100, [156, 22, 30, 255]); // forearm/hand crossing into body (global x=52..92!)

    const layout = {
      axisX: 120,
      bounds: { x: 40, y: 20, w: 200, h: 300 },
      eyeL: { x: 96, y: 46, w: 14, h: 10 },
      eyeR: { x: 130, y: 46, w: 14, h: 10 },
      face: { x: 84, y: 24, w: 72, h: 56 },
      mouth: { x: 112, y: 66, w: 16, h: 6 },
      neckY: 80,
    };
    const parts = [
      { id: 'back_hair', name: 'Back Hair', image: createImage(10, 10), x: 80, y: 20, z: 1 },
      { id: 'body', name: 'Body', image: bodyImg, x: 60, y: 80, z: 3 },
      { id: 'arm_l', name: 'Left Arm', image: armL, x: 40, y: 90, z: 4.5 },
      { id: 'arm_r_upper', name: 'R Upper', image: upperR, x: 180, y: 90, z: 4.5 },
      { id: 'arm_r_forearm', name: 'R Forearm', image: forearmR, x: 180, y: 175, z: 4.54 },
      { id: 'arm_r_hand', name: 'R Hand', image: handR, x: 188, y: 242, z: 4.58 },
    ];

    const res = extendArmUnderBody(parts, layout);
    // Only rear pinched right arm is healed & tucked; front-crossing left arm stays in front of body untouched!
    expect(res.extendedSides).toEqual(['r']);
    const nextArmL = res.parts.find((p) => p.id === 'arm_l')!;
    expect(nextArmL.z).toBe(4.5);
    expect(nextArmL.image.width).toBe(52);

    const nextUpperR = res.parts.find((p) => p.id === 'arm_r_upper')!;
    const nextForearmR = res.parts.find((p) => p.id === 'arm_r_forearm')!;
    const nextHandR = res.parts.find((p) => p.id === 'arm_r_hand')!;
    expect(nextUpperR.x).toBeLessThanOrEqual(155);
    expect(nextUpperR.z).toBeLessThan(3);
    expect(nextForearmR.z).toBeLessThan(3);
    expect(nextHandR.z).toBeLessThan(3);
    expect(nextUpperR.z).toBeLessThan(nextForearmR.z);
    expect(nextForearmR.z).toBeLessThan(nextHandR.z);
  });

  it('restoreVisibleSourcePixels never stamps blue eye ghosts or dark bang rim outlines onto face', () => {
    const W = 120;
    const H = 120;
    const source = createImage(W, H);
    fillRect(source, 0, 0, W, H, [242, 224, 222, 255]);
    // Dark red bang fringe extending 2px below front_hair layer at y=36..38
    fillRect(source, 20, 12, 80, 26, [132, 34, 32, 255]);
    // Blue iris in source at (34..50, 56..68), with eye_l_iris layer slightly inset so lower 2px of iris is exposed
    fillRect(source, 34, 56, 16, 12, [92, 162, 224, 255]);

    const face = createImage(90, 90);
    fillRect(face, 0, 0, 90, 90, [240, 222, 220, 255]); // clean porcelain skin
    const frontHair = createImage(80, 24);
    fillRect(frontHair, 0, 0, 80, 24, [132, 34, 32, 255]); // stops at y=36 (2px shy of source bang edge at y=38)
    const eyeIris = createImage(16, 10);
    fillRect(eyeIris, 0, 0, 16, 10, [92, 162, 224, 255]); // stops at y=66 (2px shy of source iris bottom at y=68)

    restoreVisibleSourcePixels(
      [
        { id: 'face', image: face, x: 15, y: 15, z: 7 },
        { id: 'eye_l_iris', image: eyeIris, x: 34, y: 56, z: 9.1 },
        { id: 'front_hair', image: frontHair, x: 20, y: 12, z: 11 },
      ],
      source,
    );

    // Bangs rim pixel at global (50, 37) -> local (35, 22) must stay clean skin, NOT dark red fringe!
    const rimO = (22 * face.width + 35) * 4;
    expect(face.data[rimO]).toBeGreaterThan(220);
    expect(face.data[rimO + 1]).toBeGreaterThan(200);

    // Lower eye iris pixel at global (42, 67) -> local (27, 52) must stay clean skin, NOT blue iris ghost!
    const eyeO = (52 * face.width + 27) * 4;
    expect(face.data[eyeO]).toBeGreaterThan(220);
    expect(face.data[eyeO] - face.data[eyeO + 2]).toBeGreaterThanOrEqual(0);
  });

  it('cleanFaceFeatureResidue harmonically erases residual blue iris ghosts on face while preserving clean skin', () => {
    const face = createImage(100, 100);
    fillRect(face, 0, 0, 100, 100, [242, 224, 222, 255]);
    // Residual blue eye crescent baked into face at local (26..42, 42..52)
    fillRect(face, 26, 42, 16, 10, [104, 174, 228, 255]);

    const parts = [
      { id: 'face', name: 'Face', image: face, x: 20, y: 20, z: 7 },
      { id: 'eye_l_iris', name: 'L Iris', image: createImage(18, 12), x: 45, y: 61, z: 9.1 },
    ];
    const boxes = facialFeatureBoxesOf(parts);
    expect(cleanFaceFeatureResidue(face, 20, 20, boxes)).toBe(true);

    // Center of former blue iris ghost at local (34, 47) is now smooth warm skin
    const o = (47 * face.width + 34) * 4;
    expect(face.data[o]).toBeGreaterThan(225);
    expect(face.data[o + 1]).toBeGreaterThan(205);
    expect(face.data[o]).toBeGreaterThan(face.data[o + 2]);
  });

  it('extendHairRootsUnderParent extends flat-cut hair_tip_r root upward under hair_side_r and fills bust-cut inner edge behind body', () => {
    const frontHair = createImage(120, 60);
    fillRect(frontHair, 0, 0, 120, 60, [152, 44, 38, 255]); // global (40..160, 20..80)
    const sideR = createImage(40, 80);
    fillRect(sideR, 0, 0, 40, 80, [156, 46, 40, 255]); // global (130..170, 60..140)
    const bodyImg = createImage(100, 160);
    fillRect(bodyImg, 0, 0, 100, 160, [180, 28, 36, 255]); // global (50..150, 110..270)
    // Flat-cut hair_tip_r starting at y=140 right below sideR, with inner left edge cut straight along body x=150!
    const tipR = createImage(32, 90);
    fillRect(tipR, 0, 0, 28, 90, [148, 42, 36, 255]); // global (150..178, 140..230)

    const layout = {
      axisX: 100,
      bounds: { x: 40, y: 20, w: 140, h: 250 },
      eyeL: { x: 76, y: 54, w: 14, h: 10 },
      eyeR: { x: 110, y: 54, w: 14, h: 10 },
      face: { x: 64, y: 30, w: 72, h: 72 },
      mouth: { x: 92, y: 84, w: 16, h: 6 },
      neckY: 104,
    };
    const parts = [
      { id: 'back_hair', name: 'Back Hair', image: createImage(10, 10), x: 60, y: 20, z: 1 },
      { id: 'body', name: 'Body', image: bodyImg, x: 50, y: 110, z: 3 },
      { id: 'hair_tip_r', name: 'Right Hair Tips', image: tipR, x: 150, y: 140, z: 5 },
      { id: 'hair_side_r', name: 'Right Side Hair', image: sideR, x: 130, y: 60, z: 10.5 },
      { id: 'front_hair', name: 'Front Hair', image: frontHair, x: 40, y: 20, z: 11 },
    ];

    const res = extendHairRootsUnderParent(parts, layout);
    expect(res.extendedIds).toContain('hair_tip_r');
    const nextTip = res.parts.find((p) => p.id === 'hair_tip_r')!;
    // Root extended upward behind hair_side_r (y < 130)
    expect(nextTip.y).toBeLessThanOrEqual(128);
    // Inner edge extended leftward behind body (x < 142) and tucked cleanly behind body (z < 3)
    expect(nextTip.x).toBeLessThanOrEqual(142);
    expect(nextTip.z).toBeLessThan(3);
  });

  it('carveDuplicateLimbsFromBody erases duplicate thighs & protruding ghost right hand off body while preserving red dress and white fur hem', () => {
    // Red Santa dress on body (x=60..180, y=60..220) PLUS accidental duplicate thighs (y=220..320) AND ghost right hand (x=180..202, y=180..220)!
    const bodyImg = createImage(150, 260);
    fillRect(bodyImg, 0, 0, 120, 150, [180, 24, 34, 255]); // torso + upper dress (global x=60..180, y=60..210)
    fillRect(bodyImg, 0, 150, 120, 12, [248, 246, 250, 255]); // white fur trim hem (global y=210..222)
    fillRect(bodyImg, 18, 162, 34, 98, [236, 214, 218, 255]); // duplicate left thigh on body!
    fillRect(bodyImg, 68, 162, 34, 98, [236, 214, 218, 255]); // duplicate right thigh on body!
    fillRect(bodyImg, 120, 120, 22, 40, [238, 214, 216, 255]); // protruding ghost right hand on body (global x=180..202, y=180..220)!

    const skirtImg = createImage(124, 92);
    fillRect(skirtImg, 0, 0, 124, 80, [182, 26, 36, 255]); // global x=58..182, y=130..210
    fillRect(skirtImg, 0, 80, 124, 12, [248, 246, 250, 255]); // white fur trim hem (global y=210..222)

    const legL = createImage(34, 120);
    fillRect(legL, 0, 0, 34, 120, [236, 214, 218, 255]); // global x=78..112, y=200..320
    const legR = createImage(34, 120);
    fillRect(legR, 0, 0, 34, 120, [236, 214, 218, 255]); // global x=128..162, y=200..320
    const handR = createImage(22, 42);
    fillRect(handR, 0, 0, 22, 42, [236, 212, 214, 255]); // global x=182..204, y=178..220

    const layout = {
      axisX: 120,
      bounds: { x: 40, y: 20, w: 180, h: 300 },
      eyeL: { x: 96, y: 36, w: 14, h: 10 },
      eyeR: { x: 130, y: 36, w: 14, h: 10 },
      face: { x: 84, y: 20, w: 72, h: 40 },
      mouth: { x: 112, y: 50, w: 16, h: 6 },
      neckY: 60,
    };
    const parts = [
      { id: 'leg_l', name: 'Left Leg', image: legL, x: 78, y: 200, z: 2.8 },
      { id: 'leg_r', name: 'Right Leg', image: legR, x: 128, y: 200, z: 2.8 },
      { id: 'body', name: 'Body', image: bodyImg, x: 60, y: 60, z: 3 },
      { id: 'skirt', name: 'Skirt', image: skirtImg, x: 58, y: 130, z: 4 },
      { id: 'arm_r_hand', name: 'Right Hand', image: handR, x: 182, y: 178, z: 4.58 },
    ];

    const res = carveDuplicateLimbsFromBody(parts, layout);
    expect(res.carvedIds).toContain('body');
    const nextBody = res.parts.find((p) => p.id === 'body')!;
    const nextSkirt = res.parts.find((p) => p.id === 'skirt')!;
    // Duplicate thighs below skirt hem (y=222..320) are completely carved off body
    expect(nextBody.y + nextBody.image.height).toBeLessThanOrEqual(224);
    // Protruding ghost right hand (x=180..202) is carved off body
    expect(nextBody.x + nextBody.image.width).toBeLessThanOrEqual(182);
    // Skirt and its white fur trim hem remain 100% untouched!
    expect(nextSkirt.image.height).toBe(92);
    expect(nextSkirt.image.data[(86 * nextSkirt.image.width + 60) * 4 + 3]).toBe(255);
  });

  it('harmonizeFaceVariantsToFace strips warm peach eyelid skin block on eye_l_closed while preserving dark lashes and harmonizes mouth_a outer skin rim', () => {
    // Cool porcelain face
    const faceImg = createImage(120, 120);
    fillRect(faceImg, 0, 0, 120, 120, [224, 212, 222, 255]);

    // eye_l_closed with a big warm peach skin rectangle around a dark curved lash stroke
    const closedEye = createImage(40, 28);
    fillRect(closedEye, 0, 0, 40, 28, [236, 184, 160, 255]); // warm peach AI skin block!
    fillRect(closedEye, 6, 13, 28, 3, [54, 24, 22, 255]); // crisp dark lash stroke!

    // mouth_a with warm peach rim around dark crimson mouth + white teeth
    const mouthA = createImage(32, 26);
    fillRect(mouthA, 0, 0, 32, 26, [236, 184, 160, 255]); // warm peach outer skin rim
    fillRect(mouthA, 4, 4, 24, 18, [120, 42, 52, 255]); // dark crimson interior
    fillRect(mouthA, 8, 5, 16, 4, [250, 248, 250, 255]); // white teeth

    const parts = [
      { id: 'face', name: 'Face', image: faceImg, x: 20, y: 20, z: 7 },
      { id: 'eye_l_closed', name: 'L Eye Closed', image: closedEye, x: 35, y: 55, z: 10 },
      { id: 'mouth_a', name: 'Mouth A', image: mouthA, x: 64, y: 92, z: 10 },
    ];

    const res = harmonizeFaceVariantsToFace(parts);
    expect(res.harmonizedIds).toEqual(expect.arrayContaining(['eye_l_closed', 'mouth_a']));

    const nextClosed = res.parts.find((p) => p.id === 'eye_l_closed')!;
    // Warm peach skin block far above/below lash was stripped away, so height shrunk tightly around the lash!
    expect(nextClosed.image.height).toBeLessThan(18);
    // Dark lash stroke remains crisp and 100% opaque
    const midY = Math.floor(nextClosed.image.height / 2);
    const midX = Math.floor(nextClosed.image.width / 2);
    const lo = (midY * nextClosed.image.width + midX) * 4;
    expect(nextClosed.image.data[lo + 3]).toBe(255);
    expect(nextClosed.image.data[lo]).toBeLessThan(90);

    const nextMouth = res.parts.find((p) => p.id === 'mouth_a')!;
    // Outer rim pixel tone-matched toward cool face (blue channel lifted significantly vs warm 160)
    const rimB = nextMouth.image.data[(1 * nextMouth.image.width + 1) * 4 + 2];
    expect(rimB).toBeGreaterThan(188);
    // Interior crimson & white teeth remain untouched
    const teethO = (6 * nextMouth.image.width + 14) * 4;
    expect(nextMouth.image.data[teethO]).toBe(250);
    const cavO = (14 * nextMouth.image.width + 14) * 4;
    expect(nextMouth.image.data[cavO]).toBe(120);
  });

  it('pruneBogusResidualLimbAccessories drops hand/thigh residual shards while preserving genuine ornamental brooches', () => {
    const handShard = createImage(40, 60);
    fillRect(handShard, 0, 0, 40, 20, [242, 240, 244, 255]); // white cuff
    fillRect(handShard, 6, 20, 28, 40, [232, 202, 206, 255]); // hand skin

    const thighShard = createImage(30, 50);
    fillRect(thighShard, 0, 0, 30, 50, [234, 208, 212, 255]); // bare pink thigh triangle

    const goldBrooch = createImage(26, 26);
    fillRect(goldBrooch, 0, 0, 26, 26, [246, 198, 42, 255]); // genuine golden star charm

    const armR = createImage(44, 100);
    fillRect(armR, 0, 0, 44, 100, [180, 26, 36, 255]); // global x=180..224, y=120..220

    const parts = [
      { id: 'arm_r', name: 'Right Arm', image: armR, x: 180, y: 120, z: 4.5 },
      { id: 'acc_soft_body_res1', name: 'Gold Brooch', image: goldBrooch, x: 108, y: 150, z: 30 },
      { id: 'acc_soft_body_res2', name: 'Bogus Hand', image: handShard, x: 182, y: 180, z: 31 },
      { id: 'acc_soft_body_res3', name: 'Bogus Thigh', image: thighShard, x: 120, y: 240, z: 32 },
    ];

    const res = pruneBogusResidualLimbAccessories(parts);
    expect(res.removedIds).toEqual(expect.arrayContaining(['acc_soft_body_res2', 'acc_soft_body_res3']));
    expect(res.removedIds).not.toContain('acc_soft_body_res1');
    expect(res.parts.map((p) => p.id)).toEqual(['arm_r', 'acc_soft_body_res1']);
  });

  it('extendArmUnderBody never tucks an akimbo hand-on-hip arm behind body/skirt, and promoteOccludingArmSegments/restoreTuckedFrontHands keep front hands above skirt', () => {
    // Character with red torso + skirt and left arm bent akimbo (wide puffy elbow on left, hand resting on red skirt hip)
    const W = 260;
    const H = 320;
    const source = createImage(W, H);
    fillRect(source, 0, 0, W, H, [255, 255, 255, 255]);
    fillRect(source, 90, 60, 90, 100, [180, 26, 36, 255]); // body (90..180, 60..160)
    fillRect(source, 84, 150, 102, 110, [180, 26, 36, 255]); // skirt (84..186, 150..260)
    // Left arm akimbo: upper sleeve (64..92, 70..135), wide bent elbow/forearm (26..80, 125..185), pale hand on skirt (76..112, 162..196)
    fillRect(source, 64, 70, 28, 65, [180, 26, 36, 255]);
    fillRect(source, 26, 125, 54, 60, [180, 26, 36, 255]);
    fillRect(source, 76, 162, 36, 34, [238, 212, 216, 255]); // pale hand clearly visible over red skirt in source!

    const body = createImage(90, 100);
    fillRect(body, 0, 0, 90, 100, [180, 26, 36, 255]);
    const skirtWaist = createImage(102, 46);
    fillRect(skirtWaist, 0, 0, 102, 46, [180, 26, 36, 255]);
    const armL = createImage(86, 126);
    fillRect(armL, 38, 0, 28, 65, [180, 26, 36, 255]); // upper (global x=64..92, y=70..135)
    fillRect(armL, 0, 55, 54, 60, [180, 26, 36, 255]); // elbow/forearm (global x=26..80, y=125..185)
    fillRect(armL, 50, 92, 36, 34, [238, 212, 216, 255]); // hand (global x=76..112, y=162..196)

    const layout = {
      axisX: 135,
      bounds: { x: 26, y: 20, w: 180, h: 260 },
      eyeL: { x: 112, y: 36, w: 14, h: 10 },
      eyeR: { x: 144, y: 36, w: 14, h: 10 },
      face: { x: 100, y: 20, w: 70, h: 42 },
      mouth: { x: 128, y: 50, w: 14, h: 6 },
      neckY: 62,
    };

    const wholeParts = [
      { id: 'body', name: 'Body', image: body, x: 90, y: 60, z: 3 },
      { id: 'skirt_waist', name: 'Skirt Waist', image: skirtWaist, x: 84, y: 150, z: 4.04 },
      { id: 'arm_l', name: 'Left Arm', image: armL, x: 26, y: 70, z: 4.5 },
    ];
    // 1. extendArmUnderBody must NOT tuck the akimbo left arm behind body/skirt
    const ext = extendArmUnderBody(wholeParts, layout);
    expect(ext.extendedSides).not.toContain('l');
    expect(ext.parts.find((p) => p.id === 'arm_l')!.z).toBeGreaterThan(4.04);

    // 2. Even if arm_l_upper was tucked behind body (z=2.86), promoteOccludingArmSegments lifts arm_l_hand above skirt_waist using source
    const forearmImg = createImage(54, 60);
    fillRect(forearmImg, 0, 0, 54, 60, [180, 26, 36, 255]);
    const handImg = createImage(36, 34);
    fillRect(handImg, 0, 0, 36, 34, [238, 212, 216, 255]);
    const tuckedParts = [
      { id: 'body', name: 'Body', image: body, x: 90, y: 60, z: 3 },
      { id: 'skirt_waist', name: 'Skirt Waist', image: skirtWaist, x: 84, y: 150, z: 4.04 },
      { id: 'waist_ornament', name: 'Waist Ornament', image: createImage(10, 10), x: 130, y: 155, z: 4.8 },
      { id: 'arm_l_forearm', name: 'Left Forearm', image: forearmImg, x: 26, y: 125, z: 2.89 },
      { id: 'arm_l_hand', name: 'Left Hand', image: handImg, x: 76, y: 162, z: 2.92 },
    ];
    const promoted = promoteOccludingArmSegments(tuckedParts, source);
    expect(promoted.promotedIds).toContain('arm_l_hand');
    expect(promoted.parts.find((p) => p.id === 'arm_l_hand')!.z).toBeGreaterThan(4.04);

    // 3. restoreTuckedFrontHands heals already-saved tucked front hands even without original source image
    const restored = restoreTuckedFrontHands(tuckedParts);
    expect(restored.restoredIds).toContain('arm_l_hand');
    const restoredHandZ = restored.parts.find((p) => p.id === 'arm_l_hand')!.z;
    expect(restoredHandZ).toBeGreaterThan(4.04);
    expect(restoredHandZ).toBeLessThan(4.8);
  });

  it('carveDuplicateLimbsFromBody carves outer-protruding off-shoulder sleeve/shoulder cap off body while preserving collarbone/chest and harmonizes mouth_smile skin box', () => {
    // Torso (x=100..200, y=60..190) PLUS protruding duplicate left off-shoulder cap + white fur cuff (x=48..100, y=72..126)
    const bodyImg = createImage(152, 130);
    fillRect(bodyImg, 52, 0, 100, 130, [180, 26, 36, 255]); // torso core (global x=100..200, y=60..190)
    fillRect(bodyImg, 0, 12, 56, 34, [238, 214, 218, 255]); // duplicate left bare shoulder mound (global x=48..104)
    fillRect(bodyImg, 0, 46, 56, 20, [246, 244, 248, 255]); // duplicate left white fur off-shoulder cuff (global x=48..104)

    // Front left upper arm (z=4.5 > body.z=3) owning the real outer shoulder + white fur cuff + red sleeve
    const armLUpper = createImage(74, 96);
    fillRect(armLUpper, 12, 0, 62, 34, [238, 214, 218, 255]); // shoulder (global x=48..110, y=72..106)
    fillRect(armLUpper, 8, 34, 66, 20, [246, 244, 248, 255]); // fur cuff (global x=44..110, y=106..126)
    fillRect(armLUpper, 0, 54, 62, 42, [180, 26, 36, 255]); // red upper sleeve (global x=36..98, y=126..168)

    const layout = {
      axisX: 150,
      bounds: { x: 36, y: 20, w: 180, h: 200 },
      eyeL: { x: 126, y: 34, w: 14, h: 10 },
      eyeR: { x: 160, y: 34, w: 14, h: 10 },
      face: { x: 114, y: 18, w: 72, h: 42 },
      mouth: { x: 142, y: 48, w: 16, h: 6 },
      neckY: 60,
    };

    const res = carveDuplicateLimbsFromBody(
      [
        { id: 'body', name: 'Body', image: bodyImg, x: 48, y: 60, z: 3 },
        { id: 'arm_l_upper', name: 'Left Upper Arm', image: armLUpper, x: 36, y: 72, z: 4.5 },
      ],
      layout,
    );
    expect(res.carvedIds).toContain('body');
    const nextBody = res.parts.find((p) => p.id === 'body')!;
    // Protruding outer shoulder + fur cuff on x=48..96 was carved off body, while torso & medial underlap (>=98) remain intact!
    expect(nextBody.x).toBeGreaterThanOrEqual(92);
    expect(nextBody.x + nextBody.image.width).toBe(200);

    // Also verify mouth_smile rectangular grey/peach skin sticker is cleanly stripped around the lip line
    const faceImg = createImage(100, 100);
    fillRect(faceImg, 0, 0, 100, 100, [224, 214, 222, 255]);
    const mouthSmile = createImage(36, 26);
    fillRect(mouthSmile, 0, 0, 36, 26, [206, 198, 204, 255]); // faint grey skin rectangle!
    fillRect(mouthSmile, 8, 12, 20, 3, [196, 118, 110, 255]); // actual closed smile lip line!
    const harm = harmonizeFaceVariantsToFace([
      { id: 'face', name: 'Face', image: faceImg, x: 20, y: 20, z: 7 },
      { id: 'mouth_smile', name: 'Mouth Smile', image: mouthSmile, x: 52, y: 82, z: 10 },
    ]);
    expect(harm.harmonizedIds).toContain('mouth_smile');
    const nextSmile = harm.parts.find((p) => p.id === 'mouth_smile')!;
    expect(nextSmile.image.height).toBeLessThan(16);
  });

  it('restoreVisibleSourcePixels guards legs along the skirt hem rim and healSkirtHemCreaseOnLegs erases arched skirt-hem crease lines without touching stocking borders', () => {
    // Source has skirt (y=0..48) with a dark 2px hem outline at y=49..50 right over pale bare thigh skin (y=20..100)
    const W = 120;
    const H = 120;
    const source = createImage(W, H);
    fillRect(source, 0, 0, W, H, [255, 255, 255, 255]);
    fillRect(source, 30, 20, 60, 80, [240, 228, 232, 255]); // pale bare thigh
    fillRect(source, 20, 0, 80, 48, [246, 244, 248, 255]); // white fur skirt hem
    fillRect(source, 30, 48, 60, 2, [165, 118, 122, 255]); // dark rose-brown skirt-hem outline in source!

    const skirt = createImage(80, 48);
    fillRect(skirt, 0, 0, 80, 48, [246, 244, 248, 255]);
    const legR = createImage(60, 80);
    fillRect(legR, 0, 0, 60, 80, [242, 230, 234, 255]); // clean thigh

    restoreVisibleSourcePixels(
      [
        { id: 'leg_r', image: legR, x: 30, y: 20, z: 2.8 },
        { id: 'skirt', image: skirt, x: 20, y: 0, z: 4 },
      ],
      source,
    );
    // The dark skirt-hem outline at global y=48..49 (local y=28..29 on leg_r) must NOT be stamped onto leg_r!
    const hemPx = (28 * legR.width + 30) * 4;
    expect(legR.data[hemPx]).toBeGreaterThan(225);
    expect(legR.data[hemPx + 1]).toBeGreaterThan(215);

    // Even if AI itself drew an arched dark skirt-hem crease right along skirt's bottom edge on leg_r_thigh, healSkirtHemCreaseOnLegs erases it
    const legWithCrease = createImage(60, 80);
    fillRect(legWithCrease, 0, 0, 60, 80, [240, 228, 232, 255]);
    fillRect(legWithCrease, 0, 27, 60, 3, [168, 120, 124, 255]); // AI-baked dark hem crease at global y=47..49!
    const healed = healSkirtHemCreaseOnLegs([
      { id: 'leg_r_thigh', name: 'Right Thigh', image: legWithCrease, x: 30, y: 20, z: 2.8 },
      { id: 'skirt_r', name: 'Right Skirt', image: skirt, x: 20, y: 0, z: 4 },
    ]);
    expect(healed.healedIds).toContain('leg_r_thigh');
    const nextLeg = healed.parts.find((p) => p.id === 'leg_r_thigh')!;
    const healedO = (28 * nextLeg.image.width + 30) * 4;
    expect(nextLeg.image.data[healedO]).toBeGreaterThan(225);
    expect(nextLeg.image.data[healedO + 1]).toBeGreaterThan(212);

    // Guard: if a dark stocking starts right at the skirt hem, do NOT blur the bare thigh into the dark stocking
    const legWithStocking = createImage(60, 80);
    fillRect(legWithStocking, 0, 0, 60, 28, [240, 228, 232, 255]); // bare upper thigh
    fillRect(legWithStocking, 0, 28, 60, 52, [34, 34, 42, 255]); // black stocking below hem
    const stockingRes = healSkirtHemCreaseOnLegs([
      { id: 'leg_r_thigh', name: 'Right Thigh', image: legWithStocking, x: 30, y: 20, z: 2.8 },
      { id: 'skirt_r', name: 'Right Skirt', image: skirt, x: 20, y: 0, z: 4 },
    ]);
    expect(stockingRes.healedIds).not.toContain('leg_r_thigh');
  });

  it('sanitizeClosedEyeVariants detects and repairs blank white-sclera, hollow open-ring (straight & tilted), and empty eye_*_closed while leaving healthy closed eyes untouched', () => {
    const paintEllipse = (img: ReturnType<typeof createImage>, cx: number, cy: number, rx: number, ry: number, rgba: [number, number, number, number], angle = 0) => {
      const ca = Math.cos(angle);
      const sa = Math.sin(angle);
      for (let y = 0; y < img.height; y++) {
        for (let x = 0; x < img.width; x++) {
          const dx = x - cx;
          const dy = y - cy;
          const u = dx * ca + dy * sa;
          const v = -dx * sa + dy * ca;
          if ((u * u) / (rx * rx) + (v * v) / (ry * ry) <= 1) {
            const o = (y * img.width + x) * 4;
            img.data[o] = rgba[0];
            img.data[o + 1] = rgba[1];
            img.data[o + 2] = rgba[2];
            img.data[o + 3] = rgba[3];
          }
        }
      }
    };
    const paintOpenEyeParts = (side: 'l' | 'r', ox: number, oy: number, angle = 0) => {
      const w = 70;
      const h = 56;
      const cx = w / 2;
      const cy = h / 2;
      const ca = Math.cos(angle);
      const sa = Math.sin(angle);
      const sclera = createImage(w, h);
      paintEllipse(sclera, cx, cy, 24, 18, [250, 248, 250, 255], angle);
      const upper = createImage(w, h);
      const lower = createImage(w, h);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const u = (x - cx) * ca + (y - cy) * sa;
          const v = -(x - cx) * sa + (y - cy) * ca;
          if (Math.abs(u) > 26) continue;
          const t = u / 26;
          const topArc = -16 + t * t * 7;
          const botArc = 16 - t * t * 4;
          const o = (y * w + x) * 4;
          if (Math.abs(v - topArc) <= 2.6) {
            upper.data[o] = 35; upper.data[o + 1] = 24; upper.data[o + 2] = 32; upper.data[o + 3] = 255;
          } else if (Math.abs(v - botArc) <= 1.6 && Math.abs(u) <= 20) {
            lower.data[o] = 55; lower.data[o + 1] = 40; lower.data[o + 2] = 48; lower.data[o + 3] = 255;
          }
        }
      }
      return [
        { id: `eye_${side}_sclera`, name: 'Sclera', image: sclera, x: ox, y: oy, z: 9 },
        { id: `eye_${side}_lashes_upper`, name: 'Upper Lashes', image: upper, x: ox, y: oy, z: 9.3 },
        { id: `eye_${side}_lashes_lower`, name: 'Lower Lashes', image: lower, x: ox, y: oy, z: 9.25 },
      ];
    };

    const face = createImage(220, 180);
    fillRect(face, 0, 0, 220, 180, [238, 226, 232, 255]);

    // 1. Corrupted tilted eyes (~22 deg tilt like goodnight/cry): left = white eyeball without iris, right = hollow open lash ring
    const tilt = -0.38;
    const baseTiltParts = [
      { id: 'face', name: 'Face', image: face, x: 10, y: 10, z: 7 },
      ...paintOpenEyeParts('l', 30, 82, tilt),
      ...paintOpenEyeParts('r', 124, 46, tilt),
    ];
    const sclL = baseTiltParts.find((p) => p.id === 'eye_l_sclera')!;
    const upL = baseTiltParts.find((p) => p.id === 'eye_l_lashes_upper')!;
    const loL = baseTiltParts.find((p) => p.id === 'eye_l_lashes_lower')!;
    const whiteClosedL = createImage(sclL.image.width, sclL.image.height);
    for (let i = 0; i < whiteClosedL.data.length; i += 4) {
      if (upL.image.data[i + 3] > 0) whiteClosedL.data.set(upL.image.data.subarray(i, i + 4), i);
      else if (loL.image.data[i + 3] > 0) whiteClosedL.data.set(loL.image.data.subarray(i, i + 4), i);
      else if (sclL.image.data[i + 3] > 0) whiteClosedL.data.set(sclL.image.data.subarray(i, i + 4), i);
    }
    const upR = baseTiltParts.find((p) => p.id === 'eye_r_lashes_upper')!;
    const loR = baseTiltParts.find((p) => p.id === 'eye_r_lashes_lower')!;
    const hollowClosedR = createImage(upR.image.width, upR.image.height);
    for (let i = 0; i < hollowClosedR.data.length; i += 4) {
      if (upR.image.data[i + 3] > 0) hollowClosedR.data.set(upR.image.data.subarray(i, i + 4), i);
      else if (loR.image.data[i + 3] > 0) hollowClosedR.data.set(loR.image.data.subarray(i, i + 4), i);
    }

    const tiltRes = sanitizeClosedEyeVariants([
      ...baseTiltParts,
      { id: 'eye_l_closed', name: 'L Closed', image: whiteClosedL, x: sclL.x, y: sclL.y, z: 10 },
      { id: 'eye_r_closed', name: 'R Closed', image: hollowClosedR, x: upR.x, y: upR.y, z: 10 },
    ]);
    expect(tiltRes.repairedIds).toEqual(['eye_l_closed', 'eye_r_closed']);
    expect(tiltRes.reasons.eye_l_closed).toBe('sclera_fill');
    expect(tiltRes.reasons.eye_r_closed).toBe('open_ring');
    // Repaired closed eyes must be idempotent (clean closed lashes, no white sclera or open ring)
    const idempotent = sanitizeClosedEyeVariants(tiltRes.parts);
    expect(idempotent.repairedIds).toEqual([]);

    // 2. Empty/blank eye_l_closed is repaired from open upper lashes instead of hiding the eye
    const emptyClosed = createImage(20, 12);
    const emptyRes = sanitizeClosedEyeVariants([
      ...baseTiltParts,
      { id: 'eye_l_closed', name: 'L Closed', image: emptyClosed, x: sclL.x, y: sclL.y, z: 10 },
    ]);
    expect(emptyRes.repairedIds).toEqual(['eye_l_closed']);
    expect(emptyRes.reasons.eye_l_closed).toBe('empty');
    const healedEmpty = emptyRes.parts.find((p) => p.id === 'eye_l_closed')!;
    expect(healedEmpty.image.width).toBeGreaterThan(20);

    // 3. Healthy closed eye with a faint double-eyelid crease above a thick centered lash arc is untouched
    const healthyBase = [
      { id: 'face', name: 'Face', image: face, x: 10, y: 10, z: 7 },
      ...paintOpenEyeParts('l', 30, 60, 0),
      ...paintOpenEyeParts('r', 120, 60, 0),
    ];
    const healthyClosed = createImage(70, 56);
    fillRect(healthyClosed, 10, 26, 50, 6, [32, 22, 28, 255]); // thick dark closed lash across center
    fillRect(healthyClosed, 22, 12, 28, 2, [175, 130, 132, 200]); // faint thin crease above
    const healthyRes = sanitizeClosedEyeVariants([
      ...healthyBase,
      { id: 'eye_l_closed', name: 'L Closed', image: healthyClosed, x: 30, y: 60, z: 10 },
    ]);
    expect(healthyRes.repairedIds).toEqual([]);
  });

  it('restoreVisibleSourcePixels never bleaches extended cropped sleeves against white canvas padding or leaves a lighting seam at the cut border', () => {
    const W = 120;
    const H = 80;
    const source = createImage(W, H);
    fillRect(source, 0, 0, W, H, [255, 255, 255, 255]); // pure-white padded canvas margin (x >= 70)
    // Original sleeve cropped straight off at x = 70 (cool lavender-shaded white fabric)
    fillRect(source, 20, 20, 50, 20, [196, 194, 212, 255]); // upper lit fold
    fillRect(source, 20, 40, 50, 20, [156, 152, 172, 255]); // lower shadow fold
    // Bilinear white-padding border halo on the final crop column x = 69 (as created by reference padding/upscaling)
    fillRect(source, 69, 20, 1, 20, [225, 224, 234, 255]);
    fillRect(source, 69, 40, 1, 20, [196, 194, 206, 255]);

    const fgData = new Uint8Array(W * H);
    for (let y = 20; y < 60; y++) for (let x = 20; x < 70; x++) fgData[y * W + x] = 1;
    const foreground = { data: fgData, height: H, width: W };

    // Regenerated arm_r extends 30px past x = 70 into the white padding margin with slightly brighter/warmer AI lighting
    const aiArm = createImage(80, 40);
    fillRect(aiArm, 0, 0, 80, 20, [212, 206, 218, 255]); // upper lit fold (+16/+12/+6 vs source)
    fillRect(aiArm, 0, 20, 80, 20, [172, 164, 178, 255]); // lower shadow fold (+16/+12/+6 vs source)
    fillRect(aiArm, 0, 19, 80, 1, [42, 36, 48, 255]); // crisp dark crease line across seam

    restoreVisibleSourcePixels([{ id: 'arm_r', image: aiArm, x: 20, y: 20, z: 4.5 }], source, { foreground });

    const pxAt = (gx: number, gy: number) => {
      const o = ((gy - 20) * aiArm.width + (gx - 20)) * 4;
      return [aiArm.data[o], aiArm.data[o + 1], aiArm.data[o + 2]];
    };

    // 1. Interior original pixels far from the crop edge stay 100% locked to crisp source RGB
    expect(pxAt(35, 30)).toEqual([196, 194, 212]);
    expect(pxAt(35, 50)).toEqual([156, 152, 172]);

    // 2. Extended upper fold over white padding (x = 85) is NOT bleached to pure white and matches cool-lavender original tone
    const [ur, ug, ub] = pxAt(85, 30);
    expect(ur).toBeLessThan(210);
    expect(Math.abs(ur - 196)).toBeLessThanOrEqual(6);
    expect(Math.abs(ug - 194)).toBeLessThanOrEqual(6);
    expect(Math.abs(ub - 212)).toBeLessThanOrEqual(6);
    expect(ub).toBeGreaterThan(ur);

    // 3. Extended lower shadow fold (x = 85) matches original shadow tone without jumping brighter
    const [lr, lg, lb] = pxAt(85, 50);
    expect(Math.abs(lr - 156)).toBeLessThanOrEqual(6);
    expect(Math.abs(lg - 152)).toBeLessThanOrEqual(6);
    expect(Math.abs(lb - 172)).toBeLessThanOrEqual(6);

    // 4. Crop border column x = 69 has NO bright white-halo vertical ridge (must stay near ~156, not 196!)
    expect(pxAt(69, 50)[0]).toBeLessThan(170);

    // 5. No sharp 1-pixel horizontal lighting cliff anywhere across the seam zone x = 45..90
    for (const gy of [30, 50]) {
      let maxStep = 0;
      for (let gx = 45; gx < 90; gx++) {
        const a = pxAt(gx, gy);
        const b = pxAt(gx + 1, gy);
        const step = (Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]) + Math.abs(b[2] - a[2])) / 3;
        if (step > maxStep) maxStep = step;
      }
      expect(maxStep).toBeLessThanOrEqual(4);
    }

    // 6. Dark crease lineart in the extended region stays crisp and dark
    expect(pxAt(85, 39)[0]).toBeLessThan(55);
  });

  it('restoreVisibleSourcePixels matches spatially varying local lighting across a cropped edge even without an explicit foreground mask', () => {
    const W = 120;
    const H = 80;
    const source = createImage(W, H);
    fillRect(source, 0, 0, W, H, [255, 255, 255, 255]);
    // Top of cropped sleeve is bright highlight, bottom is deep cool shadow
    fillRect(source, 20, 16, 50, 24, [220, 218, 228, 255]);
    fillRect(source, 20, 40, 50, 24, [145, 140, 165, 255]);

    // AI extension matches top highlight closely (-4 delta) but painted bottom shadow much brighter (-33 delta!)
    const aiArm = createImage(80, 48);
    fillRect(aiArm, 0, 0, 80, 24, [224, 222, 230, 255]);
    fillRect(aiArm, 0, 24, 80, 24, [178, 170, 185, 255]);

    // Intentionally omit `foreground` to verify border-white auto-detection
    restoreVisibleSourcePixels([{ id: 'arm_r', image: aiArm, x: 20, y: 16, z: 4.5 }], source);

    const pxAt = (gx: number, gy: number) => {
      const o = ((gy - 16) * aiArm.width + (gx - 20)) * 4;
      return [aiArm.data[o], aiArm.data[o + 1], aiArm.data[o + 2]];
    };

    // Extended top stays near bright highlight (neither bleached to 255 nor dragged dark by bottom delta)
    const [tr, tg, tb] = pxAt(82, 26);
    expect(Math.abs(tr - 220)).toBeLessThanOrEqual(8);
    expect(Math.abs(tg - 218)).toBeLessThanOrEqual(8);
    expect(Math.abs(tb - 228)).toBeLessThanOrEqual(8);

    // Extended bottom adapts locally to deep cool shadow
    const [br, bg, bb] = pxAt(82, 54);
    expect(Math.abs(br - 145)).toBeLessThanOrEqual(8);
    expect(Math.abs(bg - 140)).toBeLessThanOrEqual(8);
    expect(Math.abs(bb - 165)).toBeLessThanOrEqual(8);

    // Smooth horizontal continuity across both rows
    for (const gy of [26, 54]) {
      let maxStep = 0;
      for (let gx = 45; gx < 90; gx++) {
        const a = pxAt(gx, gy);
        const b = pxAt(gx + 1, gy);
        const step = (Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]) + Math.abs(b[2] - a[2])) / 3;
        if (step > maxStep) maxStep = step;
      }
      expect(maxStep).toBeLessThanOrEqual(5);
    }
  });
});
