import type { RawImage } from './types.ts';

export type SpriteSheetBucket = 'eyes' | 'face' | 'full_1k' | 'full_2k';
export type SpriteSheetResolution = '1K' | '2K' | '4K';
export type SpriteSheetAspect = '1:1' | '16:9' | '2:3' | '3:4';

export interface SpriteBatchPlanItem {
  bucket: SpriteSheetBucket;
  /** Number of columns in the grid (1 for an individual unbatched call). */
  cols: number;
  /** Layer IDs drawn in this call, in cell order (1..ids.length). */
  ids: string[];
  /** True when this item uses a multi-cell sprite sheet with a trailing ORIGINAL calibration cell. */
  isSheet: boolean;
  /** Generation resolution sent to the image model. */
  resolution: SpriteSheetResolution;
  /** Number of rows in the grid (1 for an individual unbatched call). */
  rows: number;
}

export interface SpriteSheetGeometry {
  aspect: SpriteSheetAspect;
  /** 1-based index of the ORIGINAL calibration cell (always `partCount + 1`). */
  calibIndex: number;
  /** Height of one cell (image + caption strip) in the sent sheet pixels. */
  cellH: number;
  /** Height of the image area inside one cell in the sent sheet pixels. */
  cellImgH: number;
  /** Width of one cell in the sent sheet pixels. */
  cellW: number;
  cols: number;
  /** Number of populated cells (`partCount + 1`, including ORIGINAL). */
  populated: number;
  rows: number;
  sheetH: number;
  sheetW: number;
  /** Source tile aspect ratio (width / height). */
  tileH: number;
  tileW: number;
}

export interface ColorAffine {
  bias: [number, number, number];
  gain: [number, number, number];
}

export interface SlicedSpriteCell {
  blank: boolean;
  id: string;
  image: RawImage;
  opaqueRatio: number;
}

export interface SliceSpriteSheetResult {
  alphaNative: boolean;
  calibrationMatch: number;
  calibrationOk: boolean;
  cells: SlicedSpriteCell[];
  colorAffine: ColorAffine;
  shift: { dx: number; dy: number };
}

const SHEET_RATIOS: Record<SpriteSheetAspect, number> = {
  '1:1': 1,
  '16:9': 16 / 9,
  '2:3': 2 / 3,
  '3:4': 3 / 4,
};

/** Max part cells per 1K sheet (2×2 grid: up to 3 parts + 1 ORIGINAL cell — avoids 3×3/4×4 prompt bleed and opaque-sheet fallback). */
export const MAX_PARTS_PER_1K_SHEET = 3;
/** Exact part count for a 2K hero sheet (3 hero parts + 1 ORIGINAL cell in a 2×2 4K grid = full 2K per cell). */
export const HERO_2K_SHEET_PARTS = 3;

/** Picks the tightest grid `(cols, rows)` holding `totalCells` (including the ORIGINAL calibration cell, max 16). */
export function gridForCells(totalCells: number): { cols: number; rows: number } {
  if (totalCells <= 1) return { cols: 1, rows: 1 };
  if (totalCells <= 4) return { cols: 2, rows: 2 };
  if (totalCells <= 6) return { cols: 3, rows: 2 };
  if (totalCells <= 9) return { cols: 3, rows: 3 };
  if (totalCells <= 12) return { cols: 4, rows: 3 };
  return { cols: 4, rows: 4 };
}

/** Picks the closest Nano Banana supported aspect ratio for a grid's natural aspect ratio. */
export function closestSheetAspect(widthOverHeight: number): SpriteSheetAspect {
  let best: SpriteSheetAspect = '1:1';
  let bestDiff = Infinity;
  for (const [k, r] of Object.entries(SHEET_RATIOS) as [SpriteSheetAspect, number][]) {
    const diff = Math.abs(Math.log(widthOverHeight / r));
    if (diff < bestDiff) {
      bestDiff = diff;
      best = k;
    }
  }
  return best;
}

