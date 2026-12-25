import { createImage } from './image.ts';
import type { Box, RawImage } from './types.ts';
import { trimTransparent } from './zip.ts';

export interface TrimmedPiece {
  image: RawImage;
  x: number;
  y: number;
}

export interface AlignOptions {
  /** Maximum pixel shift to search in each axis (default 10). */
  maxShift?: number;
  /** Minimum layer alpha to include as an alignment anchor pixel (default 180). */
  alphaThreshold?: number;
  /** Truncated L1 per-channel cap so occluded/inpainted regions exert zero pull (default 48). */
  cap?: number;
  /** Maximum per-channel diff to count a sampled pixel as matching the source (default 36). */
  matchTolerance?: number;
  /** Minimum matched pixels required to accept a non-zero shift (default 24). */
  minSamples?: number;
  /** Minimum fraction of sampled pixels that must match source at the best offset (default 0.12). */
  minMatchRatio?: number;
  /** Upper bound on sampled pixels for fast coarse-to-fine search (default 2400). */
  maxSamples?: number;
}

export interface RestoreLayerInput {
  id: string;
  image: RawImage;
  x: number;
  y: number;
  z: number;
  /** Set false for local fallback parts that already came directly from source. */
  restore?: boolean;
}

export interface OcclusionZOptions {
  /** Layer IDs eligible to have their z-order promoted when they occlude higher-z parts in source. */
  promotable?: (id: string) => boolean;
  /** Minimum pixel alpha in both overlapping layers and source (default 200). */
  alphaThreshold?: number;
  /** Minimum RGB difference between the two layers to treat an overlap pixel as informative (default 18). */
  minLayerDiff?: number;
  /** Minimum error margin between the two layers against source to cast a vote (default 10). */
  minErrorMargin?: number;
  /** Minimum informative pixels required to promote a layer above another (default 30). */
  minPromoteVotes?: number;
  /** Minimum win rate required to promote (default 0.62). */
  promoteWinRate?: number;
  /** Minimum informative pixels required to record a higher-z layer as an upper bound (default 16). */
  minBoundVotes?: number;
  /** Maximum win rate at which the higher-z layer is confirmed to occlude the candidate (default 0.38). */
  boundWinRate?: number;
}

export interface NoiseOptions {
  /** Pixels with alpha below this are zeroed out as background noise. */
  alphaThreshold?: number;
  /** 'largest' keeps only the biggest connected region; 'small' drops tiny isolated specks. */
  mode?: 'largest' | 'small';
  /** Minimum pixel area to survive in 'small' mode. */
  minArea?: number;
  /** Also drop specks smaller than this fraction of the largest component's area. */
  minRatio?: number;
}

interface ComponentInfo {
  id: number;
  area: number;
  cx: number;
  cy: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

const DEFAULT_ALPHA = 24;

function findComponents(img: RawImage, alphaThreshold: number): { labels: Int32Array; comps: ComponentInfo[] } {
  const { width: w, height: h, data } = img;
  const total = w * h;
  const labels = new Int32Array(total);
  const comps: ComponentInfo[] = [];
  const stack = new Int32Array(total);

  for (let start = 0; start < total; start++) {
    if (labels[start] !== 0 || data[start * 4 + 3] < alphaThreshold) continue;
    const id = comps.length + 1;
    let sp = 0;
    stack[sp++] = start;
    labels[start] = id;

    let area = 0;
    let sumX = 0;
    let sumY = 0;
    let minX = w;
    let maxX = -1;
    let minY = h;
    let maxY = -1;

    while (sp > 0) {
      const p = stack[--sp];
      const x = p % w;
      const y = (p / w) | 0;
      area++;
      sumX += x;
      sumY += y;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      const y0 = y > 0 ? y - 1 : 0;
      const y1 = y < h - 1 ? y + 1 : h - 1;
      const x0 = x > 0 ? x - 1 : 0;
      const x1 = x < w - 1 ? x + 1 : w - 1;
      for (let yy = y0; yy <= y1; yy++) {
        const row = yy * w;
        for (let xx = x0; xx <= x1; xx++) {
          const q = row + xx;
          if (labels[q] === 0 && data[q * 4 + 3] >= alphaThreshold) {
            labels[q] = id;
            stack[sp++] = q;
          }
        }
      }
    }

    comps.push({ id, area, cx: sumX / area, cy: sumY / area, minX, maxX, minY, maxY });
  }

  return { labels, comps };
}

/**
 * Removes faint alpha noise and disconnected stray specks (in-place) using 8-connected components.
 * Prevents floating AI artifacts from inflating part bounding boxes, adaptive meshes, or limb pivots.
 */
export function dropStrayNoise(img: RawImage, opts: NoiseOptions = {}): RawImage {
  const alphaThreshold = opts.alphaThreshold ?? DEFAULT_ALPHA;
  const mode = opts.mode ?? 'small';
  const minArea = opts.minArea ?? 32;
  const minRatio = opts.minRatio ?? 0.002;
  const { data, width, height } = img;
  const total = width * height;

  for (let i = 0; i < total; i++) {
    const o = i * 4;
    if (data[o + 3] < alphaThreshold) {
      data[o] = 0;
      data[o + 1] = 0;
      data[o + 2] = 0;
      data[o + 3] = 0;
    }
  }

  const { labels, comps } = findComponents(img, alphaThreshold);
  if (comps.length <= 1) return img;

  let largest = comps[0];
  for (let i = 1; i < comps.length; i++) {
    if (comps[i].area > largest.area) largest = comps[i];
  }

  const cutoff = Math.max(minArea, Math.round(largest.area * minRatio));
  const keep = new Uint8Array(comps.length + 1);
  if (mode === 'largest') {
    keep[largest.id] = 1;
  } else {
    for (const c of comps) {
      if (c.area >= cutoff || c.id === largest.id) keep[c.id] = 1;
    }
  }

  for (let i = 0; i < total; i++) {
    const l = labels[i];
    if (l !== 0 && !keep[l]) {
      const o = i * 4;
      data[o] = 0;
      data[o + 1] = 0;
      data[o + 2] = 0;
      data[o + 3] = 0;
    }
  }

  return img;
}

/**
 * Splits a paired layer (eyes, brows, arms, ears, legs) into left and right pieces using 8-connected components
 * sorted by centroid X (inspired by See-through's `part_lr_split`), rather than a hard vertical line cut that
 * can slice through 3/4-view or tilted facial features. Falls back to `axisX` only when both sides are fused.
 */
export function splitLeftRightCC(
  img: RawImage,
  offsetX: number,
  offsetY: number,
  axisX: number,
  opts: { alphaThreshold?: number; minArea?: number } = {},
): [TrimmedPiece | null, TrimmedPiece | null] {
  const alphaThreshold = opts.alphaThreshold ?? 16;
  const minArea = opts.minArea ?? 4;
  const { width: w, height: h, data } = img;
  const localAxis = axisX - offsetX;
  const { labels, comps } = findComponents(img, alphaThreshold);

  const valid = comps.filter((c) => c.area >= minArea).sort((a, b) => b.area - a.area);
  if (valid.length === 0) return [null, null];

  const leftImg = createImage(w, h);
  const rightImg = createImage(w, h);

  let usedCC = false;
  if (valid.length >= 2) {
    const first = valid[0];
    const second = valid[1];
    const w1 = first.maxX - first.minX + 1;
    const w2 = second.maxX - second.minX + 1;
    const separation = Math.abs(first.cx - second.cx);
    // Treat the top two components as a genuine left/right pair if the second is substantial and horizontally separated.
    if (second.area >= first.area * 0.06 && separation >= Math.max(4, (w1 + w2) * 0.22)) {
      const [anchorL, anchorR] = first.cx <= second.cx ? [first, second] : [second, first];
      const sideOf = new Uint8Array(comps.length + 1); // 1 = left, 2 = right
      sideOf[anchorL.id] = 1;
      sideOf[anchorR.id] = 2;

      const boxDist = (c: ComponentInfo, a: ComponentInfo): number => {
        const dx = c.maxX < a.minX ? a.minX - c.maxX : c.minX > a.maxX ? c.minX - a.maxX : 0;
        const dy = c.maxY < a.minY ? a.minY - c.maxY : c.minY > a.maxY ? c.minY - a.maxY : 0;
        return Math.hypot(dx, dy) + Math.abs(c.cx - a.cx) * 0.15;
      };

      for (const c of valid) {
        if (sideOf[c.id]) continue;
        sideOf[c.id] = boxDist(c, anchorL) <= boxDist(c, anchorR) ? 1 : 2;
      }

      for (let i = 0; i < w * h; i++) {
        const s = sideOf[labels[i]];
        if (!s) continue;
        const o = i * 4;
        const dst = s === 1 ? leftImg.data : rightImg.data;
        dst[o] = data[o];
        dst[o + 1] = data[o + 1];
        dst[o + 2] = data[o + 2];
        dst[o + 3] = data[o + 3];
      }
      usedCC = true;
    }
  }

  if (!usedCC) {
    // Either one fused component spanning both sides, or a single-side layer: check whether pixels straddle localAxis.
    let leftCount = 0;
    let rightCount = 0;
    const cutX = Math.max(0, Math.min(w, Math.round(localAxis)));
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (data[(y * w + x) * 4 + 3] < alphaThreshold) continue;
        if (x < cutX) leftCount++;
        else rightCount++;
      }
    }
    const totalCount = leftCount + rightCount;
    const straddles = leftCount > totalCount * 0.08 && rightCount > totalCount * 0.08;
    if (straddles) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const o = (y * w + x) * 4;
          if (data[o + 3] < alphaThreshold) continue;
          const dst = x < cutX ? leftImg.data : rightImg.data;
          dst[o] = data[o];
          dst[o + 1] = data[o + 1];
          dst[o + 2] = data[o + 2];
          dst[o + 3] = data[o + 3];
        }
      }
    } else {
      const dst = valid[0].cx <= localAxis ? leftImg.data : rightImg.data;
      dst.set(data);
    }
  }

  const trim = (raw: RawImage): TrimmedPiece | null => {
    const t = trimTransparent(raw);
    return t ? { image: t.image, x: offsetX + t.dx, y: offsetY + t.dy } : null;
  };
  return [trim(leftImg), trim(rightImg)];
}

