import { describe, expect, it } from 'vitest';

import { createImage } from '../src/core/image.ts';
import { decontaminateAlphaEdges, decontaminatePartsEdges, evaluateProductionQA, measureEdgeHalo } from '../src/core/productionQA.ts';
import { buildPartsPsd, readPsd } from '../src/core/psd.ts';
import type { Layout, Part, RawImage } from '../src/core/types.ts';

function makeHaloRect(w: number, h: number, fg: [number, number, number], bg: [number, number, number]): RawImage {
  const img = createImage(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      const dist = Math.min(x, y, w - 1 - x, h - 1 - y);
      if (dist >= 4) {
        img.data[o] = fg[0];
        img.data[o + 1] = fg[1];
        img.data[o + 2] = fg[2];
        img.data[o + 3] = 255;
      } else if (dist >= 2) {
        const a = dist === 3 ? 0.5 : 0.25;
        img.data[o] = Math.round(fg[0] * a + bg[0] * (1 - a));
        img.data[o + 1] = Math.round(fg[1] * a + bg[1] * (1 - a));
        img.data[o + 2] = Math.round(fg[2] * a + bg[2] * (1 - a));
        img.data[o + 3] = Math.round(a * 255);
      }
    }
  }
  return img;
}

const basicLayout: Layout = {
  axisX: 50,
  bounds: { h: 90, w: 70, x: 15, y: 5 },
  eyeL: { h: 8, w: 10, x: 35, y: 24 },
  eyeR: { h: 8, w: 10, x: 55, y: 24 },
  face: { h: 28, w: 28, x: 36, y: 12 },
  mouth: { h: 4, w: 8, x: 46, y: 34 },
  neckY: 40,
};

function part(id: string, image: RawImage, x: number, y: number, z: number, extra: Partial<Part> = {}): Part {
  return { id, image, name: id, x, y, z, ...extra };
}