/**
 * Computes break-even sprite-sheet batches for a list of layers while strictly preserving commercial-grade quality:
 * - Grid cap is strictly `2×2` (at most 3 parts + 1 `ORIGINAL` calibration cell) to prevent cross-cell concept bleed
 *   and keep native transparent PNG output intact for white lace/fur/highlights.
 * - `2K` hero layers: packed in exact triples into 2×2 `4K` sheets (~2000px/cell = full 2K, -25% cost vs 3×2K);
 *   remainders of 1 or 2 stay individual `2K` calls (2×2K is cheaper than 1×4K).
 * - `1K` layers (close-ups & small full-canvas parts):
 *   - 1 layer → individual `1K` call
 *   - 2–3 layers → 2×2 `2K` sheet (~1024px/cell = full 1K, -25% to -50% cost).
 */
export function planSpriteBatches(
  ids: readonly string[],
  classify: (id: string) => SpriteSheetBucket,
  opts: { anchorIds?: ReadonlySet<string>; excludeIds?: ReadonlySet<string> } = {},
): SpriteBatchPlanItem[] {
  const buckets: Record<SpriteSheetBucket, string[]> = {
    eyes: [],
    face: [],
    full_1k: [],
    full_2k: [],
  };
  const singles: SpriteBatchPlanItem[] = [];

  for (const id of ids) {
    const bucket = classify(id);
    if (opts.excludeIds?.has(id)) {
      singles.push({
        bucket,
        cols: 1,
        ids: [id],
        isSheet: false,
        resolution: bucket === 'full_2k' ? '2K' : '1K',
        rows: 1,
      });
      continue;
    }
    buckets[bucket].push(id);
  }

  // Keep anchor layers (back_hair, front_hair, body) at the front of full_2k so crop refinement unblocks first.
  if (opts.anchorIds?.size && buckets.full_2k.length > 1) {
    const anchors = buckets.full_2k.filter((id) => opts.anchorIds!.has(id));
    const rest = buckets.full_2k.filter((id) => !opts.anchorIds!.has(id));
    buckets.full_2k = [...anchors, ...rest];
  }

  const out: SpriteBatchPlanItem[] = [];

  // 1) Hero 2K layers: exact chunks of 3 into 2×2 4K sheets; leftover 1-2 stay individual 2K calls.
  for (let i = 0; i < buckets.full_2k.length; ) {
    const rem = buckets.full_2k.length - i;
    if (rem >= HERO_2K_SHEET_PARTS) {
      out.push({
        bucket: 'full_2k',
        cols: 2,
        ids: buckets.full_2k.slice(i, i + HERO_2K_SHEET_PARTS),
        isSheet: true,
        resolution: '4K',
        rows: 2,
      });
      i += HERO_2K_SHEET_PARTS;
    } else {
      out.push({
        bucket: 'full_2k',
        cols: 1,
        ids: [buckets.full_2k[i]],
        isSheet: false,
        resolution: '2K',
        rows: 1,
      });
      i += 1;
    }
  }

  // 2) Small 1K full-canvas, face close-ups, and eye close-ups: pack up to 3 layers per 2×2 2K sheet.
  for (const bucket of ['full_1k', 'face', 'eyes'] as const) {
    const list = buckets[bucket];
    for (let i = 0; i < list.length; i += MAX_PARTS_PER_1K_SHEET) {
      const chunk = list.slice(i, i + MAX_PARTS_PER_1K_SHEET);
      if (chunk.length === 1) {
        out.push({
          bucket,
          cols: 1,
          ids: chunk,
          isSheet: false,
          resolution: '1K',
          rows: 1,
        });
      } else {
        const totalCells = chunk.length + 1; // +1 for ORIGINAL calibration cell
        const { cols, rows } = gridForCells(totalCells);
        out.push({
          bucket,
          cols,
          ids: chunk,
          isSheet: true,
          resolution: '2K',
          rows,
        });
      }
    }
  }

  return [...out, ...singles];
}