/**
 * Alpha-bleed RGB padding into transparent border pixels (inspired by See-through's `pad_rgb_torch`).
 * Copies neighbor RGB into alpha=0 pixels for `passes` rings without altering alpha, preventing dark/white
 * fringe halos when WebGL2 samples textures with LINEAR_MIPMAP_LINEAR filtering.
 */
export function padAlphaEdges(img: RawImage, passes = 4, alphaThreshold = DEFAULT_ALPHA): RawImage {
  const { width: w, height: h, data } = img;
  const total = w * h;
  const known = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    if (data[i * 4 + 3] >= alphaThreshold) known[i] = 1;
  }

  for (let pass = 0; pass < passes; pass++) {
    const nextKnown = new Uint8Array(known);
    let changed = false;
    for (let y = 0; y < h; y++) {
      const y0 = y > 0 ? y - 1 : 0;
      const y1 = y < h - 1 ? y + 1 : h - 1;
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (known[idx]) continue;
        const x0 = x > 0 ? x - 1 : 0;
        const x1 = x < w - 1 ? x + 1 : w - 1;
        let r = 0;
        let g = 0;
        let b = 0;
        let count = 0;
        for (let yy = y0; yy <= y1; yy++) {
          const row = yy * w;
          for (let xx = x0; xx <= x1; xx++) {
            const q = row + xx;
            if (!known[q]) continue;
            const qo = q * 4;
            r += data[qo];
            g += data[qo + 1];
            b += data[qo + 2];
            count++;
          }
        }
        if (count > 0) {
          const o = idx * 4;
          data[o] = Math.round(r / count);
          data[o + 1] = Math.round(g / count);
          data[o + 2] = Math.round(b / count);
          nextKnown[idx] = 1;
          changed = true;
        }
      }
    }
    if (!changed) break;
    known.set(nextKnown);
  }

  return img;
}

/**
 * Transfers crisp RGB pixels from the original source illustration into a small facial layer (e.g. nose, mouth)
 * while keeping the generated layer's alpha matte (inspired by See-through's `further_extr` nose/mouth transfer).
 * Eliminates AI color/exposure shift on fine linework.
 */
export function transferSourceRgb(
  layer: RawImage,
  lx: number,
  ly: number,
  source: RawImage,
  opts: { alphaThreshold?: number; blend?: number } = {},
): RawImage {
  const alphaThreshold = opts.alphaThreshold ?? 12;
  const blend = opts.blend ?? 1;
  const { width: lw, height: lh, data: ld } = layer;
  const { width: sw, height: sh, data: sd } = source;
  const ox = Math.round(lx);
  const oy = Math.round(ly);

  for (let y = 0; y < lh; y++) {
    const sy = oy + y;
    if (sy < 0 || sy >= sh) continue;
    for (let x = 0; x < lw; x++) {
      const sx = ox + x;
      if (sx < 0 || sx >= sw) continue;
      const lo = (y * lw + x) * 4;
      if (ld[lo + 3] < alphaThreshold) continue;
      const so = (sy * sw + sx) * 4;
      if (sd[so + 3] < 200) continue;
      if (blend >= 1) {
        ld[lo] = sd[so];
        ld[lo + 1] = sd[so + 1];
        ld[lo + 2] = sd[so + 2];
      } else {
        ld[lo] = Math.round(ld[lo] * (1 - blend) + sd[so] * blend);
        ld[lo + 1] = Math.round(ld[lo + 1] * (1 - blend) + sd[so + 1] * blend);
        ld[lo + 2] = Math.round(ld[lo + 2] * (1 - blend) + sd[so + 2] * blend);
      }
    }
  }
  return layer;
}

/**
 * Erodes the top crown contour of `back_hair` inward relative to `face` so head-turn parallax does not reveal
 * a second head outline behind `front_hair`. Tapers smoothly back to full width around jaw level.
 */
export function shrinkBackHairCrown(
  backHair: RawImage,
  bx: number,
  by: number,
  face: Box,
  opts: { maxShrinkPx?: number; alphaThreshold?: number } = {},
): RawImage {
  const { width: w, height: h, data } = backHair;
  const maxShrink = opts.maxShrinkPx ?? Math.max(4, Math.min(28, Math.round(face.w * 0.045)));
  const alphaThreshold = opts.alphaThreshold ?? DEFAULT_ALPHA;
  if (maxShrink <= 0) return backHair;

  const yFull = face.y + face.h * 0.25;
  const yZero = face.y + face.h * 0.95;
  if (by >= yZero) return backHair;

  const limitRow = Math.min(h, Math.ceil(yZero - by));
  if (limitRow <= 0) return backHair;

  // Fast 2-pass L1 distance transform from transparent pixels / top border
  const INF = maxShrink + 16;
  const dist = new Int16Array(w * limitRow);
  for (let y = 0; y < limitRow; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      if (data[i * 4 + 3] < alphaThreshold || x === 0 || x === w - 1 || y === 0) {
        dist[i] = 0;
      } else {
        let d = INF;
        if (dist[i - 1] + 1 < d) d = dist[i - 1] + 1;
        if (dist[i - w] + 1 < d) d = dist[i - w] + 1;
        dist[i] = d;
      }
    }
  }
  for (let y = limitRow - 1; y >= 0; y--) {
    const row = y * w;
    for (let x = w - 1; x >= 0; x--) {
      const i = row + x;
      let d = dist[i];
      if (d === 0) continue;
      if (x < w - 1 && dist[i + 1] + 1 < d) d = dist[i + 1] + 1;
      if (y < limitRow - 1 && dist[i + w] + 1 < d) d = dist[i + w] + 1;
      dist[i] = d;
    }
  }

  const feather = 2;
  for (let y = 0; y < limitRow; y++) {
    const cy = by + y;
    const t = cy <= yFull ? 1 : cy >= yZero ? 0 : 1 - (cy - yFull) / (yZero - yFull);
    const shrink = maxShrink * t;
    if (shrink <= 0.25) continue;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      const a = data[i * 4 + 3];
      if (a === 0) continue;
      const d = dist[i];
      if (d <= shrink) {
        data[i * 4 + 3] = 0;
      } else if (d < shrink + feather) {
        data[i * 4 + 3] = Math.round((a * (d - shrink)) / feather);
      }
    }
  }

  return backHair;
}