describe('productionQA: edge decontamination & seam audit', () => {
  it('removes white studio backdrop halo on semi-transparent rims while preserving alpha', () => {
    const dirty = makeHaloRect(24, 24, [40, 28, 85], [255, 255, 255]);
    const before = measureEdgeHalo(dirty);
    expect(before.rimPixels).toBeGreaterThan(0);
    expect(before.haloRatio).toBeGreaterThan(0.8);

    const res = decontaminateAlphaEdges(dirty);
    expect(res.cleanedPixels).toBeGreaterThan(0);
    expect(res.after.haloRatio).toBeLessThan(0.05);

    // Alpha matte must remain bit-exact
    for (let i = 3; i < dirty.data.length; i += 4) {
      expect(res.image.data[i]).toBe(dirty.data[i]);
    }
  });

  it('leaves soft translucent layers (blush, highlight, fx) untouched in batch decontamination', () => {
    const blushImg = makeHaloRect(20, 20, [255, 140, 160], [255, 255, 255]);
    const hairImg = makeHaloRect(20, 20, [35, 30, 55], [255, 255, 255]);
    const parts: Part[] = [
      part('blush', blushImg, 0, 0, 8),
      part('front_hair', hairImg, 0, 0, 12),
    ];
    const res = decontaminatePartsEdges(parts);
    expect(res.cleanedLayers).toBe(1);
    expect(res.parts[0].image).toBe(blushImg);
    expect(res.parts[1].image).not.toBe(hairImg);
  });

  it('scores edge purity, seam gaps, and upgrades grade after edge decontamination', () => {
    const haloHair = makeHaloRect(30, 30, [30, 25, 60], [255, 255, 255]);
    const solid = (w: number, h: number) => {
      const img = createImage(w, h);
      img.data.fill(255);
      return img;
    };
    const parts: Part[] = [
      part('back_hair', haloHair, 25, 5, 1),
      part('body', solid(30, 40), 35, 36, 3),
      part('arm_l', solid(12, 30), 26, 38, 4),
      part('arm_r', solid(12, 30), 62, 38, 4),
      part('face', solid(28, 28), 36, 12, 6),
      part('eye_l_sclera', solid(10, 8), 35, 24, 7),
      part('eye_l_iris', solid(6, 6), 37, 25, 7.5),
      part('eye_r_sclera', solid(10, 8), 55, 24, 7),
      part('eye_r_iris', solid(6, 6), 57, 25, 7.5),
      part('brow_l', solid(8, 3), 36, 19, 9),
      part('brow_r', solid(8, 3), 56, 19, 9),
      part('mouth', solid(8, 4), 46, 34, 8),
      part('mouth_open', solid(8, 6), 46, 34, 8.1),
      part('eye_l_closed', solid(10, 3), 35, 27, 8.5),
      part('front_hair', haloHair, 35, 8, 12),
    ];

    const before = evaluateProductionQA(parts, basicLayout, { height: 100, width: 100 });
    expect(before.issues.some((i) => i.code === 'edge_halo')).toBe(true);

    const cleaned = decontaminatePartsEdges(parts);
    const after = evaluateProductionQA(cleaned.parts, basicLayout, { height: 100, width: 100 });
    expect(after.scores.edgePurity).toBeGreaterThan(before.scores.edgePurity);
    expect(after.overall).toBeGreaterThan(before.overall);
    expect(after.scores.seamSafety).toBe(100);
    expect(after.scores.facialReadiness).toBe(100);
  });

  it('builds Cubism 5 PSD with standard ASCII names, anatomical folders, clipping adjacency, and hidden reference guide', () => {
    const solid = (w: number, h: number, r = 200) => {
      const img = createImage(w, h);
      for (let i = 0; i < img.data.length; i += 4) {
        img.data[i] = r;
        img.data[i + 1] = 100;
        img.data[i + 2] = 150;
        img.data[i + 3] = 255;
      }
      return img;
    };
    const parts: Part[] = [
      part('back_hair', solid(40, 40), 10, 5, 1),
      part('body', solid(30, 40), 15, 40, 3),
      part('face', solid(28, 28), 16, 12, 6),
      part('hair_shadow_on_face', solid(20, 10), 20, 14, 6.5, { clippingId: 'face' }),
      part('eye_l_sclera', solid(8, 6), 20, 22, 7),
      part('eye_l_iris', solid(5, 5), 22, 22, 7.2, { clippingId: 'eye_l_sclera' }),
      part('eye_l_closed', solid(8, 2), 20, 24, 8),
      part('front_hair_l', solid(15, 25), 15, 10, 12),
    ];
    const refGuide = solid(64, 96, 80);

    const bytes = buildPartsPsd(parts, { height: 96, width: 64 }, {
      folderScheme: 'cubism',
      hideDynamicVariants: true,
      naming: 'cubism',
      referenceGuide: refGuide,
    });
    const parsed = readPsd(bytes);
    const names = parsed.layers.map((l) => l.name);

    // Hidden reference guide at bottom
    expect(parsed.layers[0].name).toBe('Reference_Guide');
    expect(parsed.layers[0].visible).toBe(false);

    // Cubism ASCII names present & dynamic variant hidden
    expect(names).toContain('Face_Base');
    expect(names).toContain('Shadow_Hair_Face');
    expect(names).toContain('Eye_L_Sclera');
    expect(names).toContain('Eye_L_Iris');
    expect(names).toContain('Hair_Front_L');
    const closedEye = parsed.layers.find((l) => l.name === 'Eye_L_Closed');
    expect(closedEye?.visible).toBe(false);

    // Clipping mask layers sit immediately above their clipping base
    const faceIdx = names.indexOf('Face_Base');
    expect(names[faceIdx + 1]).toBe('Shadow_Hair_Face');
    expect(parsed.layers[faceIdx + 1].clipping).toBe(true);

    const scleraIdx = names.indexOf('Eye_L_Sclera');
    expect(names[scleraIdx + 1]).toBe('Eye_L_Iris');
    expect(parsed.layers[scleraIdx + 1].clipping).toBe(true);
  });
});
