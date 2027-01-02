import { describe, expect, it } from 'vitest';

import { createImage } from '../src/core/image.ts';
import type { RawImage } from '../src/core/types.ts';
import {
  analyzeRigReadiness,
  buildInpaintPrompt,
  compositeInpaintResult,
  resizeMask,
} from '../src/lib/rigReadiness.ts';
import {
  clearWorkbenchHistory,
  loadWorkbenchHistory,
  type PersistedCandidate,
  saveWorkbenchHistory,
} from '../src/lib/workbenchHistory.ts';

function makeWhiteCanvas(w: number, h: number): RawImage {
  const img = createImage(w, h);
  img.data.fill(255);
  return img;
}

function fillRect(img: RawImage, x0: number, y0: number, x1: number, y1: number, r: number, g: number, b: number) {
  const { width: w, height: h, data } = img;
  for (let y = Math.max(0, y0); y < Math.min(h, y1); y++) {
    for (let x = Math.max(0, x0); x < Math.min(w, x1); x++) {
      const o = (y * w + x) * 4;
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = b;
      data[o + 3] = 255;
    }
  }
}

describe('analyzeRigReadiness', () => {
  it('passes cleanly for a well-centered full-body character on pure white high-res canvas', () => {
    const img = makeWhiteCanvas(768, 1024);
    fillRect(img, 200, 120, 568, 920, 48, 82, 128);
    const report = analyzeRigReadiness(img, 'full');
    expect(report.status).toBe('ready');
    expect(report.warnCount).toBe(0);
    expect(report.clippedEdges).toEqual([]);
    expect(report.needsBackdropClean).toBe(false);
  });

  it('detects clipped top/left edges and bottom cut-off on full framing, while allowing bottom touch on half framing', () => {
    const img = makeWhiteCanvas(768, 1024);
    // Realistic character on white studio background whose head touches top, sleeve touches left, and hem touches bottom
    fillRect(img, 240, 0, 520, 1024, 60, 70, 90);
    fillRect(img, 0, 380, 260, 620, 60, 70, 90);
    const fullReport = analyzeRigReadiness(img, 'full');
    expect(fullReport.status).toBe('warn');
    expect(fullReport.clippedEdges).toContain('left');
    expect(fullReport.clippedEdges).toContain('top');
    expect(fullReport.clippedEdges).toContain('bottom');

    const halfImg = makeWhiteCanvas(768, 1024);
    // Half-body centered cleanly, touching only bottom border
    fillRect(halfImg, 180, 140, 588, 1024, 70, 95, 130);
    const halfReport = analyzeRigReadiness(halfImg, 'half');
    expect(halfReport.clippedEdges).toEqual([]);
    expect(halfReport.status).toBe('ready');
  });

  it('flags non-white scenic/dark backdrop and low resolution', () => {
    const img = createImage(480, 640);
    fillRect(img, 0, 0, 480, 640, 40, 50, 70);
    fillRect(img, 140, 100, 340, 560, 210, 160, 140);
    const report = analyzeRigReadiness(img, 'full');
    expect(report.needsBackdropClean).toBe(true);
    expect(report.checks.find((c) => c.id === 'backdrop')?.status).toBe('warn');
    expect(report.checks.find((c) => c.id === 'resolution')?.status).toBe('warn');
  });
});

describe('compositeInpaintResult & buildInpaintPrompt', () => {
  it('locks untouched pixels bit-for-bit to original while smoothly replacing masked area', () => {
    const orig = makeWhiteCanvas(120, 120);
    fillRect(orig, 10, 10, 110, 110, 30, 60, 90);

    const gen = makeWhiteCanvas(60, 60); // intentionally different size to test bilinear resize
    fillRect(gen, 0, 0, 60, 60, 220, 80, 40);

    const mask = new Uint8Array(120 * 120);
    for (let y = 45; y < 75; y++) {
      for (let x = 45; x < 75; x++) {
        mask[y * 120 + x] = 1;
      }
    }

    const out = compositeInpaintResult(orig, gen, mask, { featherPx: 6 });

    // Corner well outside mask must be 100% bit-for-bit identical to original
    const outsideOff = (15 * 120 + 15) * 4;
    expect(out.data[outsideOff]).toBe(30);
    expect(out.data[outsideOff + 1]).toBe(60);
    expect(out.data[outsideOff + 2]).toBe(90);

    // Center deep inside mask must adopt generated color
    const insideOff = (60 * 120 + 60) * 4;
    expect(out.data[insideOff]).toBe(220);
    expect(out.data[insideOff + 1]).toBe(80);
    expect(out.data[insideOff + 2]).toBe(40);
  });

  it('resizes masks cleanly and builds surgical inpaint prompt', () => {
    const small = new Uint8Array([1, 0, 0, 1]);
    const big = resizeMask(small, 2, 2, 4, 4);
    expect(big[0]).toBe(1);
    expect(big[3]).toBe(0);
    expect(big[15]).toBe(1);

    const prompt = buildInpaintPrompt('remove glasses', true);
    expect(prompt).toContain('remove glasses');
    expect(prompt).toContain('#FF00FF');
    expect(prompt).toContain('Live2D');
  });
});

describe('workbenchHistory', () => {
  it('persists, deduplicates, strips ephemeral blob URLs, and scopes per user', () => {
    const store = new Map<string, string>();
    const prevLS = globalThis.localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        removeItem: (k: string) => { store.delete(k); },
        setItem: (k: string, v: string) => { store.set(k, v); },
      },
    });

    try {
      const sample: PersistedCandidate = {
        artStyle: 'korean_soft',
        createdAt: 1700000000000,
        framing: 'full',
        generationId: 'gen_1',
        hiresFix: true,
        id: 'cand_1',
        loras: [{ id: 'usnr_thin', weight: 0.7 }],
        modelId: 'wai-illustrious-v17',
        modelName: 'WAI Illustrious v17',
        negativePrompt: 'glasses',
        prompt: 'mint catgirl',
        rigFriendly: true,
        seed: 123456,
        steps: 28,
        url: 'https://edge.lobehub.com/f/a.webp',
      };
      const blobCand: PersistedCandidate = { ...sample, id: 'cand_blob', url: 'blob:https://example.com/123' };
      const dupCand: PersistedCandidate = { ...sample, id: 'cand_dup' };

      saveWorkbenchHistory('u1', [sample, blobCand, dupCand]);
      const loadedU1 = loadWorkbenchHistory('u1');
      expect(loadedU1).toHaveLength(1);
      expect(loadedU1[0].seed).toBe(123456);
      expect(loadedU1[0].loras).toEqual([{ id: 'usnr_thin', weight: 0.7 }]);

      // Isolated per user
      expect(loadWorkbenchHistory('u2')).toEqual([]);

      clearWorkbenchHistory('u1');
      expect(loadWorkbenchHistory('u1')).toEqual([]);
    } finally {
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: prevLS });
    }
  });
});