/** Computes sheet geometry for tiling `tileW × tileH` into a grid with `partCount` part cells + 1 ORIGINAL cell. */
export function computeSpriteSheetGeometry(
  tileW: number,
  tileH: number,
  partCount: number,
  maxLongSide = 2048,
): SpriteSheetGeometry {
  const populated = partCount + 1;
  const { cols, rows } = gridForCells(populated);
  const baseCellW = 1000;
  const baseImgH = Math.max(1, Math.round((baseCellW * tileH) / Math.max(1, tileW)));
  const band = Math.max(56, Math.round(baseImgH * 0.08));
  const baseCellH = baseImgH + band;
  const gridW = cols * baseCellW;
  const gridH = rows * baseCellH;
  const aspect = closestSheetAspect(gridW / gridH);
  const ratio = SHEET_RATIOS[aspect];

  let rawSheetW: number;
  let rawSheetH: number;
  if (gridW / gridH > ratio) {
    rawSheetW = gridW;
    rawSheetH = Math.round(gridW / ratio);
  } else {
    rawSheetW = Math.round(gridH * ratio);
    rawSheetH = gridH;
  }

  const scale = maxLongSide / Math.max(rawSheetW, rawSheetH);
  return {
    aspect,
    calibIndex: populated,
    cellH: baseCellH * scale,
    cellImgH: baseImgH * scale,
    cellW: baseCellW * scale,
    cols,
    populated,
    rows,
    sheetH: Math.max(1, Math.round(rawSheetH * scale)),
    sheetW: Math.max(1, Math.round(rawSheetW * scale)),
    tileH,
    tileW,
  };
}

/** Builds a clean caption label from a Studio layer ID (e.g. `back_hair` -> `BACK HAIR`). */
export function spriteCellCaption(id: string): string {
  return id.replace(/^acc_(soft|hard)_(head|body)_/, '').replace(/_/g, ' ').toUpperCase();
}

/** Builds the multi-cell sprite-sheet editing prompt for Nano Banana 3 (reusing Studio's per-layer prompts verbatim). */
export function buildSpriteSheetPrompt(
  bucket: SpriteSheetBucket,
  entries: readonly { caption: string; id: string; prompt: string }[],
): string {
  const what =
    bucket === 'eyes'
      ? "the same close-up of a character's eyes"
      : bucket === 'face'
        ? "the same close-up of a character's head and face"
        : 'the same character illustration';
  const lines = [
    `The reference image is a grid sheet: every numbered cell holds ${what} with a white caption strip below it. ` +
      'Edit it into a Live2D sprite part sheet and output a transparent PNG. ' +
      'In each numbered cell keep ONLY the part described for that number, at its exact current position, scale and angle inside that cell, and make everything else inside the picture area of that cell fully transparent (alpha 0). ' +
      'Do not move, resize, re-pose or re-center anything; keep the grid layout, cell borders and caption strips intact; make the grey outer margins and any uncaptioned grey cells fully transparent (alpha 0) too.',
    'Where a kept part is hidden behind another part in the input, smoothly complete the hidden area in the exact same art style, line weight and colours. ' +
      'Keep white or light areas that belong to the kept part (white clothes, hair, socks, eye whites, highlights) fully opaque; only areas outside the kept part become transparent. ' +
      'Preserve the character design faithfully.',
    '',
  ];
  entries.forEach((e, idx) => {
    lines.push(`${idx + 1}. ${e.caption}: ${e.prompt}`);
  });
  lines.push(
    `${entries.length + 1}. ORIGINAL: the entire character unchanged at exact original colours and position; make only the plain background around the character transparent (alpha 0).`,
  );
  return lines.join('\n');
}

// ---- pure RGBA slicing, shift alignment & affine color calibration ------------------------------------------------

function bilinearSample(img: RawImage, fx: number, fy: number, out: [number, number, number, number]): void {
  const { data, height, width } = img;
  const x = Math.max(0, Math.min(width - 1, fx));
  const y = Math.max(0, Math.min(height - 1, fy));
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const wx = x - x0;
  const wy = y - y0;
  const w00 = (1 - wx) * (1 - wy);
  const w10 = wx * (1 - wy);
  const w01 = (1 - wx) * wy;
  const w11 = wx * wy;
  const i00 = (y0 * width + x0) * 4;
  const i10 = (y0 * width + x1) * 4;
  const i01 = (y1 * width + x0) * 4;
  const i11 = (y1 * width + x1) * 4;

  const a00 = data[i00 + 3] / 255;
  const a10 = data[i10 + 3] / 255;
  const a01 = data[i01 + 3] / 255;
  const a11 = data[i11 + 3] / 255;
  const a = w00 * a00 + w10 * a10 + w01 * a01 + w11 * a11;
  out[3] = Math.round(Math.max(0, Math.min(1, a)) * 255);
  if (a < 1e-4) {
    out[0] = 0;
    out[1] = 0;
    out[2] = 0;
    return;
  }
  // Premultiplied RGB interpolation prevents dark fringes along transparent edges
  const invA = 1 / a;
  for (let c = 0; c < 3; c++) {
    const v =
      (w00 * a00 * data[i00 + c] +
        w10 * a10 * data[i10 + c] +
        w01 * a01 * data[i01 + c] +
        w11 * a11 * data[i11 + c]) *
      invA;
    out[c] = Math.round(Math.max(0, Math.min(255, v)));
  }
}

