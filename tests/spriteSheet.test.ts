import { describe, expect, it } from 'vitest';

import {
  buildSpriteSheetPrompt,
  computeSpriteSheetGeometry,
  estimateCellShift,
  fitColorAffine,
  planSpriteBatches,
  shiftRawImage,
  sliceSpriteSheet,
  spriteCellCaption,
} from '../src/core/spriteSheet.ts';
import type { RawImage } from '../src/core/types.ts';
import {
  estimateLayerListCredits,
  layerSpriteBucket,
  planLayerBatches,
  TIERS,
  tierApiCalls,
  tierCredits,
  tierImages,
  unbatchedTierCredits,
} from '../src/lib/splitPlan.ts';

const NB3_TIERED_PRICING = {
  units: [
    {
      lookup: {
        prices: { '1K': 0.0336, '2K': 0.0504, '4K': 0.113 },
        pricingParams: ['resolution'],
      },
      name: 'imageGeneration',
      strategy: 'lookup',
    },
  ],
};

function makeImage(width: number, height: number): RawImage {
  return { data: new Uint8ClampedArray(width * height * 4), height, width };
}

function fillRect(img: RawImage, x0: number, y0: number, w: number, h: number, rgba: [number, number, number, number]): void {
  for (let y = Math.max(0, y0); y < Math.min(img.height, y0 + h); y++) {
    for (let x = Math.max(0, x0); x < Math.min(img.width, x0 + w); x++) {
      const i = (y * img.width + x) * 4;
      img.data[i] = rgba[0];
      img.data[i + 1] = rgba[1];
      img.data[i + 2] = rgba[2];
      img.data[i + 3] = rgba[3];
    }
  }
}