const SINGLE_MASS_PARTS = new Set(['face', 'body', 'arm_l', 'arm_r', 'leg_l', 'leg_r']);
const TINY_PARTS = new Set(['eye_highlight', 'eye_l_highlight', 'eye_r_highlight', 'nose_shadow', 'blush', 'mouth', 'mouth_lip', 'mouth_cavity', 'hair_ornament', 'waist_ornament']);
const SOURCE_RGB_PARTS = new Set(['nose_shadow']);
const SKIP_ALIGN_PARTS = new Set(['eye_sclera', 'eye_l_sclera', 'eye_r_sclera', 'eye_highlight', 'eye_l_highlight', 'eye_r_highlight', 'blush']);
const SKIP_DRIFT_WARN_PARTS = new Set(['back_hair', 'body', 'face', 'blush', 'eye_sclera', 'eye_l_sclera', 'eye_r_sclera', 'hair_tip_l', 'hair_tip_r', 'tail']);
const WIDE_ALIGN_PARTS = new Set([
  'skirt',
  'headwear',
  'leg_l',
  'leg_r',
  'arm_l',
  'arm_r',
  'chest_bow',
  'hair_ornament',
  'waist_ornament',
  'ahoge',
  'cat_ear_l',
  'cat_ear_r',
]);
const isWideAlignEligible = (id: string): boolean => WIDE_ALIGN_PARTS.has(id) || id.startsWith('acc_');

export interface SourceForegroundMask {
  data: Uint8Array;
  width: number;
  height: number;
}

export interface SourceAlignmentScore {
  /** Number of opaque layer pixels sampled. */
  samples: number;
  /** Fraction of sampled pixels that fall inside the source character foreground. */
  fgOverlap: number;
  /** Fraction of sampled pixels inside the source foreground whose RGB matches source within tolerance. */
  rgbMatch: number;
}

export interface DriftCheckOptions {
  /** Optional foreground mask in reference-image coordinates (non-zero = character foreground). */
  foreground?: SourceForegroundMask | null;
  /** Minimum layer alpha to sample (default 180). */
  alphaThreshold?: number;
  /** Mean per-channel RGB difference threshold to count as matching source (default 40). */
  matchTolerance?: number;
  /** Minimum sampled opaque pixels required to report a drift verdict (default 24). */
  minSamples?: number;
  /** Upper bound on sampled pixels for fast evaluation (default 2400). */
  maxSamples?: number;
  /** Minimum foreground overlap required before flagging a layer as floating off-silhouette (default 0.45). */
  minFgOverlap?: number;
  /** Minimum foreground RGB match ratio required before flagging a layer as drifted/hallucinated (default 0.18). */
  minRgbMatch?: number;
}

/**
 * Evaluates how well a placed static layer aligns with the original source illustration, measuring both
 * silhouette foreground overlap and RGB agreement inside the foreground.
 */
export function evaluateSourceAlignment(
  layer: RawImage,
  lx: number,
  ly: number,
  source: RawImage,
  opts: DriftCheckOptions = {},
): SourceAlignmentScore {
  const alphaThreshold = opts.alphaThreshold ?? 180;
  const matchTol = opts.matchTolerance ?? 40;
  const maxSamples = opts.maxSamples ?? 2400;
  const fg = opts.foreground;

  const { width: lw, height: lh, data: ld } = layer;
  const { width: sw, height: sh, data: sd } = source;
  const ox = Math.round(lx);
  const oy = Math.round(ly);

  let opaqueCount = 0;
  for (let i = 3; i < ld.length; i += 4) {
    if (ld[i] >= alphaThreshold) opaqueCount++;
  }
  if (opaqueCount === 0) return { fgOverlap: 1, rgbMatch: 1, samples: 0 };

  const step = Math.max(1, Math.floor(Math.sqrt(opaqueCount / maxSamples)));
  const fgScaleX = fg ? fg.width / Math.max(1, sw) : 1;
  const fgScaleY = fg ? fg.height / Math.max(1, sh) : 1;

  let samples = 0;
  let onFg = 0;
  let matched = 0;
  for (let y = 0; y < lh; y += step) {
    const row = y * lw;
    const sy = oy + y;
    for (let x = 0; x < lw; x += step) {
      const lo = (row + x) * 4;
      if (ld[lo + 3] < alphaThreshold) continue;
      samples++;
      const sx = ox + x;
      if (sx < 0 || sx >= sw || sy < 0 || sy >= sh) continue;
      const so = (sy * sw + sx) * 4;
      const inFg = fg
        ? fg.data[Math.min(fg.height - 1, Math.max(0, Math.floor(sy * fgScaleY))) * fg.width + Math.min(fg.width - 1, Math.max(0, Math.floor(sx * fgScaleX)))] > 0
        : sd[so + 3] >= 128;
      if (!inFg) continue;
      onFg++;
      const diff = (Math.abs(ld[lo] - sd[so]) + Math.abs(ld[lo + 1] - sd[so + 1]) + Math.abs(ld[lo + 2] - sd[so + 2])) / 3;
      if (diff < matchTol) matched++;
    }
  }
  if (samples === 0) return { fgOverlap: 1, rgbMatch: 1, samples: 0 };
  return { fgOverlap: onFg / samples, rgbMatch: matched / samples, samples };
}

/**
 * Returns true when a static foreground/accessory/limb layer has drifted far away from the source character
 * (floating outside the silhouette or matching almost none of the source pixels). Skips dynamic expression
 * variants and heavily occluded base layers.
 */
export function isLayerMisplaced(
  id: string,
  layer: RawImage,
  lx: number,
  ly: number,
  source: RawImage,
  opts: DriftCheckOptions = {},
): boolean {
  if (isDynamicVariantId(id) || SKIP_DRIFT_WARN_PARTS.has(id)) return false;
  const minSamples = opts.minSamples ?? 24;
  const minFgOverlap = opts.minFgOverlap ?? 0.45;
  const minRgbMatch = opts.minRgbMatch ?? 0.18;
  const score = evaluateSourceAlignment(layer, lx, ly, source, opts);
  if (score.samples < minSamples) return false;
  return score.fgOverlap < minFgOverlap || score.rgbMatch < minRgbMatch;
}

/** Dynamic expression variants that differ from the rest-pose source illustration. */
export function isDynamicVariantId(id: string): boolean {
  return /^(?:eyes?_(?:[lr]_)?(?:closed|smile|starry)|mouth_(?:open|a|i|o|smile|cavity))$/.test(id);
}

/**
 * Coarse-to-fine translation alignment of an AI-generated layer back onto the source illustration.
 * Uses truncated L1 RGB loss so occluded/inpainted areas saturate flat and do not pull the fit away
 * from visible linework and silhouettes.
 */