/** Extracts a sub-rectangle from `sheet` (trimming `margin` px on every side and padding back cleanly) into `outW × outH`. */
function extractCellImage(
  sheet: RawImage,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  margin: number,
  outW: number,
  outH: number,
): RawImage {
  const cw = Math.max(1, x1 - x0);
  const ch = Math.max(1, y1 - y0);
  const data = new Uint8ClampedArray(outW * outH * 4);
  const px: [number, number, number, number] = [0, 0, 0, 0];
  const minX = x0 + margin;
  const maxX = x1 - margin - 1;
  const minY = y0 + margin;
  const maxY = y1 - margin - 1;

  for (let oy = 0; oy < outH; oy++) {
    const sy = y0 + ((oy + 0.5) * ch) / outH - 0.5;
    if (sy < minY || sy > maxY) continue;
    for (let ox = 0; ox < outW; ox++) {
      const sx = x0 + ((ox + 0.5) * cw) / outW - 0.5;
      if (sx < minX || sx > maxX) continue;
      bilinearSample(sheet, sx, sy, px);
      const di = (oy * outW + ox) * 4;
      data[di] = px[0];
      data[di + 1] = px[1];
      data[di + 2] = px[2];
      data[di + 3] = px[3] < 10 ? 0 : px[3];
    }
  }
  return { data, height: outH, width: outW };
}

/**
 * Fallback border-connected flood-fill backdrop removal when the model returns an opaque sheet without alpha.
 * Unlike a global chroma key, flooding only from the cell perimeter protects interior white sclera, lace,
 * teeth, and white garments from being eroded, with a 1px soft anti-aliased edge feather.
 */
function applyBackdropKey(cell: RawImage, bg: [number, number, number]): void {
  const { data: d, height: h, width: w } = cell;
  if (w < 4 || h < 4) return;
  const total = w * h;
  const t0 = 26;
  const t1 = 62;
  const bgDist = (p: number): number => {
    const i = p * 4;
    return Math.hypot(d[i] - bg[0], d[i + 1] - bg[1], d[i + 2] - bg[2]);
  };

  // Mark pixels outside the extracted active region (alpha === 0) as already exterior so flood starts cleanly at cell edges.
  const visited = new Uint8Array(total);
  const removed = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const trySeed = (p: number) => {
    if (visited[p]) return;
    const a = d[p * 4 + 3];
    if (a === 0) {
      visited[p] = 1;
      removed[p] = 1;
      queue[tail++] = p;
      return;
    }
    if (bgDist(p) <= t0) {
      visited[p] = 1;
      removed[p] = 1;
      d[p * 4 + 3] = 0;
      queue[tail++] = p;
    }
  };

  for (let x = 0; x < w; x++) {
    trySeed(x);
    trySeed((h - 1) * w + x);
  }
  for (let y = 1; y < h - 1; y++) {
    trySeed(y * w);
    trySeed(y * w + (w - 1));
  }

  while (head < tail) {
    const p = queue[head++];
    const x = p % w;
    const y = (p - x) / w;
    if (x > 0) trySeed(p - 1);
    if (x + 1 < w) trySeed(p + 1);
    if (y > 0) trySeed(p - w);
    if (y + 1 < h) trySeed(p + w);
  }

  // Soft 1px anti-aliased feather on opaque pixels directly touching the removed exterior backdrop.
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (removed[p] || d[p * 4 + 3] === 0) continue;
      const touchesBg =
        (x > 0 && removed[p - 1]) ||
        (x + 1 < w && removed[p + 1]) ||
        (y > 0 && removed[p - w]) ||
        (y + 1 < h && removed[p + w]);
      if (!touchesBg) continue;
      const dist = bgDist(p);
      if (dist < t1) {
        const f = Math.max(0, Math.min(1, (dist - t0) / (t1 - t0)));
        d[p * 4 + 3] = Math.round(d[p * 4 + 3] * f);
      }
    }
  }
}