describe('spriteSheet planner & cost optimization', () => {
  it('cuts Nano Banana API calls by 33%–53% and USD cost by 14%–31% across tiers with commercial-grade 2×2 cap & solo anatomy', () => {
    const standard = TIERS.find((t) => t.id === 'standard')!;
    const fine = TIERS.find((t) => t.id === 'fine')!;
    const ultra = TIERS.find((t) => t.id === 'ultra')!;
    const ultraPlus = TIERS.find((t) => t.id === 'ultra_plus')!;

    // Call count drops cleanly while capping grids at 2×2 (no 3×3/4×4 prompt bleed) and keeping face + eye anatomy solo
    expect(tierImages(standard)).toBe(9);
    expect(tierApiCalls(standard)).toBe(6);

    expect(tierImages(fine)).toBe(27);
    expect(tierApiCalls(fine)).toBe(13);

    expect(tierImages(ultra)).toBe(34);
    expect(tierApiCalls(ultra)).toBe(16);

    expect(tierImages(ultraPlus)).toBe(43);
    expect(tierApiCalls(ultraPlus)).toBe(20);

    // Every planned sheet stays strictly <= 2×2 (max 3 parts + 1 ORIGINAL cell)
    const ultraPlusBatches = planLayerBatches([...ultraPlus.layers, ...ultraPlus.closeups]);
    for (const b of ultraPlusBatches) {
      expect(b.cols).toBeLessThanOrEqual(2);
      expect(b.rows).toBeLessThanOrEqual(2);
      expect(b.ids.length).toBeLessThanOrEqual(3);
    }

    // Face base & anatomical eye layers stay solo at 1K so iris completion, white highlights, and skin base stay spotless
    for (const soloId of ['face', 'eye_sclera', 'eye_iris', 'eye_highlight', 'eye_lashes', 'eye_crease']) {
      expect(ultraPlusBatches.find((b) => b.ids.includes(soloId))).toEqual({
        bucket: soloId === 'face' ? 'face' : 'eyes',
        cols: 1,
        ids: [soloId],
        isSheet: false,
        resolution: '1K',
        rows: 1,
      });
    }

    // Tiered USD cost still drops ~30%–31% on Fine / Ultra / Ultra+ with zero commercial quality compromise
    for (const tier of [fine, ultra, ultraPlus]) {
      const before = unbatchedTierCredits(tier, NB3_TIERED_PRICING)!;
      const after = tierCredits(tier, NB3_TIERED_PRICING)!;
      const saving = 1 - after / before;
      expect(saving).toBeGreaterThan(0.29);
    }

    // Standard saves ~14% (never costs more than unbatched)
    expect(tierCredits(standard, NB3_TIERED_PRICING)!).toBeLessThan(unbatchedTierCredits(standard, NB3_TIERED_PRICING)!);
  });

  it('never packs only 2 hero 2K layers into a 4K sheet (stays 2 individual 2K calls which are cheaper)', () => {
    const batches = planLayerBatches(['back_hair', 'front_hair']);
    expect(batches).toHaveLength(2);
    expect(batches.every((b) => !b.isSheet && b.resolution === '2K')).toBe(true);

    // 3 hero 2K layers pack into ONE 2×2 4K sheet (full 2K per cell, -25% cheaper than 3×2K)
    const three = planLayerBatches(['back_hair', 'front_hair', 'body']);
    expect(three).toHaveLength(1);
    expect(three[0]).toMatchObject({ bucket: 'full_2k', cols: 2, isSheet: true, resolution: '4K', rows: 2 });
  });

  it('keeps single-layer regeneration unbatched and caps 1K batches to 2×2 2K (at most 3 parts per sheet)', () => {
    const single = planLayerBatches(['mouth_a']);
    expect(single).toEqual([{ bucket: 'face', cols: 1, ids: ['mouth_a'], isSheet: false, resolution: '1K', rows: 1 }]);

    const threeEyes = planLayerBatches(['eyes_closed', 'eyes_smile', 'eyes_starry']);
    expect(threeEyes).toHaveLength(1);
    expect(threeEyes[0]).toMatchObject({ bucket: 'eyes', cols: 2, isSheet: true, resolution: '2K', rows: 2 });

    const sevenFaceExprs = planLayerBatches(['mouth_open', 'mouth_a', 'mouth_i', 'mouth_o', 'mouth_smile', 'mouth_pout', 'blush']);
    expect(sevenFaceExprs).toHaveLength(3);
    expect(sevenFaceExprs[0]).toMatchObject({ bucket: 'face', cols: 2, isSheet: true, resolution: '2K', rows: 2 });
    expect(sevenFaceExprs[1]).toMatchObject({ bucket: 'face', cols: 2, isSheet: true, resolution: '2K', rows: 2 });
    expect(sevenFaceExprs[2]).toEqual({ bucket: 'face', cols: 1, ids: ['blush'], isSheet: false, resolution: '1K', rows: 1 });

    // 10 expression overlays (hybrid mode) drop from 10 calls ($0.336) to 4 calls ($0.1848, -45%)
    const hybridBefore = 10 * 33_600;
    const hybridAfter = estimateLayerListCredits(
      ['eyes_closed', 'eyes_smile', 'eyes_starry', 'mouth_open', 'mouth_a', 'mouth_i', 'mouth_o', 'mouth_smile', 'mouth_pout', 'blush'],
      NB3_TIERED_PRICING,
    )!;
    expect(hybridAfter).toBeLessThan(hybridBefore * 0.56);
  });

  it('respects anchor ordering and excluded single layers', () => {
    const batches = planSpriteBatches(
      ['skirt', 'leg_l', 'back_hair', 'front_hair', 'body', 'leg_r'],
      layerSpriteBucket,
      { anchorIds: new Set(['back_hair', 'front_hair', 'body']), excludeIds: new Set(['leg_r']) },
    );
    expect(batches[0].ids).toEqual(['back_hair', 'front_hair', 'body']);
    expect(batches.find((b) => b.ids.includes('leg_r'))?.isSheet).toBe(false);
  });

  it('builds readable captions and prompt including trailing ORIGINAL calibration cell', () => {
    expect(spriteCellCaption('acc_soft_body_cape')).toBe('CAPE');
    expect(spriteCellCaption('back_hair')).toBe('BACK HAIR');
    const prompt = buildSpriteSheetPrompt('face', [
      { caption: 'FACE', id: 'face', prompt: 'blank face base' },
      { caption: 'MOUTH A', id: 'mouth_a', prompt: 'open mouth ah' },
    ]);
    expect(prompt).toContain('1. FACE: blank face base');
    expect(prompt).toContain('2. MOUTH A: open mouth ah');
    expect(prompt).toContain('3. ORIGINAL:');
  });
});

