import { beforeEach, describe, expect, it, vi } from 'vitest';

const checkBackboneStatusMock = vi.fn();
const outpaintCroppedEdgesMock = vi.fn();
const prepareSplitMock = vi.fn();
const runBackboneSplitMock = vi.fn();
const assembleSplitMock = vi.fn(async (..._args: unknown[]) => ({
  entries: [],
  manifest: { canvas: { height: 100, width: 100 }, format: 'lobehub-live2d-studio/parts@1', parts: [] },
  warnings: {},
}));
const drawLayerMock = vi.fn();
const mergeBackboneOverlaysMock = vi.fn();

vi.mock('../src/platform/index.ts', async (orig) => {
  const actual = await orig<typeof import('../src/platform/index.ts')>();
  return {
    ...actual,
    checkBackboneStatus: (...args: unknown[]) => checkBackboneStatusMock(...args),
  };
});

vi.mock('../src/ui/nbSplit.ts', () => ({
  analyzeArtwork: vi.fn(async () => null),
  assembleSplit: (...args: unknown[]) => assembleSplitMock(...args),
  cropGeomOf: vi.fn(() => undefined),
  detectExtras: vi.fn(async () => []),
  drawLayer: (...args: unknown[]) => drawLayerMock(...args),
  layerDefaultPrompt: (id: string, tier: string) => `${tier}:${id}`,
  mergeBackboneOverlays: (...args: unknown[]) => mergeBackboneOverlaysMock(...args),
  outpaintCroppedEdges: (...args: unknown[]) => outpaintCroppedEdgesMock(...args),
  prepareSplit: (...args: unknown[]) => prepareSplitMock(...args),
  refineSplitCrops: vi.fn(async () => {}),
  runBackboneSplit: (...args: unknown[]) => runBackboneSplitMock(...args),
  startVisionFaceLayout: vi.fn(),
  syncCtxLayout: vi.fn(async () => {}),
}));

import {
  buildEdgeOutpaintPrompt,
  compositeOutpaintedImage,
  computeOutpaintLayout,
  detectCroppedEdges,
  mergeEdgeCropWithSuitability,
  prepareOutpaintCanvas,
} from '../src/core/edgeOutpaint.ts';
import { createImage } from '../src/core/image.ts';
import type { RawImage } from '../src/core/types.ts';
import { BillingError } from '../src/platform/contract.ts';
import { SplitSession } from '../src/ui/splitSession.ts';

function fillRect(
  img: RawImage,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  rgba: [number, number, number, number],
): void {
  const sx0 = Math.max(0, Math.floor(x0));
  const sy0 = Math.max(0, Math.floor(y0));
  const sx1 = Math.min(img.width, Math.ceil(x1));
  const sy1 = Math.min(img.height, Math.ceil(y1));
  for (let y = sy0; y < sy1; y++) {
    for (let x = sx0; x < sx1; x++) {
      const o = (y * img.width + x) * 4;
      img.data[o] = rgba[0];
      img.data[o + 1] = rgba[1];
      img.data[o + 2] = rgba[2];
      img.data[o + 3] = rgba[3];
    }
  }
}

function makeWhiteImage(w: number, h: number): RawImage {
  const img = createImage(w, h);
  img.data.fill(255);
  return img;
}