/** Fast coarse-to-fine integer shift estimation aligning `gen` onto `ref` over opaque pixels of `gen`. */
export function estimateCellShift(ref: RawImage, gen: RawImage, maxShift = 8): { dx: number; dy: number } {
  const w = ref.width;
  const h = ref.height;
  if (w !== gen.width || h !== gen.height || w < 16 || h < 16) return { dx: 0, dy: 0 };

  // Subsample stride so alignment stays <3ms even on 2K cells
  const stride = Math.max(1, Math.floor(Math.max(w, h) / 140));
  const sw = Math.floor(w / stride);
  const sh = Math.floor(h / stride);
  const refL = new Float32Array(sw * sh);
  const genL = new Float32Array(sw * sh);
  const genM = new Uint8Array(sw * sh);

  let maskCount = 0;
  for (let y = 0; y < sh; y++) {
    const sy = y * stride;
    for (let x = 0; x < sw; x++) {
      const sx = x * stride;
      const idx = (sy * w + sx) * 4;
      const o = y * sw + x;
      refL[o] = 0.299 * ref.data[idx] + 0.587 * ref.data[idx + 1] + 0.114 * ref.data[idx + 2];
      genL[o] = 0.299 * gen.data[idx] + 0.587 * gen.data[idx + 1] + 0.114 * gen.data[idx + 2];
      if (gen.data[idx + 3] > 128) {
        genM[o] = 1;
        maskCount++;
      }
    }
  }
  if (maskCount < 40) return { dx: 0, dy: 0 };

  const maxS = Math.max(1, Math.ceil(maxShift / stride));
  const evalShift = (sdx: number, sdy: number): number => {
    let err = 0;
    let cnt = 0;
    for (let y = 0; y < sh; y++) {
      const ry = y + sdy;
      if (ry < 0 || ry >= sh) continue;
      for (let x = 0; x < sw; x++) {
        const o = y * sw + x;
        if (!genM[o]) continue;
        const rx = x + sdx;
        if (rx < 0 || rx >= sw) continue;
        const diff = genL[o] - refL[ry * sw + rx];
        err += diff * diff;
        cnt++;
      }
    }
    return cnt > 20 ? err / cnt : Infinity;
  };

  let bestDx = 0;
  let bestDy = 0;
  let bestErr = evalShift(0, 0);
  for (let dy = -maxS; dy <= maxS; dy++) {
    for (let dx = -maxS; dx <= maxS; dx++) {
      if (dx === 0 && dy === 0) continue;
      const e = evalShift(dx, dy);
      if (e < bestErr * 0.96) {
        bestErr = e;
        bestDx = dx;
        bestDy = dy;
      }
    }
  }
  const dx = Math.max(-maxShift, Math.min(maxShift, bestDx * stride));
  const dy = Math.max(-maxShift, Math.min(maxShift, bestDy * stride));
  return { dx, dy };
}

/** Shifts a RawImage by `(dx, dy)` integer pixels (translating content from `(x - dx, y - dy)` -> `(x, y)`). */
export function shiftRawImage(img: RawImage, dx: number, dy: number): RawImage {
  if (dx === 0 && dy === 0) return img;
  const { data, height, width } = img;
  const out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < height; y++) {
    const sy = y - dy;
    if (sy < 0 || sy >= height) continue;
    for (let x = 0; x < width; x++) {
      const sx = x - dx;
      if (sx < 0 || sx >= width) continue;
      const si = (sy * width + sx) * 4;
      const di = (y * width + x) * 4;
      out[di] = data[si];
      out[di + 1] = data[si + 1];
      out[di + 2] = data[si + 2];
      out[di + 3] = data[si + 3];
    }
  }
  return { data: out, height, width };
}