export function alignLayerToSource(
  layer: RawImage,
  lx: number,
  ly: number,
  source: RawImage,
  opts: AlignOptions = {},
): { dx: number; dy: number; improved: boolean } {
  const maxShift = Math.max(0, Math.round(opts.maxShift ?? 10));
  if (maxShift === 0) return { dx: 0, dy: 0, improved: false };
  const alphaThreshold = opts.alphaThreshold ?? 180;
  const cap = opts.cap ?? 48;
  const matchTol = opts.matchTolerance ?? 36;
  const minSamples = opts.minSamples ?? 24;
  const minMatchRatio = opts.minMatchRatio ?? 0.12;
  const maxSamples = opts.maxSamples ?? 2400;

  const { width: lw, height: lh, data: ld } = layer;
  const { width: sw, height: sh, data: sd } = source;
  const ox = Math.round(lx);
  const oy = Math.round(ly);

  let opaqueCount = 0;
  for (let i = 3; i < ld.length; i += 4) {
    if (ld[i] >= alphaThreshold) opaqueCount++;
  }
  if (opaqueCount < minSamples) return { dx: 0, dy: 0, improved: false };

  const step = Math.max(1, Math.floor(Math.sqrt(opaqueCount / maxSamples)));
  const maxCap = Math.ceil(lw / step) * Math.ceil(lh / step);
  const sX = new Int32Array(maxCap);
  const sY = new Int32Array(maxCap);
  const sR = new Uint8Array(maxCap);
  const sG = new Uint8Array(maxCap);
  const sB = new Uint8Array(maxCap);

  let count = 0;
  for (let y = 0; y < lh; y += step) {
    const row = y * lw;
    for (let x = 0; x < lw; x += step) {
      const o = (row + x) * 4;
      if (ld[o + 3] < alphaThreshold) continue;
      sX[count] = ox + x;
      sY[count] = oy + y;
      sR[count] = ld[o];
      sG[count] = ld[o + 1];
      sB[count] = ld[o + 2];
      count++;
    }
  }
  if (count < minSamples) return { dx: 0, dy: 0, improved: false };

  const evalShift = (dx: number, dy: number): { avgCost: number; matches: number; regCost: number } => {
    let sum = 0;
    let matches = 0;
    for (let i = 0; i < count; i++) {
      const px = sX[i] + dx;
      const py = sY[i] + dy;
      if (px < 0 || px >= sw || py < 0 || py >= sh) {
        sum += cap;
        continue;
      }
      const so = (py * sw + px) * 4;
      if (sd[so + 3] < 128) {
        sum += cap;
        continue;
      }
      const diff = (Math.abs(sR[i] - sd[so]) + Math.abs(sG[i] - sd[so + 1]) + Math.abs(sB[i] - sd[so + 2])) / 3;
      if (diff < matchTol) matches++;
      sum += diff < cap ? diff : cap;
    }
    const avgCost = sum / count;
    // Tiny L1 shift prior keeps flat regions anchored at (0, 0) rather than wandering on noise.
    const regCost = avgCost + 0.06 * (Math.abs(dx) + Math.abs(dy));
    return { avgCost, matches, regCost };
  };

  const zero = evalShift(0, 0);
  let bestDx = 0;
  let bestDy = 0;
  let best = zero;

  // Coarse 2px grid search
  const coarseStep = maxShift >= 4 ? 2 : 1;
  for (let dy = -maxShift; dy <= maxShift; dy += coarseStep) {
    for (let dx = -maxShift; dx <= maxShift; dx += coarseStep) {
      if (dx === 0 && dy === 0) continue;
      const cur = evalShift(dx, dy);
      if (cur.regCost < best.regCost) {
        best = cur;
        bestDx = dx;
        bestDy = dy;
      }
    }
  }

  // Fine 1px refinement around the coarse optimum
  if (coarseStep > 1) {
    const cx = bestDx;
    const cy = bestDy;
    const y0 = Math.max(-maxShift, cy - coarseStep);
    const y1 = Math.min(maxShift, cy + coarseStep);
    const x0 = Math.max(-maxShift, cx - coarseStep);
    const x1 = Math.min(maxShift, cx + coarseStep);
    for (let dy = y0; dy <= y1; dy++) {
      for (let dx = x0; dx <= x1; dx++) {
        if (dx === bestDx && dy === bestDy) continue;
        const cur = evalShift(dx, dy);
        if (cur.regCost < best.regCost) {
          best = cur;
          bestDx = dx;
          bestDy = dy;
        }
      }
    }
  }

  const enoughMatches = best.matches >= minSamples && best.matches / count >= minMatchRatio;
  const meaningfulGain = zero.avgCost - best.avgCost > Math.max(0.8, zero.avgCost * 0.03);
  if ((bestDx !== 0 || bestDy !== 0) && enoughMatches && meaningfulGain) {
    return { dx: bestDx, dy: bestDy, improved: true };
  }
  return { dx: 0, dy: 0, improved: false };
}

export interface WideAlignOptions {
  /** Optional foreground mask in reference-image coordinates (non-zero = character foreground). */
  foreground?: SourceForegroundMask | null;
  /** Maximum horizontal translation to search (defaults to ~22% of source width, capped at 360px). */
  maxShiftX?: number;
  /** Maximum vertical translation to search (defaults to ~15% of source height, capped at 260px). */
  maxShiftY?: number;
  /** Minimum layer alpha to sample (default 180). */
  alphaThreshold?: number;
  /** Truncated L1 cap (default 48). */
  cap?: number;
  /** Tight per-channel match tolerance used to guard against false-snapping mismatched hallucinations (default 26). */
  matchTolerance?: number;
  /** Minimum sampled opaque pixels required (default 24). */
  minSamples?: number;
}

/**
 * Multi-scale coarse-to-fine translation recovery for full-canvas garment/accessory layers (e.g. `skirt`, `headwear`,
 * `leg_l`, `chest_bow`) that drifted far beyond `alignLayerToSource`'s ±12px local window.
 * Only triggers when the initial placement has poor foreground overlap or tight RGB match, and only accepts a recovered
 * shift when BOTH foreground overlap and tight RGB agreement with `source` improve decisively — preventing false snaps
 * on hallucinated or heavily warped layers.
 */