describe('detectCroppedEdges & mergeEdgeCropWithSuitability', () => {
  it('returns unclipped for a centered character with clean margins', () => {
    const img = makeWhiteImage(200, 300);
    fillRect(img, 50, 30, 150, 270, [180, 90, 130, 255]);
    const report = detectCroppedEdges(img);
    expect(report.clipped).toBe(false);
    expect(report.edges).toEqual([]);
    expect(report.bottomTouched).toBe(false);
    expect(report.fullBleed).toBe(false);
  });

  it('does not flag intentional half-body bottom crop when left/right/top have margins', () => {
    const img = makeWhiteImage(200, 200);
    fillRect(img, 55, 25, 145, 200, [140, 80, 160, 255]);
    const report = detectCroppedEdges(img);
    expect(report.clipped).toBe(false);
    expect(report.edges).toEqual([]);
    expect(report.bottomTouched).toBe(true);
  });

  it('detects a right-cropped raised arm on a transparent PNG with accurate highlight box', () => {
    const img = createImage(200, 200); // alpha = 0 background
    // Torso/head in center, reaching bottom (half-body)
    fillRect(img, 45, 25, 135, 200, [210, 130, 155, 255]);
    // Raised sleeve sliced cleanly on the right edge (y = 60..140)
    fillRect(img, 125, 60, 200, 140, [235, 225, 230, 255]);

    const report = detectCroppedEdges(img);
    expect(report.clipped).toBe(true);
    expect(report.edges).toEqual(['right']);
    expect(report.bottomTouched).toBe(true);
    expect(report.boxes).toHaveLength(1);
    expect(report.boxes[0].edge).toBe('right');
    expect(report.boxes[0].box.x + report.boxes[0].box.w).toBe(1000);
    expect(report.boxes[0].box.y).toBeLessThanOrEqual(310);
    expect(report.boxes[0].box.y + report.boxes[0].box.h).toBeGreaterThanOrEqual(690);
  });

  it('detects multiple clipped edges (left and top) on white-background artwork', () => {
    const img = makeWhiteImage(200, 240);
    // Head/hat clipped at top
    fillRect(img, 65, 0, 135, 90, [200, 70, 90, 255]);
    // Left arm clipped at left edge
    fillRect(img, 0, 90, 130, 200, [90, 110, 180, 255]);

    const report = detectCroppedEdges(img);
    expect(report.clipped).toBe(true);
    expect(report.edges).toEqual(['left', 'top']);
  });

  it('guards against full-bleed scenic backgrounds and falls back to high-severity VLM framing_crop', () => {
    // Full-bleed gradient-like non-uniform scenic canvas touching all borders
    const img = createImage(160, 160);
    for (let y = 0; y < 160; y++) {
      for (let x = 0; x < 160; x++) {
        const o = (y * 160 + x) * 4;
        img.data[o] = (x * 3 + y) % 220;
        img.data[o + 1] = (y * 2 + 40) % 220;
        img.data[o + 2] = (x + y * 3) % 220;
        img.data[o + 3] = 255;
      }
    }
    const pixel = detectCroppedEdges(img);
    expect(pixel.fullBleed).toBe(true);
    expect(pixel.clipped).toBe(false);

    const merged = mergeEdgeCropWithSuitability(pixel, {
      characterSummary: 'anime girl',
      framing: 'half_body',
      issues: [
        {
          box: { h: 420, w: 180, x: 820, y: 260 },
          code: 'framing_crop',
          severity: 'high',
        },
      ],
      recommendedFraming: 'keep',
      verdict: 'warn',
    });
    expect(merged.clipped).toBe(true);
    expect(merged.edges).toEqual(['right']);
    expect(merged.bottomTouched).toBe(true);
  });
});