/** Per-channel least-squares affine color calibration (`dst ≈ gain * src + bias`) over opaque inlier pixels. */
export function fitColorAffine(src: RawImage, dst: RawImage): ColorAffine {
  const gain: [number, number, number] = [1, 1, 1];
  const bias: [number, number, number] = [0, 0, 0];
  if (src.width !== dst.width || src.height !== dst.height) return { bias, gain };

  const stride = Math.max(1, Math.floor((src.width * src.height) / 30_000));
  for (let c = 0; c < 3; c++) {
    let n = 0;
    let sumX = 0;
    let sumY = 0;
    let sumXX = 0;
    let sumXY = 0;
    for (let p = 0; p < src.width * src.height; p += stride) {
      const i = p * 4;
      if (src.data[i + 3] <= 128) continue;
      const x = src.data[i + c];
      const y = dst.data[i + c];
      if (Math.abs(y - x) >= 60) continue;
      n++;
      sumX += x;
      sumY += y;
      sumXX += x * x;
      sumXY += x * y;
    }
    if (n < 80) continue;
    const denom = n * sumXX - sumX * sumX;
    if (Math.abs(denom) < 1e-3) continue;
    const g = (n * sumXY - sumX * sumY) / denom;
    const b = (sumY - g * sumX) / n;
    gain[c] = Math.max(0.82, Math.min(1.22, g));
    bias[c] = Math.max(-36, Math.min(36, b));
  }
  return { bias, gain };
}

function applyColorAffine(img: RawImage, affine: ColorAffine): void {
  const { bias, gain } = affine;
  if (
    Math.abs(gain[0] - 1) < 0.005 &&
    Math.abs(gain[1] - 1) < 0.005 &&
    Math.abs(gain[2] - 1) < 0.005 &&
    Math.abs(bias[0]) < 0.5 &&
    Math.abs(bias[1]) < 0.5 &&
    Math.abs(bias[2]) < 0.5
  ) {
    return;
  }
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    d[i] = Math.max(0, Math.min(255, Math.round(d[i] * gain[0] + bias[0])));
    d[i + 1] = Math.max(0, Math.min(255, Math.round(d[i + 1] * gain[1] + bias[1])));
    d[i + 2] = Math.max(0, Math.min(255, Math.round(d[i + 2] * gain[2] + bias[2])));
  }
}

function opaqueRatioOf(img: RawImage, alphaThreshold = 24): number {
  let opaque = 0;
  const total = img.width * img.height;
  if (total === 0) return 0;
  for (let i = 3; i < img.data.length; i += 4) {
    if (img.data[i] >= alphaThreshold) opaque++;
  }
  return opaque / total;
}

function measureCalibrationMatch(alignedCalib: RawImage, ref: RawImage): number {
  if (alignedCalib.width !== ref.width || alignedCalib.height !== ref.height) return 0;
  let total = 0;
  let matched = 0;
  const stride = Math.max(1, Math.floor((ref.width * ref.height) / 25_000));
  for (let p = 0; p < ref.width * ref.height; p += stride) {
    const i = p * 4;
    if (alignedCalib.data[i + 3] <= 128) continue;
    total++;
    const dr = Math.abs(alignedCalib.data[i] - ref.data[i]);
    const dg = Math.abs(alignedCalib.data[i + 1] - ref.data[i + 1]);
    const db = Math.abs(alignedCalib.data[i + 2] - ref.data[i + 2]);
    if (Math.max(dr, dg, db) < 42) matched++;
  }
  return total >= 30 ? matched / total : 0;
}

/**
 * Slices a generated sprite sheet into calibrated, shift-aligned per-layer RGBA images matching `refTile` dimensions.
 * Validates the trailing `ORIGINAL` calibration cell so corrupted/misaligned sheets trigger automatic single-layer fallback.
 */