export function recoverDriftedLayerOffset(
  layer: RawImage,
  lx: number,
  ly: number,
  source: RawImage,
  opts: WideAlignOptions = {},
): { dx: number; dy: number; improved: boolean } {
  const alphaThreshold = opts.alphaThreshold ?? 180;
  const cap = opts.cap ?? 48;
  const matchTol = opts.matchTolerance ?? 26;
  const minSamples = opts.minSamples ?? 24;
  const fg = opts.foreground;

  const { width: lw, height: lh, data: ld } = layer;
  const { width: sw, height: sh, data: sd } = source;
  const ox = Math.round(lx);
  const oy = Math.round(ly);

  const maxShiftX = Math.max(16, Math.round(opts.maxShiftX ?? Math.min(360, sw * 0.22)));
  const maxShiftY = Math.max(16, Math.round(opts.maxShiftY ?? Math.min(260, sh * 0.15)));

  let opaqueCount = 0;
  for (let i = 3; i < ld.length; i += 4) {
    if (ld[i] >= alphaThreshold) opaqueCount++;
  }
  if (opaqueCount < minSamples) return { dx: 0, dy: 0, improved: false };

  const samplePoints = (maxPts: number) => {
    const step = Math.max(1, Math.floor(Math.sqrt(opaqueCount / maxPts)));
    const maxCap = Math.ceil(lw / step) * Math.ceil(lh / step);
    const sX = new Int32Array(maxCap);
    const sY = new Int32Array(maxCap);
    const sR = new Uint8Array(maxCap);
    const sG = new Uint8Array(maxCap);
    const sB = new Uint8Array(maxCap);
    let count = 0;
    for (let y = 0; y < lh; y += step) {
      const row = y * lw;
      for (let x = 0; x < lw; x += step) {
        const o = (row + x) * 4;
        if (ld[o + 3] < alphaThreshold) continue;
        sX[count] = ox + x;
        sY[count] = oy + y;
        sR[count] = ld[o];
        sG[count] = ld[o + 1];
        sB[count] = ld[o + 2];
        count++;
      }
    }
    return { count, sB, sG, sR, sX, sY };
  };

  const fgScaleX = fg ? fg.width / Math.max(1, sw) : 1;
  const fgScaleY = fg ? fg.height / Math.max(1, sh) : 1;

  const evalSet = (pts: ReturnType<typeof samplePoints>, dx: number, dy: number) => {
    const { count, sX, sY, sR, sG, sB } = pts;
    let sum = 0;
    let onFg = 0;
    let matches = 0;
    for (let i = 0; i < count; i++) {
      const px = sX[i] + dx;
      const py = sY[i] + dy;
      if (px < 0 || px >= sw || py < 0 || py >= sh) {
        sum += cap;
        continue;
      }
      const so = (py * sw + px) * 4;
      const inFg = fg
        ? fg.data[Math.min(fg.height - 1, Math.max(0, Math.floor(py * fgScaleY))) * fg.width + Math.min(fg.width - 1, Math.max(0, Math.floor(px * fgScaleX)))] > 0
        : sd[so + 3] >= 128;
      if (!inFg) {
        sum += cap;
        continue;
      }
      onFg++;
      const diff = (Math.abs(sR[i] - sd[so]) + Math.abs(sG[i] - sd[so + 1]) + Math.abs(sB[i] - sd[so + 2])) / 3;
      if (diff < matchTol) matches++;
      sum += diff < cap ? diff : cap;
    }
    const avgCost = sum / count;
    const fgOverlap = onFg / count;
    const rgbMatch = matches / count;
    // Gentle distance prior prevents wandering across flat areas while allowing real recovery jumps.
    const regCost = avgCost + 0.015 * (Math.abs(dx) + Math.abs(dy));
    return { avgCost, fgOverlap, matches, regCost, rgbMatch };
  };

  const finePts = samplePoints(1600);
  if (finePts.count < minSamples) return { dx: 0, dy: 0, improved: false };
  const zero = evalSet(finePts, 0, 0);
  // Already well-aligned in place — skip wide search completely.
  if (zero.fgOverlap >= 0.85 && zero.rgbMatch >= 0.45) return { dx: 0, dy: 0, improved: false };

  // Level 1: coarse grid scan keeping top distinct candidate basins
  const coarsePts = samplePoints(240);
  const coarseStep = Math.max(4, Math.round(Math.max(maxShiftX, maxShiftY) / 14));
  const top: { cost: number; dx: number; dy: number }[] = [];
  for (let dy = -maxShiftY; dy <= maxShiftY; dy += coarseStep) {
    for (let dx = -maxShiftX; dx <= maxShiftX; dx += coarseStep) {
      const r = evalSet(coarsePts, dx, dy);
      if (r.fgOverlap < 0.55 || r.rgbMatch < 0.25) continue;
      if (top.length < 4 || r.regCost < top[top.length - 1].cost) {
        // Replace an existing nearby basin if closer than 1.5x coarseStep
        const nearIdx = top.findIndex((p) => Math.abs(p.dx - dx) <= coarseStep * 1.5 && Math.abs(p.dy - dy) <= coarseStep * 1.5);
        if (nearIdx >= 0) {
          if (r.regCost < top[nearIdx].cost) top[nearIdx] = { cost: r.regCost, dx, dy };
        } else {
          top.push({ cost: r.regCost, dx, dy });
        }
        top.sort((a, b) => a.cost - b.cost);
        if (top.length > 4) top.length = 4;
      }
    }
  }
  if (top.length === 0) return { dx: 0, dy: 0, improved: false };

  // Level 2: 2px refinement around each top coarse basin
  const medPts = samplePoints(700);
  let medBestDx = 0;
  let medBestDy = 0;
  let medBestCost = Infinity;
  for (const seed of top) {
    const y0 = Math.max(-maxShiftY, seed.dy - coarseStep);
    const y1 = Math.min(maxShiftY, seed.dy + coarseStep);
    const x0 = Math.max(-maxShiftX, seed.dx - coarseStep);
    const x1 = Math.min(maxShiftX, seed.dx + coarseStep);
    for (let dy = y0; dy <= y1; dy += 2) {
      for (let dx = x0; dx <= x1; dx += 2) {
        const r = evalSet(medPts, dx, dy);
        if (r.regCost < medBestCost) {
          medBestCost = r.regCost;
          medBestDx = dx;
          medBestDy = dy;
        }
      }
    }
  }

  // Level 3: 1px refinement on fine samples around the best medium candidate
  let bestDx = 0;
  let bestDy = 0;
  let best = zero;
  const fy0 = Math.max(-maxShiftY, medBestDy - 3);
  const fy1 = Math.min(maxShiftY, medBestDy + 3);
  const fx0 = Math.max(-maxShiftX, medBestDx - 3);
  const fx1 = Math.min(maxShiftX, medBestDx + 3);
  for (let dy = fy0; dy <= fy1; dy++) {
    for (let dx = fx0; dx <= fx1; dx++) {
      const r = evalSet(finePts, dx, dy);
      if (r.regCost < best.regCost) {
        best = r;
        bestDx = dx;
        bestDy = dy;
      }
    }
  }

  const fgImproved = best.fgOverlap >= 0.75 && (best.fgOverlap >= zero.fgOverlap + 0.08 || zero.fgOverlap >= 0.85);
  const rgbImproved = best.matches >= minSamples && best.rgbMatch >= 0.45 && best.rgbMatch >= zero.rgbMatch + 0.22;
  const costImproved = best.avgCost <= 22 && zero.avgCost - best.avgCost >= Math.max(6, zero.avgCost * 0.3);
  if ((bestDx !== 0 || bestDy !== 0) && fgImproved && rgbImproved && costImproved) {
    return { dx: bestDx, dy: bestDy, improved: true };
  }
  return { dx: 0, dy: 0, improved: false };
}

const DEFAULT_PROMOTABLE = (id: string): boolean => id === 'arm_l' || id === 'arm_r' || id.startsWith('acc_');

function compareLayerOverlap(
  a: RestoreLayerInput,
  b: RestoreLayerInput,
  source: RawImage,
  alphaThreshold: number,
  minLayerDiff: number,
  minErrorMargin: number,
): { informative: number; aWins: number } {
  const ax0 = Math.round(a.x);
  const ay0 = Math.round(a.y);
  const bx0 = Math.round(b.x);
  const by0 = Math.round(b.y);
  const x0 = Math.max(0, ax0, bx0);
  const y0 = Math.max(0, ay0, by0);
  const x1 = Math.min(source.width, ax0 + a.image.width, bx0 + b.image.width);
  const y1 = Math.min(source.height, ay0 + a.image.height, by0 + b.image.height);
  if (x1 <= x0 || y1 <= y0) return { informative: 0, aWins: 0 };

  let informative = 0;
  let aWins = 0;
  const ad = a.image.data;
  const bd = b.image.data;
  const sd = source.data;
  const aw = a.image.width;
  const bw = b.image.width;
  const sw = source.width;

  for (let y = y0; y < y1; y++) {
    const aRow = (y - ay0) * aw;
    const bRow = (y - by0) * bw;
    const sRow = y * sw;
    for (let x = x0; x < x1; x++) {
      const ao = (aRow + (x - ax0)) * 4;
      if (ad[ao + 3] < alphaThreshold) continue;
      const bo = (bRow + (x - bx0)) * 4;
      if (bd[bo + 3] < alphaThreshold) continue;
      const so = (sRow + x) * 4;
      if (sd[so + 3] < alphaThreshold) continue;

      const abDiff = (Math.abs(ad[ao] - bd[bo]) + Math.abs(ad[ao + 1] - bd[bo + 1]) + Math.abs(ad[ao + 2] - bd[bo + 2])) / 3;
      if (abDiff < minLayerDiff) continue;
      const errA = (Math.abs(ad[ao] - sd[so]) + Math.abs(ad[ao + 1] - sd[so + 1]) + Math.abs(ad[ao + 2] - sd[so + 2])) / 3;
      const errB = (Math.abs(bd[bo] - sd[so]) + Math.abs(bd[bo + 1] - sd[so + 1]) + Math.abs(bd[bo + 2] - sd[so + 2])) / 3;
      if (Math.abs(errA - errB) < minErrorMargin) continue;
      informative++;
      if (errA < errB) aWins++;
    }
  }
  return { informative, aWins };
}

