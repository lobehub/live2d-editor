import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createImage } from '../src/core/image.ts';
import type { Layout, RawImage } from '../src/core/types.ts';
import { getPlatform, setPlatform } from '../src/platform/index.ts';
import { refineSplitCrops, type DoneLayer, type SplitCtx } from '../src/ui/nbSplit.ts';

interface PixelSurface {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

function makeSurface(width: number, height: number, fill?: [number, number, number, number]): PixelSurface {
  const data = new Uint8ClampedArray(width * height * 4);
  if (fill) {
    for (let i = 0; i < data.length; i += 4) {
      data[i] = fill[0];
      data[i + 1] = fill[1];
      data[i + 2] = fill[2];
      data[i + 3] = fill[3];
    }
  }
  return { width, height, data };
}

function paintRect(
  img: PixelSurface,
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

function createFakeCanvas() {
  let _w = 1;
  let _h = 1;
  let buf = new Uint8ClampedArray(4);

  const canvas = {
    get width() {
      return _w;
    },
    set width(v: number) {
      _w = Math.max(1, Math.round(v));
      buf = new Uint8ClampedArray(_w * _h * 4);
    },
    get height() {
      return _h;
    },
    set height(v: number) {
      _h = Math.max(1, Math.round(v));
      buf = new Uint8ClampedArray(_w * _h * 4);
    },
    _getData: () => buf,
    toBlob(cb: (blob: Blob | null) => void, type = 'image/png') {
      cb(new Blob([buf], { type }));
    },
    getContext() {
      return {
        fillStyle: '#fff',
        imageSmoothingQuality: 'high',
        fillRect(x: number, y: number, w: number, h: number) {
          paintRect({ width: _w, height: _h, data: buf }, x, y, w, h, [255, 255, 255, 255]);
        },
        clearRect(x: number, y: number, w: number, h: number) {
          paintRect({ width: _w, height: _h, data: buf }, x, y, w, h, [0, 0, 0, 0]);
        },
        getImageData(sx: number, sy: number, sw: number, sh: number) {
          const out = new Uint8ClampedArray(sw * sh * 4);
          for (let y = 0; y < sh; y++) {
            const srcY = sy + y;
            if (srcY < 0 || srcY >= _h) continue;
            for (let x = 0; x < sw; x++) {
              const srcX = sx + x;
              if (srcX < 0 || srcX >= _w) continue;
              const so = (srcY * _w + srcX) * 4;
              const doff = (y * sw + x) * 4;
              out[doff] = buf[so];
              out[doff + 1] = buf[so + 1];
              out[doff + 2] = buf[so + 2];
              out[doff + 3] = buf[so + 3];
            }
          }
          return { data: out, width: sw, height: sh };
        },
        putImageData(img: { data: Uint8ClampedArray; width: number; height: number }, dx: number, dy: number) {
          for (let y = 0; y < img.height; y++) {
            const ty = dy + y;
            if (ty < 0 || ty >= _h) continue;
            for (let x = 0; x < img.width; x++) {
              const tx = dx + x;
              if (tx < 0 || tx >= _w) continue;
              const so = (y * img.width + x) * 4;
              const to = (ty * _w + tx) * 4;
              buf[to] = img.data[so];
              buf[to + 1] = img.data[so + 1];
              buf[to + 2] = img.data[so + 2];
              buf[to + 3] = img.data[so + 3];
            }
          }
        },
        drawImage(src: { width: number; height: number; _getData?: () => Uint8ClampedArray; _data?: Uint8ClampedArray }, ...args: number[]) {
          const sdata = src._getData ? src._getData() : src._data!;
          let sx = 0, sy = 0, sw = src.width, sh = src.height;
          let dx = 0, dy = 0, dw = src.width, dh = src.height;
          if (args.length === 2) {
            [dx, dy] = args;
          } else if (args.length === 4) {
            [dx, dy, dw, dh] = args;
          } else if (args.length === 8) {
            [sx, sy, sw, sh, dx, dy, dw, dh] = args;
          }
          const x0 = Math.max(0, Math.floor(dx));
          const y0 = Math.max(0, Math.floor(dy));
          const x1 = Math.min(_w, Math.ceil(dx + dw));
          const y1 = Math.min(_h, Math.ceil(dy + dh));
          for (let y = y0; y < y1; y++) {
            const v = Math.min(sh - 1, Math.max(0, Math.floor(((y + 0.5 - dy) / dh) * sh)));
            const srcY = Math.min(src.height - 1, Math.max(0, Math.floor(sy + v)));
            for (let x = x0; x < x1; x++) {
              const u = Math.min(sw - 1, Math.max(0, Math.floor(((x + 0.5 - dx) / dw) * sw)));
              const srcX = Math.min(src.width - 1, Math.max(0, Math.floor(sx + u)));
              const so = (srcY * src.width + srcX) * 4;
              const sa = sdata[so + 3] / 255;
              if (sa === 0) continue;
              const to = (y * _w + x) * 4;
              buf[to] = sdata[so];
              buf[to + 1] = sdata[so + 1];
              buf[to + 2] = sdata[so + 2];
              buf[to + 3] = Math.round(sa * 255);
            }
          }
        },
      };
    },
  };
  return canvas;
}

const fileSurfaces = new WeakMap<File, PixelSurface>();

function makeLayerFile(name: string, surface: PixelSurface): File {
  const f = { name } as unknown as File;
  fileSurfaces.set(f, surface);
  return f;
}

/**
 * Builds a synthetic goth-character scene matching the real failure case:
 * - Black hair framing the head (y=20..130), pale porcelain face at (x=100..180, y=52..126)
 * - Body/collar/torso starting at y=132 (bodyMinY=132), raised hands framing a bright collar/chest gap at (x=124..160, y=148..190)
 * - front_hair accidentally paints solid black across the face cavity
 */
function buildHandsOnChestScene() {
  const W = 280;
  const H = 420;
  const raw: RawImage = createImage(W, H);
  // White canvas background
  paintRect(raw, 0, 0, W, H, [255, 255, 255, 255]);
  // Character dark hair + outfit silhouette
  paintRect(raw, 60, 16, 160, 390, [20, 20, 24, 255]);
  // Real pale cool porcelain face in the head
  paintRect(raw, 100, 52, 80, 74, [210, 192, 198, 255]);
  // Eyes & mouth inside real face
  paintRect(raw, 112, 82, 16, 10, [90, 175, 210, 255]);
  paintRect(raw, 152, 86, 16, 10, [90, 175, 210, 255]);
  paintRect(raw, 132, 110, 16, 6, [185, 95, 105, 255]);
  // Raised hands on chest flanking a bright collar/chest gap (x=124..160, y=148..190)
  paintRect(raw, 84, 138, 40, 68, [205, 178, 176, 255]); // left raised hand
  paintRect(raw, 160, 138, 40, 68, [205, 178, 176, 255]); // right raised hand
  paintRect(raw, 124, 148, 36, 42, [232, 224, 226, 255]); // collar/chest gap between hands

  // Full-canvas anchor layers
  const frontHair = makeSurface(W, H);
  // Crown + bangs + hallucinated solid black face cavity fill
  paintRect(frontHair, 76, 16, 128, 114, [6, 6, 8, 255]);

  const backHair = makeSurface(W, H);
  paintRect(backHair, 60, 16, 160, 200, [16, 16, 20, 255]);

  const body = makeSurface(W, H);
  // Neck/collar/torso starting at y=132, leaving the small gap between hands partially uncovered
  paintRect(body, 70, 132, 140, 16, [20, 20, 24, 255]);
  paintRect(body, 70, 148, 54, 42, [20, 20, 24, 255]);
  paintRect(body, 160, 148, 50, 42, [20, 20, 24, 255]);
  paintRect(body, 70, 190, 140, 216, [20, 20, 24, 255]);

  const armL = makeSurface(W, H);
  paintRect(armL, 84, 138, 40, 68, [205, 178, 176, 255]);

  const armR = makeSurface(W, H);
  paintRect(armR, 160, 138, 40, 68, [205, 178, 176, 255]);

  const done = new Map<string, DoneLayer>([
    ['front_hair', { file: makeLayerFile('front_hair.png', frontHair), version: 1 }],
    ['back_hair', { file: makeLayerFile('back_hair.png', backHair), version: 1 }],
    ['body', { file: makeLayerFile('body.png', body), version: 1 }],
    ['arm_l', { file: makeLayerFile('arm_l.png', armL), version: 1 }],
    ['arm_r', { file: makeLayerFile('arm_r.png', armR), version: 1 }],
  ]);

  const realLayout: Layout = {
    axisX: 140,
    bounds: { x: 60, y: 16, w: 160, h: 390 },
    eyeL: { x: 110, y: 80, w: 20, h: 14 },
    eyeR: { x: 150, y: 84, w: 20, h: 14 },
    face: { x: 100, y: 52, w: 80, h: 74 },
    mouth: { x: 130, y: 108, w: 20, h: 10 },
    neckY: 126,
  };

  const chestGapLayout: Layout = {
    axisX: 142,
    bounds: { x: 60, y: 16, w: 160, h: 390 },
    eyeL: { x: 128, y: 162, w: 10, h: 8 },
    eyeR: { x: 146, y: 162, w: 10, h: 8 },
    face: { x: 124, y: 148, w: 36, h: 42 },
    mouth: { x: 137, y: 178, w: 10, h: 6 },
    neckY: 190,
  };

  return { W, H, raw, done, realLayout, chestGapLayout };
}

function makeCtx(
  raw: RawImage,
  layout: Layout,
  opts: { lockedLayout?: boolean; visionLayout?: Promise<Layout | null> } = {},
): SplitCtx {
  return {
    crops: new Map(),
    local: {
      canvas: { width: raw.width, height: raw.height },
      layout: structuredClone(layout),
      mode: 'local',
      name: 'test',
      notes: [],
      owner: null,
      parts: [],
      rig: {} as never,
      source: raw,
      textures: new Map(),
    },
    lockedLayout: opts.lockedLayout ?? false,
    raw,
    ref: { blob: new Blob(), height: raw.height, ratio: '2:3', width: raw.width },
    uploads: new Map(),
    ...(opts.visionLayout ? { visionLayout: opts.visionLayout } : {}),
  };
}

beforeEach(() => {
  vi.stubGlobal('document', { createElement: () => createFakeCanvas() });
  vi.stubGlobal(
    'ImageData',
    class FakeImageData {
      data: Uint8ClampedArray;
      width: number;
      height: number;
      constructor(data: Uint8ClampedArray, width: number, height?: number) {
        this.data = data;
        this.width = width;
        this.height = height ?? data.length / 4 / width;
      }
    },
  );
  vi.stubGlobal('createImageBitmap', async (file: File) => {
    const s = fileSurfaces.get(file);
    if (!s) throw new Error(`missing surface for ${file.name}`);
    return { width: s.width, height: s.height, _data: s.data, close() {} };
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('refineSplitCrops face layout anchor validation', () => {
  it('rejects a vision layout that drifts down into the chest/hands gap below bodyMinY and keeps the face in the real head', async () => {
    const { raw, done, realLayout, chestGapLayout } = buildHandsOnChestScene();
    const ctx = makeCtx(raw, realLayout, { visionLayout: Promise.resolve(chestGapLayout) });

    await refineSplitCrops(ctx, done);

    // Must NOT accept the chest gap (y=148..190); face must stay on the real head (y≈52..126)
    expect(ctx.local.layout.face.y).toBeLessThan(90);
    expect(ctx.local.layout.face.y + ctx.local.layout.face.h).toBeLessThan(142);
    expect(ctx.local.layout.face.w).toBeGreaterThan(55);
  });

  it('accepts an accurate vision layout that sits inside the real head above bodyMinY', async () => {
    const { raw, done, realLayout } = buildHandsOnChestScene();
    const accurateVision: Layout = {
      ...realLayout,
      face: { x: 102, y: 50, w: 78, h: 74 },
      eyeL: { x: 112, y: 82, w: 18, h: 12 },
      eyeR: { x: 152, y: 86, w: 18, h: 12 },
      mouth: { x: 132, y: 110, w: 16, h: 8 },
    };
    // Even if initial local layout was slightly off, accurate vision layout wins
    const roughExisting: Layout = { ...realLayout, face: { x: 92, y: 46, w: 92, h: 84 } };
    const ctx = makeCtx(raw, roughExisting, { visionLayout: Promise.resolve(accurateVision) });

    const changed = await refineSplitCrops(ctx, done);
    expect(changed).toBe(true);
    expect(ctx.local.layout.face).toEqual(accurateVision.face);
    expect(ctx.local.layout.eyeL).toEqual(accurateVision.eyeL);
    expect(ctx.local.layout.eyeR).toEqual(accurateVision.eyeR);
  });

  it('rejects a downward-drifted tiny vision layout even when full-canvas anchors are not present', async () => {
    const { raw, realLayout, chestGapLayout } = buildHandsOnChestScene();
    const ctx = makeCtx(raw, realLayout, { visionLayout: Promise.resolve(chestGapLayout) });

    const changed = await refineSplitCrops(ctx, new Map());
    expect(changed).toBe(false);
    expect(ctx.local.layout.face).toEqual(realLayout.face);
  });

  it('heals a reopened lockedLayout that was corrupted below bodyMinY (face stuck between hands)', async () => {
    const { raw, done, chestGapLayout } = buildHandsOnChestScene();
    const ctx = makeCtx(raw, chestGapLayout, { lockedLayout: true, visionLayout: Promise.resolve(null) });

    const changed = await refineSplitCrops(ctx, done);
    expect(changed).toBe(true);
    expect(ctx.local.layout.face.y).toBeLessThan(90);
    expect(ctx.local.layout.face.y + ctx.local.layout.face.h).toBeLessThan(142);
    expect(ctx.crops.get('face')).toBeDefined();
    expect(ctx.crops.get('face')!.geom.cy).toBeLessThan(80);
  });

  it('preserves a valid tuned lockedLayout sitting cleanly in the head above bodyMinY', async () => {
    const { raw, done, realLayout } = buildHandsOnChestScene();
    const tuned: Layout = { ...realLayout, face: { x: 98, y: 54, w: 82, h: 72 } };
    const ctx = makeCtx(raw, tuned, { lockedLayout: true, visionLayout: Promise.resolve(null) });

    const changed = await refineSplitCrops(ctx, done);
    expect(changed).toBe(false);
    expect(ctx.local.layout.face).toEqual(tuned.face);
  });

  it('does not let uncovered patterned background stripes bloat an already anchor-valid head box when vision fails', async () => {
    const { raw, done, realLayout, chestGapLayout } = buildHandsOnChestScene();
    // Paint a non-white patterned magazine stripe around the upper head that full-canvas transparent layers do not cover
    paintRect(raw, 20, 20, 40, 120, [195, 180, 210, 255]);
    paintRect(raw, 220, 20, 40, 120, [195, 180, 210, 255]);
    const ctx = makeCtx(raw, realLayout, { visionLayout: Promise.resolve(chestGapLayout) });

    await refineSplitCrops(ctx, done);
    expect(ctx.local.layout.face.w).toBeLessThanOrEqual(realLayout.face.w * 1.35);
    expect(ctx.local.layout.face.y).toBeLessThan(90);
  });

  it('invokes vision face detection when healing a corrupted lockedLayout, but skips vision for a valid lockedLayout', async () => {
    const prevPlatform = getPlatform();
    const detectFaceLayout = vi.fn(async () => ({
      eyeL: { h: 30, w: 70, x: 395, y: 192 },
      eyeR: { h: 30, w: 70, x: 540, y: 202 },
      face: { h: 175, w: 280, x: 360, y: 120 },
      mouth: { h: 20, w: 60, x: 470, y: 260 },
    }));
    const uploadReference = vi.fn(async () => 'https://example.com/ref.png');
    setPlatform({
      ...prevPlatform,
      ai: { ...prevPlatform.ai, detectFaceLayout, uploadReference },
    });
    try {
      const { raw, done, realLayout, chestGapLayout } = buildHandsOnChestScene();

      // Valid lockedLayout: must NOT trigger vision or uploadReference
      const validCtx = makeCtx(raw, realLayout, { lockedLayout: true });
      expect(await refineSplitCrops(validCtx, done)).toBe(false);
      expect(detectFaceLayout).not.toHaveBeenCalled();

      // Corrupted lockedLayout (below bodyMinY): unlocks, runs vision grounding, and snaps face back to the real head
      const brokenCtx = makeCtx(raw, chestGapLayout, { lockedLayout: true });
      expect(await refineSplitCrops(brokenCtx, done)).toBe(true);
      expect(detectFaceLayout).toHaveBeenCalledTimes(1);
      expect(brokenCtx.lockedLayout).toBe(false);
      expect(brokenCtx.local.layout.face.y).toBeLessThan(90);
      expect(brokenCtx.local.layout.eyeL.y).toBeGreaterThan(60);
      expect(brokenCtx.local.layout.eyeL.y).toBeLessThan(110);
    } finally {
      setPlatform(prevPlatform);
    }
  });
});