describe('computeOutpaintLayout, buildEdgeOutpaintPrompt & compositeOutpaintedImage', () => {
  it('expands clipped right margin, snaps to supported ratio, and keeps bottom flush on half-body crops', () => {
    const layout = computeOutpaintLayout(1000, 1000, ['right'], { bottomTouched: true, maxSide: 2048 });
    expect(layout.ratio).toBe('1:1');
    expect(layout.bottomFlush).toBe(true);
    expect(layout.canvasW).toBe(layout.canvasH);
    expect(layout.origRect.y + layout.origRect.h).toBe(layout.canvasH);
    expect(layout.canvasW - (layout.origRect.x + layout.origRect.w)).toBeGreaterThanOrEqual(200);

    const prompt = buildEdgeOutpaintPrompt(['right'], { bottomFlush: true });
    expect(prompt).toContain('RIGHT edge');
    expect(prompt).toContain('100% UNCHANGED');
    expect(prompt).toContain('bottom edge crop');
  });

  it('pixel-locks untouched interior pixels, aligns small translation shift, keeps newly outpainted sleeve, and strips unclipped stray artifacts', () => {
    // 200x200 transparent source with distinctive colored character interior + right-clipped sleeve
    const src = createImage(200, 200);
    // Character torso/face interior (blue-pink pattern so alignment locks unambiguously)
    fillRect(src, 40, 30, 130, 200, [190, 95, 135, 255]);
    fillRect(src, 60, 50, 110, 95, [245, 210, 195, 255]); // face region
    fillRect(src, 70, 65, 82, 76, [40, 70, 190, 255]); // left eye landmark
    fillRect(src, 94, 65, 106, 76, [40, 70, 190, 255]); // right eye landmark
    // Right-clipped sleeve touching x = 200
    fillRect(src, 130, 70, 200, 150, [215, 205, 220, 255]);

    const layout = computeOutpaintLayout(200, 200, ['right'], { bottomTouched: true, maxSide: 512 });
    const { canvas: padded, cleanedOriginal } = prepareOutpaintCanvas(src, layout);

    // Simulate model output: shifted by +2px in X, slightly color-drifted on face, plus newly painted sleeve on right,
    // plus an unwanted stray smudge in the unclipped top-left margin
    const gen = makeWhiteImage(layout.canvasW, layout.canvasH);
    const { x: ox, y: oy, w: ow, h: oh } = layout.origRect;
    for (let y = 0; y < oh; y++) {
      for (let x = 0; x < ow; x++) {
        const dstX = ox + x + 2;
        if (dstX < 0 || dstX >= layout.canvasW) continue;
        const so = (y * ow + x) * 4;
        const doff = ((oy + y) * layout.canvasW + dstX) * 4;
        // Slight warm color drift (+12 R, -8 B) on non-white pixels to verify interior pixel-lock overrides drift
        const isFg = cleanedOriginal.data[so] < 245;
        gen.data[doff] = isFg ? Math.min(255, cleanedOriginal.data[so] + 12) : 255;
        gen.data[doff + 1] = cleanedOriginal.data[so + 1];
        gen.data[doff + 2] = isFg ? Math.max(0, cleanedOriginal.data[so + 2] - 8) : 255;
        gen.data[doff + 3] = 255;
      }
    }
    // Newly outpainted elbow/sleeve extending 36px into the right margin
    fillRect(gen, ox + ow + 2, oy + 72, ox + ow + 38, oy + 146, [210, 200, 215, 255]);
    // Unwanted stray smudge above the head (unclipped top margin)
    fillRect(gen, 10, 4, 30, 18, [50, 50, 50, 255]);

    expect(padded.width).toBe(layout.canvasW);
    const res = compositeOutpaintedImage(cleanedOriginal, gen, layout);
    expect(res.usedPixelLock).toBe(true);
    expect(res.offset.dx).toBe(2);
    expect(res.offset.dy).toBe(0);
    expect(res.addedForegroundPixels).toBeGreaterThan(1500);
    // Final trimmed width should include the newly extended sleeve beyond original width
    expect(res.image.width).toBeGreaterThan(ow);

    // Verify face interior landmark (left eye) kept exact original blue RGB (no +12/-8 drift!)
    let exactEyeHits = 0;
    for (let i = 0; i < res.image.data.length; i += 4) {
      if (
        res.image.data[i] === 40 &&
        res.image.data[i + 1] === 70 &&
        res.image.data[i + 2] === 190
      ) {
        exactEyeHits++;
      }
    }
    expect(exactEyeHits).toBeGreaterThan(60);

    // Verify stray dark smudge in unclipped top margin was stripped out
    let strayDarkHits = 0;
    for (let i = 0; i < res.image.data.length; i += 4) {
      if (res.image.data[i] === 50 && res.image.data[i + 1] === 50 && res.image.data[i + 2] === 50) {
        strayDarkHits++;
      }
    }
    expect(strayDarkHits).toBe(0);
  });

  it('falls back cleanly to full generated image without splicing if model heavily reframed the character', () => {
    const src = makeWhiteImage(120, 120);
    fillRect(src, 30, 20, 120, 120, [30, 160, 220, 255]);
    const layout = computeOutpaintLayout(120, 120, ['right'], { bottomTouched: true, maxSide: 512 });
    const { cleanedOriginal } = prepareOutpaintCanvas(src, layout);

    // Completely inverted/reframed output (high MAE > 34)
    const gen = makeWhiteImage(layout.canvasW, layout.canvasH);
    fillRect(gen, 10, 10, layout.canvasW - 10, layout.canvasH, [240, 40, 40, 255]);

    const res = compositeOutpaintedImage(cleanedOriginal, gen, layout);
    expect(res.usedPixelLock).toBe(false);
    expect(res.alignedMae).toBeGreaterThan(34);
  });

  it('harmonizes local exposure/color drift along the clipped seam so outpainted sleeves have no lighting jump', () => {
    const src = makeWhiteImage(160, 160);
    // Character torso + cool lavender-shaded white sleeve cut off at right edge
    fillRect(src, 35, 30, 105, 160, [80, 60, 120, 255]);
    fillRect(src, 95, 60, 160, 130, [162, 158, 178, 255]);

    const layout = computeOutpaintLayout(160, 160, ['right'], { bottomTouched: true, maxSide: 512 });
    const { cleanedOriginal } = prepareOutpaintCanvas(src, layout);

    // Model keeps layout aligned (low MAE ~16) but shifts sleeve lighting warmer & +24 brighter across the seam
    const gen = makeWhiteImage(layout.canvasW, layout.canvasH);
    const { x: ox, y: oy, w: ow, h: oh } = layout.origRect;
    for (let y = 0; y < oh; y++) {
      for (let x = 0; x < ow; x++) {
        const so = (y * ow + x) * 4;
        const doff = ((oy + y) * layout.canvasW + (ox + x)) * 4;
        const r = cleanedOriginal.data[so];
        const g = cleanedOriginal.data[so + 1];
        const b = cleanedOriginal.data[so + 2];
        const isSleeve = r === 162 && g === 158 && b === 178;
        gen.data[doff] = isSleeve ? 186 : r;
        gen.data[doff + 1] = isSleeve ? 178 : g;
        gen.data[doff + 2] = isSleeve ? 190 : b;
        gen.data[doff + 3] = 255;
      }
    }
    // Extended sleeve in the right outpaint margin inherits the same warmer/brighter model lighting
    fillRect(gen, ox + ow, oy + 60, ox + ow + 36, oy + 130, [186, 178, 190, 255]);

    const res = compositeOutpaintedImage(cleanedOriginal, gen, layout);
    expect(res.usedPixelLock).toBe(true);

    // Sample the outpainted right extension of the sleeve (near right end of non-white sleeve row)
    const midY = Math.round(res.image.height * 0.6);
    let maxSleeveX = -1;
    for (let x = 0; x < res.image.width; x++) {
      const o = (midY * res.image.width + x) * 4;
      if (res.image.data[o] < 240) maxSleeveX = x;
    }
    expect(maxSleeveX).toBeGreaterThan(ow * 0.7);
    const extO = (midY * res.image.width + (maxSleeveX - 8)) * 4;
    const [er, eg, eb] = [res.image.data[extO], res.image.data[extO + 1], res.image.data[extO + 2]];
    // Extended sleeve must match the original cool-lavender shading (~162, 158, 178), NOT jump to (186, 178, 190)
    expect(Math.abs(er - 162)).toBeLessThanOrEqual(6);
    expect(Math.abs(eg - 158)).toBeLessThanOrEqual(6);
    expect(Math.abs(eb - 178)).toBeLessThanOrEqual(6);
    expect(eb).toBeGreaterThan(er);
  });
});