/**
 * Infers pose-dependent z-order promotions from the original illustration (e.g., arms/hands raised in front of
 * the chin, cheek or mouth, or held accessories in front of hair/face). For each eligible layer, compares pixels
 * where it overlaps higher-z rest-pose layers against `source`, promoting its `z` above occluded layers while
 * keeping it strictly below any layer that still occludes it (such as front hair draping over a shoulder).
 * Mutates `layer.z` in place and returns the map of promoted layer IDs to their new `z`.
 */
export function inferOcclusionZOrder(
  layers: RestoreLayerInput[],
  source: RawImage,
  opts: OcclusionZOptions = {},
): Record<string, number> {
  const isPromotable = opts.promotable ?? DEFAULT_PROMOTABLE;
  const alphaThreshold = opts.alphaThreshold ?? 200;
  const minLayerDiff = opts.minLayerDiff ?? 18;
  const minErrorMargin = opts.minErrorMargin ?? 10;
  const minPromoteVotes = opts.minPromoteVotes ?? 30;
  const promoteWinRate = opts.promoteWinRate ?? 0.62;
  const minBoundVotes = opts.minBoundVotes ?? 16;
  const boundWinRate = opts.boundWinRate ?? 0.38;

  const promoted: Record<string, number> = {};
  const restLayers = layers.filter((l) => !isDynamicVariantId(l.id));

  for (const cand of restLayers) {
    if (cand.restore === false || !isPromotable(cand.id)) continue;
    let maxOccludedZ = cand.z;
    let occludesFaceFeature = false;
    let minOccludingZ = Infinity;

    for (const other of restLayers) {
      if (other === cand || other.z <= cand.z) continue;
      const { informative, aWins } = compareLayerOverlap(cand, other, source, alphaThreshold, minLayerDiff, minErrorMargin);
      if (informative === 0) continue;
      const winRate = aWins / informative;
      if (informative >= minPromoteVotes && winRate >= promoteWinRate) {
        if (other.z > maxOccludedZ) maxOccludedZ = other.z;
        if (other.id.startsWith('mouth') || other.id.startsWith('eye_')) occludesFaceFeature = true;
      } else if (informative >= minBoundVotes && winRate <= boundWinRate) {
        if (other.z < minOccludingZ) minOccludingZ = other.z;
      }
    }

    if (maxOccludedZ > cand.z) {
      // If a raised hand occludes the mouth or eyes, clear dynamic expression variants (z=10) when upper bound allows.
      const floorZ = occludesFaceFeature && minOccludingZ > 10.15 ? Math.max(maxOccludedZ, 10.1) : maxOccludedZ;
      const targetZ =
        minOccludingZ > floorZ
          ? Number((floorZ + Math.min(0.4, (minOccludingZ - floorZ) * 0.5)).toFixed(2))
          : Number((floorZ + 0.3).toFixed(2));
      if (targetZ > cand.z) {
        cand.z = targetZ;
        promoted[cand.id] = targetZ;
      }
    }
  }

  return promoted;
}

/**
 * Removes hallucinated opaque fill that `front_hair` accidentally painted across the face opening
 * (common on black-haired characters with thick bangs and dark headwear). Real bangs and hair locks
 * match the source illustration's RGB and stay completely untouched; only large source-contradicting
 * interior blobs inside `face` (plus tiny enclosed features like dark pupils surrounded by carved face skin)
 * are carved open so the face and eyes underneath remain visible.
 */
export function carveFrontHairFaceHole(
  frontHair: RawImage,
  lx: number,
  ly: number,
  source: RawImage,
  face: Box,
  opts: { diffThreshold?: number; minAreaRatio?: number; alphaThreshold?: number } = {},
): RawImage {
  const diffThreshold = opts.diffThreshold ?? 52;
  const minAreaRatio = opts.minAreaRatio ?? 0.06;
  const alphaThreshold = opts.alphaThreshold ?? 128;

  const ox = Math.round(lx);
  const oy = Math.round(ly);
  const { width: lw, height: lh, data: ld } = frontHair;
  const { width: sw, height: sh, data: sd } = source;

  const padX = Math.round(face.w * 0.08);
  const padBottom = Math.round(face.h * 0.16);
  const fx0 = Math.max(0, Math.floor(face.x) - padX - ox);
  const fy0 = Math.max(0, Math.floor(face.y) - oy);
  const fx1 = Math.min(lw, Math.ceil(face.x + face.w) + padX - ox);
  const fy1 = Math.min(lh, Math.ceil(face.y + face.h) + padBottom - oy);
  const rw = fx1 - fx0;
  const rh = fy1 - fy0;
  if (rw < 8 || rh < 8) return frontHair;

  const contradict = new Uint8Array(rw * rh);
  let contradictCount = 0;
  for (let y = 0; y < rh; y++) {
    const lyIdx = fy0 + y;
    const sy = oy + lyIdx;
    if (sy < 0 || sy >= sh) continue;
    for (let x = 0; x < rw; x++) {
      const lxIdx = fx0 + x;
      const sx = ox + lxIdx;
      if (sx < 0 || sx >= sw) continue;
      const lo = (lyIdx * lw + lxIdx) * 4;
      if (ld[lo + 3] < alphaThreshold) continue;
      const so = (sy * sw + sx) * 4;
      if (sd[so + 3] < 200) continue;
      const diff = (Math.abs(ld[lo] - sd[so]) + Math.abs(ld[lo + 1] - sd[so + 1]) + Math.abs(ld[lo + 2] - sd[so + 2])) / 3;
      if (diff >= diffThreshold) {
        contradict[y * rw + x] = 1;
        contradictCount++;
      }
    }
  }

  const minBlobArea = Math.max(64, Math.round(face.w * face.h * minAreaRatio));
  if (contradictCount < minBlobArea) return frontHair;

  // Keep only substantial connected contradicting blobs (real cavity fill, never thin anti-aliased hair edges)
  const seen = new Uint8Array(rw * rh);
  const carve = new Uint8Array(rw * rh);
  const stack = new Int32Array(rw * rh);
  const members = new Int32Array(rw * rh);
  let carvedAny = false;

  for (let start = 0; start < rw * rh; start++) {
    if (!contradict[start] || seen[start]) continue;
    let sp = 0;
    let mCount = 0;
    stack[sp++] = start;
    seen[start] = 1;
    while (sp > 0) {
      const p = stack[--sp];
      members[mCount++] = p;
      const x = p % rw;
      const y = (p / rw) | 0;
      const y0 = y > 0 ? y - 1 : 0;
      const y1 = y < rh - 1 ? y + 1 : rh - 1;
      const x0 = x > 0 ? x - 1 : 0;
      const x1 = x < rw - 1 ? x + 1 : rw - 1;
      for (let yy = y0; yy <= y1; yy++) {
        const row = yy * rw;
        for (let xx = x0; xx <= x1; xx++) {
          const q = row + xx;
          if (contradict[q] && !seen[q]) {
            seen[q] = 1;
            stack[sp++] = q;
          }
        }
      }
    }
    if (mCount >= minBlobArea) {
      carvedAny = true;
      for (let i = 0; i < mCount; i++) carve[members[i]] = 1;
    }
  }
  if (!carvedAny) return frontHair;

  // Fill enclosed holes inside the carved cavity (e.g. dark eye pupils/lashes surrounded by carved pale skin)
  const outside = new Uint8Array(rw * rh);
  let sp = 0;
  const seedOut = (idx: number) => {
    if (!carve[idx] && !outside[idx]) {
      outside[idx] = 1;
      stack[sp++] = idx;
    }
  };
  for (let x = 0; x < rw; x++) {
    seedOut(x);
    seedOut((rh - 1) * rw + x);
  }
  for (let y = 0; y < rh; y++) {
    seedOut(y * rw);
    seedOut(y * rw + (rw - 1));
  }
  while (sp > 0) {
    const p = stack[--sp];
    const x = p % rw;
    const y = (p / rw) | 0;
    if (x > 0) seedOut(p - 1);
    if (x < rw - 1) seedOut(p + 1);
    if (y > 0) seedOut(p - rw);
    if (y < rh - 1) seedOut(p + rw);
  }
  for (let i = 0; i < rw * rh; i++) {
    if (!outside[i]) carve[i] = 1;
  }

  for (let y = 0; y < rh; y++) {
    const lyIdx = fy0 + y;
    const row = y * rw;
    for (let x = 0; x < rw; x++) {
      if (!carve[row + x]) continue;
      const lo = (lyIdx * lw + (fx0 + x)) * 4;
      ld[lo + 3] = 0;
    }
  }
  return frontHair;
}