export function sliceSpriteSheet(
  sheet: RawImage,
  geo: SpriteSheetGeometry,
  partIds: readonly string[],
  refTile: RawImage,
  opts: { outputHeight?: number; outputWidth?: number } = {},
): SliceSpriteSheetResult {
  const sx = sheet.width / geo.sheetW;
  const sy = sheet.height / geo.sheetH;
  const outW = opts.outputWidth ?? refTile.width;
  const outH = opts.outputHeight ?? refTile.height;
  const margin = Math.max(2, Math.round(Math.min(geo.cellW * sx, geo.cellImgH * sy) * 0.014));

  const rects: { x0: number; x1: number; y0: number; y1: number }[] = [];
  for (let i = 0; i < geo.populated; i++) {
    const r = Math.floor(i / geo.cols);
    const c = i % geo.cols;
    const x0 = Math.round(c * geo.cellW * sx);
    const x1 = Math.round((c + 1) * geo.cellW * sx);
    const y0 = Math.round(r * geo.cellH * sy);
    const y1 = Math.round((r * geo.cellH + geo.cellImgH) * sy);
    rects.push({ x0, x1, y0, y1 });
  }

  // Detect whether the model returned native alpha by checking the corners of populated cells.
  let cornerSamples = 0;
  let transparentCorners = 0;
  const cornerRs: number[] = [];
  const cornerGs: number[] = [];
  const cornerBs: number[] = [];
  for (const rc of rects) {
    const pad = margin + 4;
    const pts: [number, number][] = [
      [rc.x0 + pad, rc.y0 + pad],
      [rc.x1 - pad, rc.y0 + pad],
      [rc.x0 + pad, rc.y1 - pad],
      [rc.x1 - pad, rc.y1 - pad],
    ];
    for (const [cx, cy] of pts) {
      if (cx < 0 || cx >= sheet.width || cy < 0 || cy >= sheet.height) continue;
      const idx = (cy * sheet.width + cx) * 4;
      cornerSamples++;
      if (sheet.data[idx + 3] < 32) transparentCorners++;
      cornerRs.push(sheet.data[idx]);
      cornerGs.push(sheet.data[idx + 1]);
      cornerBs.push(sheet.data[idx + 2]);
    }
  }
  const alphaNative = cornerSamples > 0 && transparentCorners / cornerSamples >= 0.35;
  const median = (arr: number[]): number => {
    if (!arr.length) return 255;
    const sorted = [...arr].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };
  const fallbackBg: [number, number, number] = [median(cornerRs), median(cornerGs), median(cornerBs)];

  // 1) Extract & calibrate using the ORIGINAL cell (at index `partIds.length`).
  const calibRect = rects[partIds.length];
  let calibImg = extractCellImage(
    sheet,
    calibRect.x0,
    calibRect.y0,
    calibRect.x1,
    calibRect.y1,
    margin,
    refTile.width,
    refTile.height,
  );
  if (!alphaNative) applyBackdropKey(calibImg, fallbackBg);

  const shift = estimateCellShift(refTile, calibImg, 8);
  calibImg = shiftRawImage(calibImg, shift.dx, shift.dy);
  const colorAffine = fitColorAffine(calibImg, refTile);
  applyColorAffine(calibImg, colorAffine);

  const calibrationMatch = measureCalibrationMatch(calibImg, refTile);
  const calibOpaque = opaqueRatioOf(calibImg);
  const calibrationOk = calibrationMatch >= 0.45 && calibOpaque >= 0.005;

  // Scale shift when output dimensions differ from reference tile dimensions
  const outDx = Math.round((shift.dx * outW) / Math.max(1, refTile.width));
  const outDy = Math.round((shift.dy * outH) / Math.max(1, refTile.height));

  // 2) Extract each part cell at requested output resolution, applying calibrated shift + color correction.
  const cells: SlicedSpriteCell[] = [];
  for (let i = 0; i < partIds.length; i++) {
    const rc = rects[i];
    let img = extractCellImage(sheet, rc.x0, rc.y0, rc.x1, rc.y1, margin, outW, outH);
    if (!alphaNative) applyBackdropKey(img, fallbackBg);
    img = shiftRawImage(img, outDx, outDy);
    applyColorAffine(img, colorAffine);
    const ratio = opaqueRatioOf(img);
    cells.push({
      blank: ratio < 0.0004,
      id: partIds[i],
      image: img,
      opaqueRatio: ratio,
    });
  }

  return {
    alphaNative,
    calibrationMatch,
    calibrationOk,
    cells,
    colorAffine,
    shift,
  };
}