describe('SplitSession automatic pre-split edge outpainting', () => {
  beforeEach(() => {
    checkBackboneStatusMock.mockReset();
    outpaintCroppedEdgesMock.mockReset();
    prepareSplitMock.mockReset();
    runBackboneSplitMock.mockReset();
    assembleSplitMock.mockClear();
    drawLayerMock.mockReset();
    mergeBackboneOverlaysMock.mockReset();
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} });
  });

  it('outpaints cropped edges before running backbone split, upgrades ctx/source, and never re-bills on retry', async () => {
    const origBlob = new Blob(['orig'], { type: 'image/png' });
    const outpaintedBlob = new Blob(['outpainted'], { type: 'image/png' });
    const origCtx = {
      edgeCrop: { bottomTouched: true, boxes: [], clipped: true, edges: ['right'], fullBleed: false, spans: {} },
      tag: 'orig-ctx',
    };
    const outpaintedCtx = {
      edgeCrop: { bottomTouched: true, boxes: [], clipped: false, edges: [], fullBleed: false, spans: {} },
      tag: 'outpainted-ctx',
    };

    checkBackboneStatusMock.mockResolvedValue({ available: true, provider: 'seethrough-v3' });
    prepareSplitMock
      .mockResolvedValueOnce(origCtx)
      .mockResolvedValueOnce(outpaintedCtx);
    outpaintCroppedEdgesMock.mockImplementation(async (_src, _edges, _sig, onStatus) => {
      onStatus?.('preparing');
      onStatus?.('uploading');
      onStatus?.('running');
      onStatus?.('compositing');
      return { addedForegroundPixels: 4200, alignedMae: 8.2, blob: outpaintedBlob, usedPixelLock: true };
    });
    runBackboneSplitMock.mockResolvedValue({
      entries: [],
      manifest: { canvas: { height: 100, width: 120 }, format: 'lobehub-live2d-studio/parts@1', parts: [] },
      provider: 'seethrough-v3',
      stats: { backbonePartCount: 18, dagChanged: [], proceduralParts: [], residualAccessoryParts: [], restoredPixels: 0, subdividedHairParts: [], totalPartCount: 18 },
      warnings: {},
    });

    const session = new SplitSession(origBlob, 'cropped-girl', { onAssemble: () => {}, onAuthError: () => {} });
    await session.init({ assemble: false });

    expect(session.getSnapshot().edgeCrop?.edges).toEqual(['right']);

    const stages: string[] = [];
    session.subscribe(() => stages.push(session.getSnapshot().outpaint.stage));

    const ok = await session.start('backbone', 'standard', {
      plan: {
        enabledExpressions: [],
        enabledExtraIds: [],
        outpaintEdges: ['right'],
        skippedLayerIds: [],
        subdivisions: { arms: false, eyes: false, fineHair: false, legs: false, mouth: false, residual: true, skirt: false },
      },
    });

    expect(ok).toBe(true);
    expect(outpaintCroppedEdgesMock).toHaveBeenCalledTimes(1);
    expect(outpaintCroppedEdgesMock.mock.calls[0][0]).toBe(origBlob);
    expect(outpaintCroppedEdgesMock.mock.calls[0][1]).toEqual(['right']);
    expect(stages).toContain('preparing');
    expect(stages).toContain('running');
    expect(stages).toContain('compositing');
    expect(stages).toContain('done');
    // Backbone split MUST receive the upgraded outpainted ctx, never the cropped origCtx
    expect(runBackboneSplitMock).toHaveBeenCalledTimes(1);
    expect(runBackboneSplitMock.mock.calls[0][0]).toBe(outpaintedCtx);
    expect(session.getSnapshot().outpaint.applied).toBe(true);
    expect(session.getSnapshot().outpaint.status).toBe('done');
    expect(session.exportState().source).toBe(outpaintedBlob);

    // Calling start again (e.g. re-run/retry) must NOT re-bill outpaint
    await session.start('backbone', 'standard', {
      plan: {
        enabledExpressions: [],
        enabledExtraIds: [],
        outpaintEdges: ['right'],
        skippedLayerIds: [],
        subdivisions: { arms: false, eyes: false, fineHair: false, legs: false, mouth: false, residual: true, skirt: false },
      },
    });
    expect(outpaintCroppedEdgesMock).toHaveBeenCalledTimes(1);
  });

  it('skips outpainting completely when outpaintEdges is omitted or empty', async () => {
    checkBackboneStatusMock.mockResolvedValue({ available: true, provider: 'seethrough-v3' });
    prepareSplitMock.mockResolvedValue({
      edgeCrop: { bottomTouched: false, boxes: [], clipped: true, edges: ['right'], fullBleed: false, spans: {} },
    });
    runBackboneSplitMock.mockResolvedValue({
      entries: [],
      manifest: { canvas: { height: 100, width: 100 }, format: 'lobehub-live2d-studio/parts@1', parts: [] },
      stats: { backbonePartCount: 15, dagChanged: [], proceduralParts: [], residualAccessoryParts: [], restoredPixels: 0, subdividedHairParts: [], totalPartCount: 15 },
      warnings: {},
    });

    const session = new SplitSession(new Blob(['orig']), 'girl', { onAssemble: () => {}, onAuthError: () => {} });
    await session.init({ assemble: false });

    const ok = await session.start('backbone', 'standard', {
      plan: {
        enabledExpressions: [],
        enabledExtraIds: [],
        skippedLayerIds: [],
        subdivisions: { arms: false, eyes: false, fineHair: false, legs: false, mouth: false, residual: true, skirt: false },
      },
    });
    expect(ok).toBe(true);
    expect(outpaintCroppedEdgesMock).not.toHaveBeenCalled();
    expect(runBackboneSplitMock).toHaveBeenCalledTimes(1);
  });

  it('surfaces billing error cleanly and aborts before backbone if outpainting hits insufficient balance', async () => {
    checkBackboneStatusMock.mockResolvedValue({ available: true, provider: 'seethrough-v3' });
    prepareSplitMock.mockResolvedValue({
      edgeCrop: { bottomTouched: false, boxes: [], clipped: true, edges: ['right'], fullBleed: false, spans: {} },
    });
    const billingErr = new BillingError('InsufficientBalance', 'Not enough credits');
    outpaintCroppedEdgesMock.mockRejectedValue(billingErr);

    const onBillingError = vi.fn();
    const session = new SplitSession(new Blob(['orig']), 'girl', {
      onAssemble: () => {},
      onAuthError: () => {},
      onBillingError,
    });
    await session.init({ assemble: false });

    const ok = await session.start('backbone', 'standard', {
      plan: {
        enabledExpressions: [],
        enabledExtraIds: [],
        outpaintEdges: ['right'],
        skippedLayerIds: [],
        subdivisions: { arms: false, eyes: false, fineHair: false, legs: false, mouth: false, residual: true, skirt: false },
      },
    });
    expect(ok).toBe(false);
    expect(onBillingError).toHaveBeenCalledWith(billingErr);
    expect(session.getSnapshot().billingError).toBe(billingErr);
    expect(session.getSnapshot().outpaint.status).toBe('error');
    expect(runBackboneSplitMock).not.toHaveBeenCalled();
  });
});