export interface BrowMaskLayer {
  image: RawImage;
  x: number;
  y: number;
}

export interface CleanBrowResidueOptions {
  /** Minimum brow pixel alpha that counts toward the brow footprint (default 24). */
  alphaThreshold?: number;
  /** Dilation radius in pixels around the brow footprint; defaults to ~14% of brow span clamped to [4, 12]. */
  dilatePx?: number;
  /** Minimum luminance drop below surrounding forehead skin to treat the region as having brow residue (default 8). */
  minDarkDelta?: number;
  /** Number of Gauss-Seidel harmonic diffusion passes for smooth skin lighting interpolation (default 48). */
  iterations?: number;
}

/**
 * Erases residual eyebrow strokes left on an AI-generated `face` base layer under the placed `brow_l`/`brow_r` footprints.
 * Uses harmonic (Laplace) diffusion from the clean surrounding forehead skin ring so lighting gradients stay seamless and
 * already-clean faces are left untouched. Mutates `face` in place without altering its alpha silhouette.
 */
export function cleanFaceBrowResidue(
  face: RawImage,
  faceX: number,
  faceY: number,
  brows: readonly BrowMaskLayer[],
  opts: CleanBrowResidueOptions = {},
): boolean {
  if (!brows.length) return false;
  const alphaThreshold = opts.alphaThreshold ?? 24;
  const minDarkDelta = opts.minDarkDelta ?? 8;
  const iterations = opts.iterations ?? 64;
  const fw = face.width;
  const fh = face.height;
  const fd = face.data;
  if (fw < 6 || fh < 6) return false;

  const isFaceInterior = (fx: number, fy: number): boolean => {
    if (fx <= 1 || fx >= fw - 2 || fy <= 1 || fy >= fh - 2) return false;
    const o = (fy * fw + fx) * 4;
    if (fd[o + 3] < 180) return false;
    return (
      fd[o - 4 + 3] >= 128 &&
      fd[o + 4 + 3] >= 128 &&
      fd[o - fw * 4 + 3] >= 128 &&
      fd[o + fw * 4 + 3] >= 128
    );
  };

  let cleanedAny = false;
  for (const brow of brows) {
    const bw = brow.image.width;
    const bh = brow.image.height;
    const bd = brow.image.data;
    const ox = Math.round(brow.x - faceX);
    const oy = Math.round(brow.y - faceY);

    let minX = fw;
    let minY = fh;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < bh; y++) {
      const fy = oy + y;
      if (fy < 0 || fy >= fh) continue;
      const row = y * bw;
      for (let x = 0; x < bw; x++) {
        if (bd[(row + x) * 4 + 3] < alphaThreshold) continue;
        const fx = ox + x;
        if (fx < 0 || fx >= fw) continue;
        if (fx < minX) minX = fx;
        if (fx > maxX) maxX = fx;
        if (fy < minY) minY = fy;
        if (fy > maxY) maxY = fy;
      }
    }
    if (maxX < minX || maxY < minY) continue;

    const spanW = maxX - minX + 1;
    const spanH = maxY - minY + 1;
    const r = opts.dilatePx ?? Math.max(4, Math.min(20, Math.round(Math.max(spanW, spanH) * 0.14)));
    const ringPad = Math.max(6, Math.round(r * 0.5));
    const rx0 = Math.max(0, minX - r - ringPad);
    const ry0 = Math.max(0, minY - r - ringPad);
    const rx1 = Math.min(fw - 1, maxX + r + ringPad);
    const ry1 = Math.min(fh - 1, maxY + r + ringPad);
    const rw = rx1 - rx0 + 1;
    const rh = ry1 - ry0 + 1;
    const total = rw * rh;

    const seed = new Uint8Array(total);
    for (let y = 0; y < bh; y++) {
      const fy = oy + y;
      if (fy < ry0 || fy > ry1) continue;
      const bRow = y * bw;
      const rRow = (fy - ry0) * rw;
      for (let x = 0; x < bw; x++) {
        if (bd[(bRow + x) * 4 + 3] < alphaThreshold) continue;
        const fx = ox + x;
        if (fx < rx0 || fx > rx1) continue;
        seed[rRow + (fx - rx0)] = 1;
      }
    }

    // Separable O(rw * rh) dilation by radius r
    const horiz = new Uint8Array(total);
    for (let y = 0; y < rh; y++) {
      const row = y * rw;
      let count = 0;
      for (let x = 0; x <= Math.min(r, rw - 1); x++) count += seed[row + x];
      for (let x = 0; x < rw; x++) {
        if (count > 0) horiz[row + x] = 1;
        const drop = x - r;
        const add = x + r + 1;
        if (drop >= 0) count -= seed[row + drop];
        if (add < rw) count += seed[row + add];
      }
    }

    const mask = new Uint8Array(total);
    let maskCount = 0;
    for (let x = 0; x < rw; x++) {
      let count = 0;
      for (let y = 0; y <= Math.min(r, rh - 1); y++) count += horiz[y * rw + x];
      for (let y = 0; y < rh; y++) {
        const idx = y * rw + x;
        if (count > 0 && isFaceInterior(rx0 + x, ry0 + y)) {
          mask[idx] = 1;
          maskCount++;
        }
        const drop = y - r;
        const add = y + r + 1;
        if (drop >= 0) count -= horiz[drop * rw + x];
        if (add < rh) count += horiz[add * rw + x];
      }
    }
    if (maskCount < 4) continue;

    // Sample clean surrounding forehead skin ring (1..5px outside mask)
    const ring: { b: number; g: number; luma: number; r: number }[] = [];
    const innerLumas: number[] = [];
    for (let y = 0; y < rh; y++) {
      const fy = ry0 + y;
      const row = y * rw;
      for (let x = 0; x < rw; x++) {
        const idx = row + x;
        const fx = rx0 + x;
        const o = (fy * fw + fx) * 4;
        const luma = 0.299 * fd[o] + 0.587 * fd[o + 1] + 0.114 * fd[o + 2];
        if (mask[idx]) {
          innerLumas.push(luma);
          continue;
        }
        if (!isFaceInterior(fx, fy)) continue;
        let nearMask = false;
        const y0 = Math.max(0, y - 5);
        const y1 = Math.min(rh - 1, y + 5);
        const x0 = Math.max(0, x - 5);
        const x1 = Math.min(rw - 1, x + 5);
        for (let yy = y0; yy <= y1 && !nearMask; yy++) {
          const rr = yy * rw;
          for (let xx = x0; xx <= x1; xx++) {
            if (mask[rr + xx]) {
              nearMask = true;
              break;
            }
          }
        }
        if (nearMask) ring.push({ b: fd[o + 2], g: fd[o + 1], luma, r: fd[o] });
      }
    }
    if (ring.length < 8 || innerLumas.length < 4) continue;

    ring.sort((a, b) => a.luma - b.luma);
    innerLumas.sort((a, b) => a - b);
    const skinLuma = ring[Math.floor(ring.length * 0.6)].luma;
    const ringRefLuma = ring[Math.floor(ring.length * 0.35)].luma;
    const innerDarkLuma = innerLumas[Math.floor(innerLumas.length * 0.02)];
    if (ringRefLuma - innerDarkLuma < minDarkDelta) continue;

    const bandStart = Math.floor(ring.length * 0.45);
    const bandEnd = Math.max(bandStart + 1, Math.ceil(ring.length * 0.85));
    let sr = 0;
    let sg = 0;
    let sb = 0;
    for (let i = bandStart; i < bandEnd; i++) {
      sr += ring[i].r;
      sg += ring[i].g;
      sb += ring[i].b;
    }
    const bandLen = bandEnd - bandStart;
    const skinR = sr / bandLen;
    const skinG = sg / bandLen;
    const skinB = sb / bandLen;

    // 2px inward edge distance for smooth feathering
    const edgeDist = new Uint8Array(total);
    for (let y = 0; y < rh; y++) {
      const row = y * rw;
      for (let x = 0; x < rw; x++) {
        const idx = row + x;
        if (!mask[idx]) continue;
        const touchesOut =
          x === 0 || x === rw - 1 || y === 0 || y === rh - 1 ||
          !mask[idx - 1] || !mask[idx + 1] || !mask[idx - rw] || !mask[idx + rw];
        edgeDist[idx] = touchesOut ? 1 : 3;
      }
    }
    for (let y = 1; y < rh - 1; y++) {
      const row = y * rw;
      for (let x = 1; x < rw - 1; x++) {
        const idx = row + x;
        if (edgeDist[idx] !== 3) continue;
        if (edgeDist[idx - 1] === 1 || edgeDist[idx + 1] === 1 || edgeDist[idx - rw] === 1 || edgeDist[idx + rw] === 1) {
          edgeDist[idx] = 2;
        }
      }
    }

    // Harmonic (Laplace) diffusion initialized from clean local forehead skin boundary
    const bufR = new Float32Array(total);
    const bufG = new Float32Array(total);
    const bufB = new Float32Array(total);
    for (let y = 0; y < rh; y++) {
      const fy = ry0 + y;
      const row = y * rw;
      for (let x = 0; x < rw; x++) {
        const idx = row + x;
        if (mask[idx]) {
          bufR[idx] = skinR;
          bufG[idx] = skinG;
          bufB[idx] = skinB;
        } else {
          const fx = rx0 + x;
          const o = (fy * fw + fx) * 4;
          const luma = 0.299 * fd[o] + 0.587 * fd[o + 1] + 0.114 * fd[o + 2];
          if (isFaceInterior(fx, fy) && luma >= skinLuma - 20) {
            bufR[idx] = fd[o];
            bufG[idx] = fd[o + 1];
            bufB[idx] = fd[o + 2];
          } else {
            bufR[idx] = skinR;
            bufG[idx] = skinG;
            bufB[idx] = skinB;
          }
        }
      }
    }

    const omega = 1.4;
    for (let iter = 0; iter < iterations; iter++) {
      for (let y = 1; y < rh - 1; y++) {
        const row = y * rw;
        for (let x = 1; x < rw - 1; x++) {
          const idx = row + x;
          if (!mask[idx]) continue;
          const nr = 0.25 * (bufR[idx - 1] + bufR[idx + 1] + bufR[idx - rw] + bufR[idx + rw]);
          const ng = 0.25 * (bufG[idx - 1] + bufG[idx + 1] + bufG[idx - rw] + bufG[idx + rw]);
          const nb = 0.25 * (bufB[idx - 1] + bufB[idx + 1] + bufB[idx - rw] + bufB[idx + rw]);
          bufR[idx] += omega * (nr - bufR[idx]);
          bufG[idx] += omega * (ng - bufG[idx]);
          bufB[idx] += omega * (nb - bufB[idx]);
        }
      }
    }

    for (let y = 0; y < rh; y++) {
      const fy = ry0 + y;
      const row = y * rw;
      for (let x = 0; x < rw; x++) {
        const idx = row + x;
        if (!mask[idx]) continue;
        const w = edgeDist[idx] === 1 ? 0.55 : edgeDist[idx] === 2 ? 0.85 : 1;
        const o = (fy * fw + (rx0 + x)) * 4;
        fd[o] = Math.max(0, Math.min(255, Math.round(fd[o] * (1 - w) + bufR[idx] * w)));
        fd[o + 1] = Math.max(0, Math.min(255, Math.round(fd[o + 1] * (1 - w) + bufG[idx] * w)));
        fd[o + 2] = Math.max(0, Math.min(255, Math.round(fd[o + 2] * (1 - w) + bufB[idx] * w)));
      }
    }
    cleanedAny = true;
  }
  return cleanedAny;
}