describe('spriteSheet slicing, shift alignment & color calibration', () => {
  it('recovers shift and affine color drift using the ORIGINAL calibration cell and slices clean RGBA parts', () => {
    const tileW = 120;
    const tileH = 160;
    const refTile = makeImage(tileW, tileH);
    // White background + colorful character blocks
    fillRect(refTile, 0, 0, tileW, tileH, [255, 255, 255, 255]);
    fillRect(refTile, 24, 24, 72, 48, [180, 90, 140, 255]); // hair
    fillRect(refTile, 32, 76, 56, 60, [80, 140, 210, 255]); // body

    const geo = computeSpriteSheetGeometry(tileW, tileH, 2, 600);
    const sheet = makeImage(geo.sheetW, geo.sheetH);
    // Simulate a returned transparent PNG with slight colour drift (darker by 0.9x + 6) and +2px horizontal shift
    const drift = (c: number) => Math.round(c * 0.9 + 6);
    const drawCell = (cellIdx: number, drawFn: (img: RawImage) => void) => {
      const r = Math.floor(cellIdx / geo.cols);
      const col = cellIdx % geo.cols;
      const x0 = Math.round(col * geo.cellW);
      const y0 = Math.round(r * geo.cellH);
      const cw = Math.round((col + 1) * geo.cellW) - x0;
      const ch = Math.round(geo.cellImgH);
      const local = makeImage(tileW, tileH);
      drawFn(local);
      // Apply drift + shift (-2px in generated cell so calibration needs +2px)
      const shifted = shiftRawImage(local, -2, 0);
      for (let y = 0; y < ch; y++) {
        const sy = Math.min(tileH - 1, Math.floor((y * tileH) / ch));
        for (let x = 0; x < cw; x++) {
          const sx = Math.min(tileW - 1, Math.floor((x * tileW) / cw));
          const si = (sy * tileW + sx) * 4;
          if (shifted.data[si + 3] === 0) continue;
          const di = ((y0 + y) * sheet.width + (x0 + x)) * 4;
          sheet.data[di] = drift(shifted.data[si]);
          sheet.data[di + 1] = drift(shifted.data[si + 1]);
          sheet.data[di + 2] = drift(shifted.data[si + 2]);
          sheet.data[di + 3] = shifted.data[si + 3];
        }
      }
    };

    // Cell 0: back_hair only
    drawCell(0, (img) => fillRect(img, 24, 24, 72, 48, [180, 90, 140, 255]));
    // Cell 1: body only
    drawCell(1, (img) => fillRect(img, 32, 76, 56, 60, [80, 140, 210, 255]));
    // Cell 2: ORIGINAL calibration cell (both blocks, transparent backdrop)
    drawCell(2, (img) => {
      fillRect(img, 24, 24, 72, 48, [180, 90, 140, 255]);
      fillRect(img, 32, 76, 56, 60, [80, 140, 210, 255]);
    });

    const res = sliceSpriteSheet(sheet, geo, ['back_hair', 'body'], refTile);
    expect(res.alphaNative).toBe(true);
    expect(res.calibrationOk).toBe(true);
    expect(res.calibrationMatch).toBeGreaterThan(0.85);
    expect(res.shift.dx).toBeGreaterThanOrEqual(1);
    expect(res.colorAffine.gain[0]).toBeGreaterThan(1.05);

    expect(res.cells).toHaveLength(2);
    expect(res.cells[0].id).toBe('back_hair');
    expect(res.cells[0].blank).toBe(false);
    expect(res.cells[1].id).toBe('body');
    expect(res.cells[1].blank).toBe(false);

    // Sample center of calibrated hair block — colour should be restored close to [180, 90, 140]
    const hair = res.cells[0].image;
    const ci = (48 * hair.width + 60) * 4;
    expect(hair.data[ci + 3]).toBeGreaterThan(240);
    expect(Math.abs(hair.data[ci] - 180)).toBeLessThan(12);
    expect(Math.abs(hair.data[ci + 1] - 90)).toBeLessThan(12);
    expect(Math.abs(hair.data[ci + 2] - 140)).toBeLessThan(12);
  });

  it('flags calibration failure when ORIGINAL cell is corrupted or mismatched so caller falls back safely', () => {
    const refTile = makeImage(100, 100);
    fillRect(refTile, 10, 10, 80, 80, [200, 60, 60, 255]);
    const geo = computeSpriteSheetGeometry(100, 100, 2, 400);
    const badSheet = makeImage(geo.sheetW, geo.sheetH);
    // Completely empty / wrong sheet
    const res = sliceSpriteSheet(badSheet, geo, ['a', 'b'], refTile);
    expect(res.calibrationOk).toBe(false);
    expect(res.calibrationMatch).toBe(0);
  });

  it('preserves enclosed interior white lace/sclera pixels when slicing an opaque white-backdrop sheet via border flood-fill', () => {
    const tileW = 100;
    const tileH = 100;
    const refTile = makeImage(tileW, tileH);
    fillRect(refTile, 0, 0, tileW, tileH, [255, 255, 255, 255]);
    fillRect(refTile, 20, 20, 60, 60, [40, 40, 80, 255]); // dark bonnet / lash outline
    fillRect(refTile, 32, 32, 36, 36, [255, 255, 255, 255]); // pure white interior lace / sclera

    const geo = computeSpriteSheetGeometry(tileW, tileH, 2, 400);
    const sheet = makeImage(geo.sheetW, geo.sheetH);
    // Solid opaque white background (no alpha) across the entire sheet
    fillRect(sheet, 0, 0, sheet.width, sheet.height, [255, 255, 255, 255]);

    const paintCell = (cellIdx: number) => {
      const r = Math.floor(cellIdx / geo.cols);
      const col = cellIdx % geo.cols;
      const x0 = Math.round(col * geo.cellW);
      const y0 = Math.round(r * geo.cellH);
      const cw = Math.round((col + 1) * geo.cellW) - x0;
      const ch = Math.round(geo.cellImgH);
      for (let y = 0; y < ch; y++) {
        const sy = Math.min(tileH - 1, Math.floor((y * tileH) / ch));
        for (let x = 0; x < cw; x++) {
          const sx = Math.min(tileW - 1, Math.floor((x * tileW) / cw));
          const si = (sy * tileW + sx) * 4;
          const di = ((y0 + y) * sheet.width + (x0 + x)) * 4;
          sheet.data[di] = refTile.data[si];
          sheet.data[di + 1] = refTile.data[si + 1];
          sheet.data[di + 2] = refTile.data[si + 2];
          sheet.data[di + 3] = 255;
        }
      }
    };
    paintCell(0);
    paintCell(1);
    paintCell(2); // ORIGINAL

    const res = sliceSpriteSheet(sheet, geo, ['headwear', 'eyes_starry'], refTile);
    expect(res.alphaNative).toBe(false);
    expect(res.calibrationOk).toBe(true);
    const sliced = res.cells[0].image;
    // Outer white background must be cleared to transparent
    expect(sliced.data[(5 * tileW + 5) * 4 + 3]).toBe(0);
    // Enclosed interior pure-white pixel (50, 50) must stay fully opaque!
    expect(sliced.data[(50 * tileW + 50) * 4 + 3]).toBeGreaterThan(240);
  });

  it('handles estimateCellShift and fitColorAffine cleanly on clean inputs', () => {
    const ref = makeImage(80, 80);
    const gen = makeImage(80, 80);
    fillRect(ref, 20, 20, 40, 40, [100, 150, 200, 255]);
    fillRect(gen, 17, 22, 40, 40, [90, 135, 180, 255]);
    const shift = estimateCellShift(ref, gen, 8);
    expect(shift.dx).toBe(3);
    expect(shift.dy).toBe(-2);
    const aligned = shiftRawImage(gen, shift.dx, shift.dy);
    const affine = fitColorAffine(aligned, ref);
    expect(affine.gain[0]).toBeGreaterThanOrEqual(0.82);
  });
});
