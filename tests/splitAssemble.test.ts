import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { computeSingleLayerExpandGeom } from '../src/core/edgeOutpaint.ts';
import { createImage } from '../src/core/image.ts';
import type { RawImage } from '../src/core/types.ts';
import { assembleSplit, type DoneLayer, type PlacedCache, type SplitCtx } from '../src/ui/nbSplit.ts';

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
    getContext() {
      return {
        imageSmoothingQuality: 'high',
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
        putImageData(
          img: { data: Uint8ClampedArray; width: number; height: number },
          dx: number,
          dy: number,
          dirtyX = 0,
          dirtyY = 0,
          dirtyW = img.width,
          dirtyH = img.height,
        ) {
          for (let y = 0; y < dirtyH; y++) {
            const sy = dirtyY + y;
            const ty = dy + sy;
            if (sy < 0 || sy >= img.height || ty < 0 || ty >= _h) continue;
            for (let x = 0; x < dirtyW; x++) {
              const sx = dirtyX + x;
              const tx = dx + sx;
              if (sx < 0 || sx >= img.width || tx < 0 || tx >= _w) continue;
              const so = (sy * img.width + sx) * 4;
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
              if (sa === 1) {
                buf[to] = sdata[so];
                buf[to + 1] = sdata[so + 1];
                buf[to + 2] = sdata[so + 2];
                buf[to + 3] = 255;
              } else {
                const da = buf[to + 3] / 255;
                const oa = sa + da * (1 - sa);
                buf[to] = Math.round((sdata[so] * sa + buf[to] * da * (1 - sa)) / oa);
                buf[to + 1] = Math.round((sdata[so + 1] * sa + buf[to + 1] * da * (1 - sa)) / oa);
                buf[to + 2] = Math.round((sdata[so + 2] * sa + buf[to + 2] * da * (1 - sa)) / oa);
                buf[to + 3] = Math.round(oa * 255);
              }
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

function makeSplitCtx(raw: RawImage, owner: Uint8Array): SplitCtx {
  const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });
  return {
    crops: new Map(),
    local: {
      canvas: { width: raw.width, height: raw.height },
      layout: {
        axisX: raw.width / 2,
        bounds: box(Math.round(raw.width * 0.2), Math.round(raw.height * 0.05), Math.round(raw.width * 0.6), Math.round(raw.height * 0.9)),
        eyeL: box(Math.round(raw.width * 0.4), Math.round(raw.height * 0.2), 16, 12),
        eyeR: box(Math.round(raw.width * 0.54), Math.round(raw.height * 0.2), 16, 12),
        face: box(Math.round(raw.width * 0.35), Math.round(raw.height * 0.14), Math.round(raw.width * 0.3), Math.round(raw.height * 0.18)),
        mouth: box(Math.round(raw.width * 0.46), Math.round(raw.height * 0.27), 16, 8),
        neckY: Math.round(raw.height * 0.32),
      },
      mode: 'local',
      name: 'test',
      notes: [],
      owner,
      parts: [],
      rig: {} as never,
      source: raw,
      textures: new Map(),
    },
    lockedLayout: true,
    raw,
    ref: { blob: new Blob(), height: raw.height, ratio: '3:4', width: raw.width },
    uploads: new Map(),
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
    return {
      width: s.width,
      height: s.height,
      _data: s.data,
      close() {},
    };
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('assembleSplit mixed 1K/2K full-canvas layers and drift warnings', () => {
  it('rescales 1K full-canvas accessory layers (headwear, chest_bow, custom acc_*) onto the 2K model canvas', async () => {
    // Source reference at 2K size (240x320 represents 1792x2304 scaled down 1:8)
    const W = 240;
    const H = 320;
    const raw = createImage(W, H);
    // White background like prepareReference()
    paintRect(raw, 0, 0, W, H, [255, 255, 255, 255]);
    // Character silhouette on source: back_hair, beret hat, choker, and torso
    paintRect(raw, 70, 40, 100, 120, [30, 30, 45, 255]); // back hair
    paintRect(raw, 80, 20, 80, 32, [20, 25, 40, 255]); // headwear (beret)
    paintRect(raw, 104, 100, 32, 16, [180, 30, 60, 255]); // chest_bow (choker)
    paintRect(raw, 150, 64, 20, 28, [210, 180, 40, 255]); // custom hair pin
    paintRect(raw, 80, 116, 80, 160, [60, 70, 90, 255]); // body

    const owner = new Uint8Array(W * H);
    for (let y = 20; y < 276; y++) {
      for (let x = 70; x < 170; x++) owner[y * W + x] = 1;
    }

    // 2K back_hair (240x320)
    const backHair2K = makeSurface(W, H);
    paintRect(backHair2K, 70, 40, 100, 120, [30, 30, 45, 255]);

    // 1K headwear (120x160 — exact half of 240x320!) drawn at matching 1K coordinates (40, 10, 40, 16)
    const headwear1K = makeSurface(W / 2, H / 2);
    paintRect(headwear1K, 40, 10, 40, 16, [20, 25, 40, 255]);

    // 1K chest_bow (120x160) drawn at matching 1K coordinates (52, 50, 16, 8)
    const chestBow1K = makeSurface(W / 2, H / 2);
    paintRect(chestBow1K, 52, 50, 16, 8, [180, 30, 60, 255]);

    // 1K custom accessory (120x160) drawn at matching 1K coordinates (75, 32, 10, 14)
    const custom1K = makeSurface(W / 2, H / 2);
    paintRect(custom1K, 75, 32, 10, 14, [210, 180, 40, 255]);

    const ctx = makeSplitCtx(raw, owner);
    const done = new Map<string, DoneLayer>([
      ['headwear', { file: makeLayerFile('headwear.png', headwear1K), version: 1 }],
      ['back_hair', { file: makeLayerFile('back_hair.png', backHair2K), version: 1 }],
      ['chest_bow', { file: makeLayerFile('chest_bow.png', chestBow1K), version: 1 }],
      ['acc_hard_head_pin', { file: makeLayerFile('acc_hard_head_pin.png', custom1K), version: 1 }],
    ]);
    const cache: PlacedCache = new Map();

    // Put 1K headwear BEFORE 2K back_hair in ids to also verify canvas sizing prefers the largest full layer (2K)
    const assembled = await assembleSplit(ctx, 'goth-girl', ['headwear', 'back_hair', 'chest_bow', 'acc_hard_head_pin'], done, cache);

    expect(assembled.manifest.canvas).toEqual({ width: W, height: H });

    const hw = assembled.manifest.parts.find((p) => p.id === 'headwear')!;
    const hwEntry = assembled.entries.find((e) => e.name === 'headwear.png')!;
    expect(hw.x).toBe(80);
    expect(hw.y).toBe(20);
    expect(hwEntry.image.width).toBe(80);
    expect(hwEntry.image.height).toBe(32);

    const bow = assembled.manifest.parts.find((p) => p.id === 'chest_bow')!;
    const bowEntry = assembled.entries.find((e) => e.name === 'chest_bow.png')!;
    expect(bow.x).toBe(104);
    expect(bow.y).toBe(100);
    expect(bowEntry.image.width).toBe(32);
    expect(bowEntry.image.height).toBe(16);

    const pin = assembled.manifest.parts.find((p) => p.id === 'acc_hard_head_pin')!;
    const pinEntry = assembled.entries.find((e) => e.name === 'acc_hard_head_pin.png')!;
    expect(pin.x).toBe(150);
    expect(pin.y).toBe(64);
    expect(pinEntry.image.width).toBe(20);
    expect(pinEntry.image.height).toBe(28);

    // Properly aligned layers must not emit misplaced warnings
    expect(assembled.warnings.headwear).toBeUndefined();
    expect(assembled.warnings.chest_bow).toBeUndefined();
    expect(assembled.warnings.acc_hard_head_pin).toBeUndefined();
  });

  it('invalidates cached 1K placement when a 2K layer arrives later in the same session', async () => {
    const W = 240;
    const H = 320;
    const raw = createImage(W, H);
    paintRect(raw, 0, 0, W, H, [255, 255, 255, 255]);
    paintRect(raw, 80, 20, 80, 32, [20, 25, 40, 255]);
    const owner = new Uint8Array(W * H);
    for (let y = 20; y < 280; y++) for (let x = 70; x < 170; x++) owner[y * W + x] = 1;

    const headwear1K = makeSurface(W / 2, H / 2);
    paintRect(headwear1K, 40, 10, 40, 16, [20, 25, 40, 255]);
    const backHair2K = makeSurface(W, H);
    paintRect(backHair2K, 70, 40, 100, 120, [30, 30, 45, 255]);

    const ctx = makeSplitCtx(raw, owner);
    const cache: PlacedCache = new Map();
    const done = new Map<string, DoneLayer>([['headwear', { file: makeLayerFile('headwear.png', headwear1K), version: 1 }]]);

    // First assembly when only 1K headwear exists
    const first = await assembleSplit(ctx, 'goth-girl', ['back_hair', 'headwear'], done, cache);
    expect(first.manifest.canvas).toEqual({ width: W / 2, height: H / 2 });

    // Second assembly after 2K back_hair finishes — headwear must rescale to 2K coordinates
    done.set('back_hair', { file: makeLayerFile('back_hair.png', backHair2K), version: 1 });
    const second = await assembleSplit(ctx, 'goth-girl', ['back_hair', 'headwear'], done, cache);
    expect(second.manifest.canvas).toEqual({ width: W, height: H });
    const hw = second.manifest.parts.find((p) => p.id === 'headwear')!;
    expect(hw.x).toBe(80);
    expect(hw.y).toBe(20);
  });

  it('flags a drifted or hallucinated full-canvas layer (such as a misplaced leg or floating hat) with a misplaced warning', async () => {
    const W = 240;
    const H = 320;
    const raw = createImage(W, H);
    paintRect(raw, 0, 0, W, H, [255, 255, 255, 255]);
    paintRect(raw, 80, 40, 80, 160, [50, 60, 80, 255]); // torso/head silhouette (half-body, no shoes on left margin)
    const owner = new Uint8Array(W * H);
    for (let y = 40; y < 200; y++) for (let x = 80; x < 160; x++) owner[y * W + x] = 1;

    const backHair2K = makeSurface(W, H);
    paintRect(backHair2K, 80, 40, 80, 100, [50, 60, 80, 255]);

    // Hallucinated left leg floating out in empty left background at (12, 180)
    const badLeg2K = makeSurface(W, H);
    paintRect(badLeg2K, 12, 180, 44, 70, [25, 25, 30, 255]);

    const ctx = makeSplitCtx(raw, owner);
    const done = new Map<string, DoneLayer>([
      ['back_hair', { file: makeLayerFile('back_hair.png', backHair2K), version: 1 }],
      ['leg_l', { file: makeLayerFile('leg_l.png', badLeg2K), version: 1 }],
    ]);

    const assembled = await assembleSplit(ctx, 'half-body', ['back_hair', 'leg_l'], done, new Map());
    expect(assembled.warnings.leg_l).toBe('misplaced');
    expect(assembled.warnings.back_hair).toBeUndefined();
  });

  it('normalises arbitrary non-2x full-canvas resolution mismatches (e.g. upstream returning 3/4 size on a 2K layer)', async () => {
    const W = 240;
    const H = 320;
    const raw = createImage(W, H);
    paintRect(raw, 0, 0, W, H, [255, 255, 255, 255]);
    paintRect(raw, 72, 200, 36, 96, [45, 55, 75, 255]); // left leg on 2K canvas
    const owner = new Uint8Array(W * H);
    for (let y = 40; y < 296; y++) for (let x = 70; x < 170; x++) owner[y * W + x] = 1;

    const backHair2K = makeSurface(W, H);
    paintRect(backHair2K, 70, 40, 100, 120, [30, 30, 45, 255]);

    // Upstream returned 180x240 (0.75x of 240x320) for leg_l
    const legWeird = makeSurface(180, 240);
    paintRect(legWeird, 54, 150, 27, 72, [45, 55, 75, 255]);

    const ctx = makeSplitCtx(raw, owner);
    const done = new Map<string, DoneLayer>([
      ['back_hair', { file: makeLayerFile('back_hair.png', backHair2K), version: 1 }],
      ['leg_l', { file: makeLayerFile('leg_l.png', legWeird), version: 1 }],
    ]);

    const assembled = await assembleSplit(ctx, 'full-body', ['back_hair', 'leg_l'], done, new Map());
    const leg = assembled.manifest.parts.find((p) => p.id === 'leg_l')!;
    const legEntry = assembled.entries.find((e) => e.name === 'leg_l.png')!;
    expect(leg.x).toBe(72);
    expect(leg.y).toBe(200);
    expect(legEntry.image.width).toBe(36);
    expect(legEntry.image.height).toBe(96);
    expect(assembled.warnings.leg_l).toBeUndefined();
  });

  it('auto-carves drooping headwear over the face and snaps a widely drifted skirt back onto the waist during assembly', async () => {
    const W = 240;
    const H = 320;
    const raw = createImage(W, H);
    paintRect(raw, 0, 0, W, H, [255, 255, 255, 255]);
    // Beret on top of head (80..160, 20..44)
    paintRect(raw, 80, 20, 80, 24, [20, 20, 26, 255]);
    // Pale face (84..156, 44..102) with blue left eye (92..106, 58..68)
    paintRect(raw, 84, 44, 72, 58, [242, 224, 220, 255]);
    paintRect(raw, 92, 58, 14, 10, [85, 175, 235, 255]);
    // Torso (84..156, 102..180)
    paintRect(raw, 84, 102, 72, 78, [35, 38, 48, 255]);
    // Skirt with silver belt and purple gem (76..156, 180..240)
    paintRect(raw, 76, 180, 80, 60, [22, 22, 28, 255]);
    paintRect(raw, 78, 186, 76, 8, [212, 216, 226, 255]);
    paintRect(raw, 132, 198, 12, 12, [152, 82, 212, 255]);

    const owner = new Uint8Array(W * H);
    for (let y = 20; y < 240; y++) for (let x = 76; x < 160; x++) owner[y * W + x] = 1;

    // 2K back_hair
    const backHair2K = makeSurface(W, H);
    paintRect(backHair2K, 76, 24, 88, 100, [25, 25, 32, 255]);

    // 1K headwear (120x160) with a drooping black underside covering upper face & left eye
    const headwear1K = makeSurface(W / 2, H / 2);
    paintRect(headwear1K, 40, 10, 40, 28, [20, 20, 26, 255]); // maps to (80..160, 20..76) on 2K!

    // 2K skirt drifted +34px right, +10px down off the waist
    const driftedSkirt2K = makeSurface(W, H);
    paintRect(driftedSkirt2K, 110, 190, 80, 60, [22, 22, 28, 255]);
    paintRect(driftedSkirt2K, 112, 196, 76, 8, [212, 216, 226, 255]);
    paintRect(driftedSkirt2K, 166, 208, 12, 12, [152, 82, 212, 255]);

    const ctx = makeSplitCtx(raw, owner);
    const done = new Map<string, DoneLayer>([
      ['back_hair', { file: makeLayerFile('back_hair.png', backHair2K), version: 1 }],
      ['headwear', { file: makeLayerFile('headwear.png', headwear1K), version: 1 }],
      ['skirt', { file: makeLayerFile('skirt.png', driftedSkirt2K), version: 1 }],
    ]);

    const assembled = await assembleSplit(ctx, 'goth-girl', ['back_hair', 'headwear', 'skirt'], done, new Map());

    // Headwear face-droop over blue eye at (98, 62) was carved away, crown at (120, 30) preserved
    const hwPart = assembled.manifest.parts.find((p) => p.id === 'headwear')!;
    const hwImg = assembled.entries.find((e) => e.name === 'headwear.png')!.image;
    const ex = 98 - hwPart.x;
    const ey = 62 - hwPart.y;
    if (ex >= 0 && ex < hwImg.width && ey >= 0 && ey < hwImg.height) {
      expect(hwImg.data[(ey * hwImg.width + ex) * 4 + 3]).toBe(0);
    }
    const cx = 120 - hwPart.x;
    const cy = 30 - hwPart.y;
    expect(hwImg.data[(cy * hwImg.width + cx) * 4 + 3]).toBe(255);

    // Drifted skirt snapped cleanly back onto (76, 180) with no misplaced warning
    const skirtPart = assembled.manifest.parts.find((p) => p.id === 'skirt')!;
    expect(Math.abs(skirtPart.x - 76)).toBeLessThanOrEqual(1);
    expect(Math.abs(skirtPart.y - 180)).toBeLessThanOrEqual(1);
    expect(assembled.warnings.skirt).toBeUndefined();
  });

  it('runs Phase 1 source restoration, global occlusion DAG, default clipping metadata, and composite Auto-QA during assembly', async () => {
    const W = 160;
    const H = 200;
    const raw = createImage(W, H);
    paintRect(raw, 0, 0, W, H, [255, 255, 255, 255]);
    // Crisp face (44..116, 30..100) with subtle warm tint & cheek detail
    paintRect(raw, 44, 30, 72, 70, [246, 222, 210, 255]);
    paintRect(raw, 60, 72, 40, 8, [238, 198, 190, 255]);
    // Crisp front hair bangs (40..120, 20..52) with bright highlight streak
    paintRect(raw, 40, 20, 80, 32, [55, 45, 115, 255]);
    paintRect(raw, 64, 28, 24, 8, [105, 90, 175, 255]);
    // Side hair behind chest_bow in source
    paintRect(raw, 36, 52, 28, 70, [55, 45, 115, 255]);
    paintRect(raw, 44, 96, 68, 28, [205, 45, 75, 255]); // chest_bow on top of hair_side_l

    const owner = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const o = (y * W + x) * 4;
        if (raw.data[o] < 252 || raw.data[o + 1] < 252 || raw.data[o + 2] < 252) owner[y * W + x] = 1;
      }
    }

    // Slightly shifted/blurred AI layers
    const aiFace = makeSurface(W, H);
    paintRect(aiFace, 44, 30, 72, 70, [234, 210, 198, 255]); // 12 units dimmer than source
    const aiFront = makeSurface(W, H);
    paintRect(aiFront, 40, 20, 80, 32, [65, 55, 125, 255]); // missing highlight
    const aiSideL = makeSurface(W, H);
    paintRect(aiSideL, 36, 52, 28, 70, [55, 45, 115, 255]);
    const aiBow = makeSurface(W, H);
    paintRect(aiBow, 44, 96, 68, 28, [205, 45, 75, 255]);

    const ctx = makeSplitCtx(raw, owner);
    const done = new Map<string, DoneLayer>([
      ['body', { file: makeLayerFile('body.png', aiFace), version: 1 }],
      ['front_hair', { file: makeLayerFile('front_hair.png', aiFront), version: 1 }],
      ['hair_side_l', { file: makeLayerFile('hair_side_l.png', aiSideL), version: 1 }],
      ['chest_bow', { file: makeLayerFile('chest_bow.png', aiBow), version: 1 }],
    ]);

    const assembled = await assembleSplit(ctx, 'phase1-test', ['body', 'front_hair', 'hair_side_l', 'chest_bow'], done, new Map());

    // 1. Global occlusion DAG promoted chest_bow above hair_side_l
    const bowZ = assembled.manifest.parts.find((p) => p.id === 'chest_bow')!.z;
    const sideZ = assembled.manifest.parts.find((p) => p.id === 'hair_side_l')!.z;
    expect(bowZ).toBeGreaterThan(sideZ);

    // 2. Visible highlight on front_hair restored crisply from source
    const fhPart = assembled.manifest.parts.find((p) => p.id === 'front_hair')!;
    const fhImg = assembled.entries.find((e) => e.name === 'front_hair.png')!.image;
    const hx = 72 - fhPart.x;
    const hy = 31 - fhPart.y;
    const ho = (hy * fhImg.width + hx) * 4;
    expect([...fhImg.data.slice(ho, ho + 3)]).toEqual([105, 90, 175]);

    // 3. Static composite Auto-QA populated and reports high fidelity
    expect(assembled.qa).toBeDefined();
    expect(assembled.qa!.psnr).toBeGreaterThan(35);
    expect(assembled.qa!.fgIoU).toBeGreaterThan(0.95);
    expect(assembled.qa!.passed).toBe(true);
  });

  it('runs zero-GPU Phase 2 hair subdivision, residual accessory recovery, and procedural lighting on Nano Banana splits', async () => {
    const W = 240;
    const H = 320;
    const raw = createImage(W, H);
    paintRect(raw, 0, 0, W, H, [255, 255, 255, 255]);

    // Long back hair extending well below chin (y=36..240)
    paintRect(raw, 62, 36, 116, 204, [38, 42, 92, 255]);
    // Body / torso & neck (y=98..286)
    paintRect(raw, 80, 98, 80, 188, [68, 84, 130, 255]);
    // Face (y=44..102, x=84..156)
    paintRect(raw, 84, 44, 72, 58, [246, 224, 212, 255]);
    // Front hair bangs + hanging left/right side locks extending down past chin
    paintRect(raw, 76, 30, 88, 30, [48, 54, 118, 255]); // bangs
    paintRect(raw, 68, 52, 20, 96, [48, 54, 118, 255]); // left side lock
    paintRect(raw, 152, 52, 20, 96, [48, 54, 118, 255]); // right side lock
    // Dropped bright golden chest brooch present in source ONLY (missed by Nano Banana body layer!)
    paintRect(raw, 106, 140, 28, 24, [248, 204, 44, 255]);

    const owner = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const o = (y * W + x) * 4;
        if (raw.data[o] < 250 || raw.data[o + 1] < 250 || raw.data[o + 2] < 250) owner[y * W + x] = 1;
      }
    }

    const aiBack = makeSurface(W, H);
    paintRect(aiBack, 62, 36, 116, 204, [38, 42, 92, 255]);
    const aiBody = makeSurface(W, H);
    paintRect(aiBody, 80, 98, 80, 188, [68, 84, 130, 255]); // brooch painted over!
    const aiFront = makeSurface(W, H);
    paintRect(aiFront, 76, 30, 88, 30, [48, 54, 118, 255]);
    paintRect(aiFront, 68, 52, 20, 96, [48, 54, 118, 255]);
    paintRect(aiFront, 152, 52, 20, 96, [48, 54, 118, 255]);

    const ctx = makeSplitCtx(raw, owner);
    // Face close-up crop maps 1:1 to face region
    ctx.crops.set('face', {
      blob: new Blob(),
      geom: { canvasH: H, canvasW: W, ch: H, cw: W, cx: 0, cy: 0, ox: 0, oy: 0, ratio: '3:4', u: 1 },
    });
    const aiFace = makeSurface(W, H);
    paintRect(aiFace, 84, 44, 72, 58, [246, 224, 212, 255]);

    const done = new Map<string, DoneLayer>([
      ['back_hair', { file: makeLayerFile('back_hair.png', aiBack), version: 1 }],
      ['body', { file: makeLayerFile('body.png', aiBody), version: 1 }],
      ['front_hair', { file: makeLayerFile('front_hair.png', aiFront), version: 1 }],
      ['face', { file: makeLayerFile('face.png', aiFace), version: 1 }],
    ]);

    // Standard-like tier ids (no dedicated hair_side_l/r or hair_tip_l/r layers)
    const assembled = await assembleSplit(ctx, 'nb-phase2', ['back_hair', 'front_hair', 'body', 'face'], done, new Map());
    const partIds = new Set(assembled.manifest.parts.map((p) => p.id));

    // 1. Hair subdivision split side locks and lower back hair tips automatically
    expect(assembled.enhancement).toBeDefined();
    expect(assembled.enhancement!.subdividedHairParts.length).toBeGreaterThanOrEqual(2);
    expect(partIds.has('hair_side_l') || partIds.has('hair_side_r')).toBe(true);
    expect(partIds.has('back_hair_low')).toBe(true);

    // 2. Residual accessory recovery extracted the missed golden chest brooch
    expect(assembled.enhancement!.residualAccessoryParts.length).toBeGreaterThanOrEqual(1);
    expect(assembled.manifest.parts.some((p) => p.id.startsWith('acc_'))).toBe(true);

    // 3. Procedural lighting added multiply bangs & chin shadows clipped to face / body
    const hairShadow = assembled.manifest.parts.find((p) => p.id === 'hair_shadow_on_face');
    const chinShadow = assembled.manifest.parts.find((p) => p.id === 'chin_shadow_on_neck');
    expect(hairShadow).toBeDefined();
    expect(hairShadow!.blendMode).toBe('multiply');
    expect(hairShadow!.clippingId).toBe('face');
    expect(hairShadow!.parentId).toBe('face');
    expect(chinShadow).toBeDefined();
    expect(chinShadow!.blendMode).toBe('multiply');
    expect(chinShadow!.clippingId).toBe('body');

    // 4. Ultra-tier guard: when hair_side_l/r & hair_tip_l/r are planned in ids, hair subdivision does not duplicate them
    const ultraAssembled = await assembleSplit(
      ctx,
      'nb-ultra-guard',
      ['back_hair', 'front_hair', 'hair_side_l', 'hair_side_r', 'hair_tip_l', 'hair_tip_r', 'body', 'face'],
      done,
      new Map(),
    );
    expect(ultraAssembled.enhancement?.subdividedHairParts ?? []).toEqual([]);
  });

  it('flags empty headwear on Ultra splits and losslessly recovers a dropped bonnet/hat from source without carving body diffs', async () => {
    const W = 240;
    const H = 320;
    const raw = createImage(W, H);
    paintRect(raw, 0, 0, W, H, [255, 255, 255, 255]);

    // Ornate Lolita bonnet/hat sitting on the crown above face (y=8..42, x=70..170)
    paintRect(raw, 70, 8, 100, 34, [42, 32, 54, 255]);
    paintRect(raw, 80, 14, 80, 18, [238, 232, 236, 255]); // white lace trim
    paintRect(raw, 108, 16, 24, 14, [185, 32, 52, 255]); // red rose on bonnet
    // Front hair crown/bangs below bonnet (y=40..66)
    paintRect(raw, 76, 40, 88, 26, [225, 145, 175, 255]);
    // Back hair (y=36..220)
    paintRect(raw, 62, 36, 116, 184, [215, 130, 165, 255]);
    // Face (y=50..108, x=84..156)
    paintRect(raw, 84, 50, 72, 58, [246, 224, 212, 255]);
    // Side hair ornaments (red bows on left & right of head, y=56..78)
    paintRect(raw, 56, 56, 18, 22, [190, 28, 48, 255]);
    paintRect(raw, 166, 56, 18, 22, [190, 28, 48, 255]);
    // Body / torso + chest bow + small body alignment difference (simulating skirt/arm diff that must NOT become an Ultra residual)
    paintRect(raw, 80, 108, 80, 176, [44, 50, 86, 255]);
    paintRect(raw, 104, 114, 32, 18, [198, 42, 66, 255]);
    paintRect(raw, 96, 210, 28, 24, [245, 210, 60, 255]); // body-area diff

    const owner = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const o = (y * W + x) * 4;
        if (raw.data[o] < 250 || raw.data[o + 1] < 250 || raw.data[o + 2] < 250) owner[y * W + x] = 1;
      }
    }

    // Ultra front_hair cleanly erased the bonnet and painted pink hair crown instead
    const aiFront = makeSurface(W, H);
    paintRect(aiFront, 76, 36, 88, 30, [225, 145, 175, 255]);
    const aiBack = makeSurface(W, H);
    paintRect(aiBack, 62, 36, 116, 184, [215, 130, 165, 255]);
    const aiBody = makeSurface(W, H);
    paintRect(aiBody, 80, 108, 80, 176, [44, 50, 86, 255]);
    const aiHairOrn = makeSurface(W / 2, H / 2);
    paintRect(aiHairOrn, 28, 28, 9, 11, [190, 28, 48, 255]);
    paintRect(aiHairOrn, 83, 28, 9, 11, [190, 28, 48, 255]);
    const aiChestBow = makeSurface(W / 2, H / 2);
    paintRect(aiChestBow, 52, 57, 16, 9, [198, 42, 66, 255]);
    // Blank transparent 1K headwear (model returned empty PNG)
    const blankHeadwear1K = makeSurface(W / 2, H / 2);

    const ctx = makeSplitCtx(raw, owner);
    const ids = ['back_hair', 'front_hair', 'body', 'headwear', 'hair_ornament', 'chest_bow'];
    const doneBlank = new Map<string, DoneLayer>([
      ['back_hair', { file: makeLayerFile('back_hair.png', aiBack), version: 1 }],
      ['front_hair', { file: makeLayerFile('front_hair.png', aiFront), version: 1 }],
      ['body', { file: makeLayerFile('body.png', aiBody), version: 1 }],
      ['hair_ornament', { file: makeLayerFile('hair_ornament.png', aiHairOrn), version: 1 }],
      ['chest_bow', { file: makeLayerFile('chest_bow.png', aiChestBow), version: 1 }],
      ['headwear', { file: makeLayerFile('headwear.png', blankHeadwear1K), version: 1 }],
    ]);

    const assembled = await assembleSplit(ctx, 'ultra-blank-hat', ids, doneBlank, new Map());

    // 1. Blank headwear is flagged with `empty` warning instead of silent success
    expect(assembled.warnings.headwear).toBe('empty');

    // 2. Crown-only residual recovery restored the bonnet as `headwear` above the head
    const recoveredHat = assembled.manifest.parts.find((p) => p.id === 'headwear');
    expect(recoveredHat).toBeDefined();
    expect(recoveredHat!.head).toBe(true);
    expect(recoveredHat!.z).toBeGreaterThanOrEqual(12);
    expect(recoveredHat!.y).toBeLessThan(30);
    expect(assembled.enhancement?.residualAccessoryParts).toContain('headwear');
    expect(assembled.recoveredLayers?.headwear).toBeDefined();
    expect(assembled.recoveredLayers!.headwear!.width).toBeGreaterThan(0);

    // 3. Body-area alignment diffs were NOT carved into fake Ultra body accessories
    expect(assembled.manifest.parts.some((p) => p.id.startsWith('acc_soft_body_res') || p.id.startsWith('acc_hard_body_res'))).toBe(false);

    // 4. Failed headwear (absent from `done` entirely) still triggers crown recovery once core head layers finish
    const doneFailed = new Map(doneBlank);
    doneFailed.delete('headwear');
    const assembledFailed = await assembleSplit(ctx, 'ultra-failed-hat', ids, doneFailed, new Map());
    expect(assembledFailed.manifest.parts.some((p) => p.id === 'headwear')).toBe(true);
    expect(assembledFailed.recoveredLayers?.headwear).toBeDefined();

    // 5. Normal non-empty headwear suppresses residual carving completely (no duplicate headwear or body residuals)
    const validHeadwear1K = makeSurface(W / 2, H / 2);
    paintRect(validHeadwear1K, 35, 4, 50, 17, [42, 32, 54, 255]);
    paintRect(validHeadwear1K, 40, 7, 40, 9, [238, 232, 236, 255]);
    paintRect(validHeadwear1K, 54, 8, 12, 7, [185, 32, 52, 255]);
    const doneValid = new Map(doneBlank);
    doneValid.set('headwear', { file: makeLayerFile('headwear.png', validHeadwear1K), version: 1 });
    const assembledValid = await assembleSplit(ctx, 'ultra-valid-hat', ids, doneValid, new Map());
    expect(assembledValid.warnings.headwear).toBeUndefined();
    expect(assembledValid.recoveredLayers).toBeUndefined();
    expect(assembledValid.enhancement?.residualAccessoryParts ?? []).toEqual([]);
  });

  it('assembles a single regenerated top-expanded headwear layer above y=0, expands canvas upward, and keeps untouched layers aligned', async () => {
    const W = 240;
    const H = 360;
    const raw = createImage(W, H);
    paintRect(raw, 0, 0, W, H, [255, 255, 255, 255]);

    // Original artwork has a bonnet sliced flat right at y=0 (y=0..28, x=68..172)
    paintRect(raw, 68, 0, 104, 28, [44, 34, 58, 255]);
    paintRect(raw, 78, 4, 84, 16, [238, 232, 236, 255]);
    // Front hair + face + back hair + body below
    paintRect(raw, 76, 26, 88, 32, [225, 145, 175, 255]);
    paintRect(raw, 62, 24, 116, 220, [215, 130, 165, 255]);
    paintRect(raw, 84, 46, 72, 58, [246, 224, 212, 255]);
    paintRect(raw, 80, 104, 80, 210, [44, 50, 86, 255]);

    const owner = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const o = (y * W + x) * 4;
        if (raw.data[o] < 250 || raw.data[o + 1] < 250 || raw.data[o + 2] < 250) owner[y * W + x] = 1;
      }
    }

    const aiFront = makeSurface(W, H);
    paintRect(aiFront, 76, 26, 88, 32, [225, 145, 175, 255]);
    const aiBack = makeSurface(W, H);
    paintRect(aiBack, 62, 24, 116, 220, [215, 130, 165, 255]);
    const aiBody = makeSurface(W, H);
    paintRect(aiBody, 80, 104, 80, 210, [44, 50, 86, 255]);

    // Compute top-expanded geom for single-layer headwear regeneration
    const expandGeom = computeSingleLayerExpandGeom(W, H, { h: H, w: W, x: 0, y: 0 }, ['top'], { bottomTouched: true });
    expect(expandGeom).not.toBeNull();

    // Draw regenerated headwear on the expanded canvas: original bonnet at oy..oy+28*u PLUS newly completed crown above oy!
    const genW = Math.round(expandGeom!.canvasW / 2);
    const genH = Math.round(expandGeom!.canvasH / 2);
    const q = genW / expandGeom!.canvasW;
    const hatExpanded = makeSurface(genW, genH);
    const hatX = Math.round((expandGeom!.ox + 68 * expandGeom!.u) * q);
    const hatW = Math.round(104 * expandGeom!.u * q);
    const origTopY = Math.round(expandGeom!.oy * q);
    const origBotY = Math.round((expandGeom!.oy + 28 * expandGeom!.u) * q);
    const crownTopY = Math.max(2, Math.round((expandGeom!.oy - 36 * expandGeom!.u) * q));
    // Completed arched bonnet crown extending into the top expansion zone + exact original lower bonnet
    paintRect(hatExpanded, hatX, crownTopY, hatW, origBotY - crownTopY, [44, 34, 58, 255]);
    paintRect(
      hatExpanded,
      Math.round((expandGeom!.ox + 78 * expandGeom!.u) * q),
      Math.max(crownTopY + 2, origTopY - 6),
      Math.round(84 * expandGeom!.u * q),
      Math.max(4, Math.round(16 * expandGeom!.u * q)),
      [238, 232, 236, 255],
    );

    const ctx = makeSplitCtx(raw, owner);
    const done = new Map<string, DoneLayer>([
      ['back_hair', { file: makeLayerFile('back_hair.png', aiBack), version: 1 }],
      ['front_hair', { file: makeLayerFile('front_hair.png', aiFront), version: 1 }],
      ['body', { file: makeLayerFile('body.png', aiBody), version: 1 }],
      ['headwear', { file: makeLayerFile('headwear.png', hatExpanded), geom: expandGeom!, version: 2 }],
    ]);

    const assembled = await assembleSplit(ctx, 'single-hat-outpaint', ['back_hair', 'front_hair', 'body', 'headwear'], done, new Map());

    // 1. No misplaced warning even though the newly completed crown extends above the original top border
    expect(assembled.warnings.headwear).toBeUndefined();

    // 2. Canvas expanded upward cleanly and reported sourceFrame so reopening preserves layout alignment
    expect(assembled.sourceFrame).toBeDefined();
    expect(assembled.sourceFrame!.y).toBeGreaterThan(25);
    expect(assembled.manifest.canvas.height).toBe(H + assembled.sourceFrame!.y);

    // 3. Headwear crown sits above original y=0 (inside the newly added headroom) while untouched layers shifted uniformly
    const hatPart = assembled.manifest.parts.find((p) => p.id === 'headwear')!;
    const bodyPart = assembled.manifest.parts.find((p) => p.id === 'body')!;
    expect(hatPart).toBeDefined();
    expect(hatPart.y).toBeLessThan(assembled.sourceFrame!.y);
    expect(bodyPart.y).toBeGreaterThanOrEqual(100 + assembled.sourceFrame!.y);
  });
});