/**
 * Applies See-through-inspired post-processing to a single placed layer:
 * 1. Stray connected-component noise removal
 * 2. Coarse-to-fine source alignment to cancel per-layer AI drift
 * 3. Crisp source-RGB transfer for tiny static nose marks
 * 4. Back-hair crown shrink to prevent double-head silhouette on head turn
 * 5. Front-hair face-cavity safeguard against hallucinated dark fill covering the face
 * 6. Re-trim bounding box after noise/crown cleanup
 * 7. Multi-ring alpha-edge RGB padding to prevent WebGL2 mipmap halos
 */
export function refinePlacedLayer(
  id: string,
  img: RawImage,
  x: number,
  y: number,
  ctx: { face?: Box; foreground?: SourceForegroundMask | null; source?: RawImage; noiseAlpha?: number; align?: boolean | number } = {},
): TrimmedPiece | null {
  const noiseAlpha = ctx.noiseAlpha ?? DEFAULT_ALPHA;
  if (SINGLE_MASS_PARTS.has(id)) {
    dropStrayNoise(img, { alphaThreshold: noiseAlpha, minArea: 64, minRatio: 0.004, mode: 'small' });
  } else if (TINY_PARTS.has(id)) {
    dropStrayNoise(img, { alphaThreshold: Math.min(noiseAlpha, 16), minArea: 3, minRatio: 0, mode: 'small' });
  } else {
    dropStrayNoise(img, { alphaThreshold: noiseAlpha, minArea: 24, minRatio: 0.001, mode: 'small' });
  }

  let px = x;
  let py = y;
  const shouldAlign =
    ctx.source !== undefined &&
    ctx.align !== false &&
    !SKIP_ALIGN_PARTS.has(id) &&
    !isDynamicVariantId(id);
  if (shouldAlign && ctx.source) {
    let recoveredWide = false;
    if (typeof ctx.align !== 'number' && isWideAlignEligible(id)) {
      const wide = recoverDriftedLayerOffset(img, px, py, ctx.source, { foreground: ctx.foreground });
      if (wide.improved) {
        px += wide.dx;
        py += wide.dy;
        recoveredWide = true;
      }
    }
    if (!recoveredWide) {
      const isSmall = TINY_PARTS.has(id) || id.startsWith('eye_') || id.startsWith('brow_');
      const maxShift = typeof ctx.align === 'number' ? ctx.align : isSmall ? 6 : 12;
      const shift = alignLayerToSource(img, px, py, ctx.source, {
        alphaThreshold: TINY_PARTS.has(id) ? 64 : 180,
        maxShift,
        minSamples: TINY_PARTS.has(id) ? 6 : 24,
      });
      if (shift.improved) {
        px += shift.dx;
        py += shift.dy;
      }
    }
  }

  if (ctx.source && SOURCE_RGB_PARTS.has(id)) {
    transferSourceRgb(img, px, py, ctx.source);
  }

  if (id === 'back_hair' && ctx.face) {
    shrinkBackHairCrown(img, px, py, ctx.face);
  }

  if ((id === 'front_hair' || id === 'headwear') && ctx.source && ctx.face) {
    carveFrontHairFaceHole(img, px, py, ctx.source, ctx.face, id === 'headwear' ? { minAreaRatio: 0.03 } : undefined);
  }

  const trimmed = trimTransparent(img);
  if (!trimmed) return null;
  padAlphaEdges(trimmed.image, 4, TINY_PARTS.has(id) ? 12 : noiseAlpha);
  return { image: trimmed.image, x: px + trimmed.dx, y: py + trimmed.dy };
}
