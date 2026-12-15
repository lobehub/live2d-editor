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

export interface ToneMatchOptions {
  /** Minimum layer alpha to sample for global tone delta estimation (default 220). */
  alphaThreshold?: number;
  /** Maximum per-channel RGB difference to treat a pixel as unoccluded matching artwork (default 45). */
  colorTolerance?: number;
  /** Minimum matched interior samples required before applying a tone shift (default 60). */
  minSamples?: number;
  /** Blend factor applied to the estimated median delta (default 0.85). */
  strength?: number;
  /** Maximum per-channel shift in RGB units (default 24). */
  maxShift?: number;
  /** Upper bound on sampled pixels per layer for fast estimation (default 4000). */
  maxSamples?: number;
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

export interface FaceShadingOptions {
  /** Minimum face pixel alpha to consider for interior shading restoration (default 220). */
  alphaThreshold?: number;
  /** Maximum average per-channel RGB difference from tone-matched face before blocking as unmasked occluder (default 52). */
  maxColorDiff?: number;
  /** Maximum single-channel RGB difference before blocking (default 72). */
  maxChannelDiff?: number;
  /** Safe buffer distance in px from any occluder edge where weight stays 0 (default ~0.8% of face width). */
  marginPx?: number;
  /** Width in px of the smoothstep Hermite transition from 0 to maxBlend (default ~3.6% of face width). */
  featherPx?: number;
  /** Peak blend weight inside deep unoccluded face regions (default 0.92). */
  maxBlend?: number;
}

export type RestoreOptions = ToneMatchOptions;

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
const SKIP_RESTORE_PARTS = new Set([
  'blush',
  'eye_sclera',
  'eye_l_sclera',
  'eye_r_sclera',
  'eye_highlight',
  'eye_l_highlight',
  'eye_r_highlight',
  'nose_shadow',
  'mouth',
  'mouth_lip',
  'mouth_cavity',
]);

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
 * Smoothly matches each static AI layer's global RGB tone to the original source illustration.
 * Walks front-to-back in z order and estimates a robust per-channel median shift from unoccluded,
 * color-consistent opaque interior pixels — fixing warm/cool AI exposure drift (especially on face/skin)
 * without stamping hard seams, bangs cutouts, or overlapping-hand ghosts onto clean inpainted regions.
 * Protects dark lineart (luminance < 30..80) from washing out and refreshes alpha-edge RGB bleed.
 */
export function matchLayerToneToSource(
  layers: RestoreLayerInput[],
  source: RawImage,
  opts: ToneMatchOptions = {},
): void {
  const sampleAlpha = opts.alphaThreshold ?? 220;
  const occAlphaThreshold = 16;
  const colorTol = opts.colorTolerance ?? 45;
  const minSamples = opts.minSamples ?? 60;
  const strength = opts.strength ?? 0.85;
  const maxShift = Math.max(0, Math.round(opts.maxShift ?? 24));
  const maxSamples = opts.maxSamples ?? 4000;
  const { width: sw, height: sh, data: sd } = source;
  const occ = new Uint8Array(sw * sh);

  const ordered = [...layers].sort((a, b) => b.z - a.z);

  for (const layer of ordered) {
    if (isDynamicVariantId(layer.id)) continue;

    const { width: lw, height: lh, data: ld } = layer.image;
    const ox = Math.round(layer.x);
    const oy = Math.round(layer.y);
    const shouldMatch = layer.restore !== false && !SKIP_RESTORE_PARTS.has(layer.id) && strength > 0 && maxShift > 0;

    if (shouldMatch) {
      const step = Math.max(1, Math.floor(Math.sqrt((lw * lh) / maxSamples)));
      const dR: number[] = [];
      const dG: number[] = [];
      const dB: number[] = [];

      for (let y = 0; y < lh; y += step) {
        const sy = oy + y;
        if (sy < 0 || sy >= sh) continue;
        const lRow = y * lw;
        const sRow = sy * sw;
        for (let x = 0; x < lw; x += step) {
          const sx = ox + x;
          if (sx < 0 || sx >= sw) continue;
          const lo = (lRow + x) * 4;
          if (ld[lo + 3] < sampleAlpha) continue;
          if (occ[sRow + sx] > occAlphaThreshold) continue;
          const so = (sRow + sx) * 4;
          if (sd[so + 3] < 200) continue;

          const dr = sd[so] - ld[lo];
          const dg = sd[so + 1] - ld[lo + 1];
          const db = sd[so + 2] - ld[lo + 2];
          const diff = (Math.abs(dr) + Math.abs(dg) + Math.abs(db)) / 3;
          if (diff > colorTol) continue;
          dR.push(dr);
          dG.push(dg);
          dB.push(db);
        }
      }

      if (dR.length >= minSamples) {
        dR.sort((a, b) => a - b);
        dG.sort((a, b) => a - b);
        dB.sort((a, b) => a - b);
        const mid = dR.length >> 1;
        const clamp = (v: number) => Math.max(-maxShift, Math.min(maxShift, v));
        const shiftR = clamp(Math.round(dR[mid] * strength));
        const shiftG = clamp(Math.round(dG[mid] * strength));
        const shiftB = clamp(Math.round(dB[mid] * strength));

        if (Math.abs(shiftR) + Math.abs(shiftG) + Math.abs(shiftB) >= 3) {
          for (let i = 0; i < ld.length; i += 4) {
            if (ld[i + 3] === 0) continue;
            // Keep deep dark linework crisp while applying full tone shift to midtones and highlights.
            const lum = (ld[i] * 77 + ld[i + 1] * 150 + ld[i + 2] * 29) >> 8;
            const k = lum < 30 ? 0 : lum > 80 ? 1 : (lum - 30) / 50;
            if (k <= 0) continue;
            ld[i] = Math.max(0, Math.min(255, Math.round(ld[i] + shiftR * k)));
            ld[i + 1] = Math.max(0, Math.min(255, Math.round(ld[i + 1] + shiftG * k)));
            ld[i + 2] = Math.max(0, Math.min(255, Math.round(ld[i + 2] + shiftB * k)));
          }
          padAlphaEdges(layer.image, 4, TINY_PARTS.has(layer.id) ? 12 : DEFAULT_ALPHA);
        }
      }
    }

    // Mark this rest-pose layer into the occlusion buffer for lower-z layers.
    const isBlush = layer.id === 'blush';
    for (let y = 0; y < lh; y++) {
      const sy = oy + y;
      if (sy < 0 || sy >= sh) continue;
      const lRow = y * lw;
      const oRow = sy * sw;
      for (let x = 0; x < lw; x++) {
        const sx = ox + x;
        if (sx < 0 || sx >= sw) continue;
        const a = ld[(lRow + x) * 4 + 3];
        if (a < occAlphaThreshold) continue;
        const cov = isBlush ? Math.min(255, a * 4) : a;
        const oi = oRow + sx;
        if (cov > occ[oi]) occ[oi] = cov;
      }
    }
  }
}

/** @deprecated Use `matchLayerToneToSource`. */
export const restoreVisibleSourceRgb = matchLayerToneToSource;

/**
 * Restores original-illustration lighting, highlights, cheek contour and cast shadows onto exposed interior
 * regions of `face` using a 2-pass Chamfer (3-4) distance transform from all higher-z rest-pose occluders
 * (front hair, eyes, mouth, raised arms/hands, blush, nose shadow) plus high-contrast outliers.
 * Runs AFTER `inferOcclusionZOrder` and `matchLayerToneToSource`, so the smoothstep Hermite feather
 * blends seamlessly into the tone-matched inpainted forehead/chin with zero hard seams or ghosts.
 */
export function restoreFeatheredFaceShading(
  layers: RestoreLayerInput[],
  source: RawImage,
  opts: FaceShadingOptions = {},
): void {
  const face = layers.find((l) => l.id === 'face' && l.restore !== false);
  if (!face) return;

  const alphaThreshold = opts.alphaThreshold ?? 220;
  const maxColorDiff = opts.maxColorDiff ?? 52;
  const maxChannelDiff = opts.maxChannelDiff ?? 72;
  const maxBlend = opts.maxBlend ?? 0.92;
  if (maxBlend <= 0) return;

  const { width: lw, height: lh, data: ld } = face.image;
  const { width: sw, height: sh, data: sd } = source;
  const ox = Math.round(face.x);
  const oy = Math.round(face.y);

  const blocked = new Uint8Array(lw * lh);
  for (let y = 0; y < lh; y++) {
    const row = y * lw;
    for (let x = 0; x < lw; x++) {
      if (ld[(row + x) * 4 + 3] < alphaThreshold) blocked[row + x] = 1;
    }
  }

  for (const other of layers) {
    if (other === face || other.z <= face.z || isDynamicVariantId(other.id)) continue;
    const { width: ow, height: oh, data: od } = other.image;
    const dx = Math.round(other.x) - ox;
    const dy = Math.round(other.y) - oy;
    const x0 = Math.max(0, dx);
    const y0 = Math.max(0, dy);
    const x1 = Math.min(lw, dx + ow);
    const y1 = Math.min(lh, dy + oh);
    const thresh = other.id === 'blush' ? 10 : 24;
    for (let y = y0; y < y1; y++) {
      const fRow = y * lw;
      const oRow = (y - dy) * ow;
      for (let x = x0; x < x1; x++) {
        if (od[(oRow + (x - dx)) * 4 + 3] >= thresh) blocked[fRow + x] = 1;
      }
    }
  }

  for (let y = 0; y < lh; y++) {
    const sy = oy + y;
    const fRow = y * lw;
    if (sy < 0 || sy >= sh) {
      blocked.fill(1, fRow, fRow + lw);
      continue;
    }
    const sRow = sy * sw;
    for (let x = 0; x < lw; x++) {
      if (blocked[fRow + x]) continue;
      const sx = ox + x;
      if (sx < 0 || sx >= sw) {
        blocked[fRow + x] = 1;
        continue;
      }
      const lo = (fRow + x) * 4;
      const so = (sRow + sx) * 4;
      if (sd[so + 3] < 200) {
        blocked[fRow + x] = 1;
        continue;
      }
      const dr = Math.abs(ld[lo] - sd[so]);
      const dg = Math.abs(ld[lo + 1] - sd[so + 1]);
      const db = Math.abs(ld[lo + 2] - sd[so + 2]);
      const diff = (dr + dg + db) / 3;
      const maxCh = dr > dg ? (dr > db ? dr : db) : dg > db ? dg : db;
      if (diff > maxColorDiff || maxCh > maxChannelDiff) blocked[fRow + x] = 1;
    }
  }

  const margin = opts.marginPx ?? Math.max(2, Math.round(lw * 0.008));
  const feather = Math.max(1, opts.featherPx ?? Math.max(10, Math.round(lw * 0.036)));
  const maxDist3 = (margin + feather + 4) * 3;
  const dist3 = new Int16Array(lw * lh);
  for (let i = 0; i < lw * lh; i++) dist3[i] = blocked[i] ? 0 : maxDist3;

  for (let y = 0; y < lh; y++) {
    const row = y * lw;
    for (let x = 0; x < lw; x++) {
      const i = row + x;
      let d = dist3[i];
      if (d === 0) continue;
      if (x > 0 && dist3[i - 1] + 3 < d) d = dist3[i - 1] + 3;
      if (y > 0) {
        if (dist3[i - lw] + 3 < d) d = dist3[i - lw] + 3;
        if (x > 0 && dist3[i - lw - 1] + 4 < d) d = dist3[i - lw - 1] + 4;
        if (x < lw - 1 && dist3[i - lw + 1] + 4 < d) d = dist3[i - lw + 1] + 4;
      }
      dist3[i] = d;
    }
  }
  for (let y = lh - 1; y >= 0; y--) {
    const row = y * lw;
    for (let x = lw - 1; x >= 0; x--) {
      const i = row + x;
      let d = dist3[i];
      if (d === 0) continue;
      if (x < lw - 1 && dist3[i + 1] + 3 < d) d = dist3[i + 1] + 3;
      if (y < lh - 1) {
        if (dist3[i + lw] + 3 < d) d = dist3[i + lw] + 3;
        if (x < lw - 1 && dist3[i + lw + 1] + 4 < d) d = dist3[i + lw + 1] + 4;
        if (x > 0 && dist3[i + lw - 1] + 4 < d) d = dist3[i + lw - 1] + 4;
      }
      dist3[i] = d;
    }
  }

  let modified = false;
  for (let y = 0; y < lh; y++) {
    const sy = oy + y;
    if (sy < 0 || sy >= sh) continue;
    const fRow = y * lw;
    const sRow = sy * sw;
    for (let x = 0; x < lw; x++) {
      const d = dist3[fRow + x] / 3;
      if (d <= margin) continue;
      const sx = ox + x;
      if (sx < 0 || sx >= sw) continue;
      const t = Math.min(1, (d - margin) / feather);
      const smooth = t * t * (3 - 2 * t);
      const w = smooth * maxBlend;
      const lo = (fRow + x) * 4;
      const so = (sRow + sx) * 4;
      const inv = 1 - w;
      ld[lo] = Math.round(ld[lo] * inv + sd[so] * w);
      ld[lo + 1] = Math.round(ld[lo + 1] * inv + sd[so + 1] * w);
      ld[lo + 2] = Math.round(ld[lo + 2] * inv + sd[so + 2] * w);
      modified = true;
    }
  }
  if (modified) padAlphaEdges(face.image, 4, DEFAULT_ALPHA);
}

/**
 * Applies See-through-inspired post-processing to a single placed layer:
 * 1. Stray connected-component noise removal
 * 2. Coarse-to-fine source alignment to cancel per-layer AI drift
 * 3. Crisp source-RGB transfer for tiny static facial marks (nose / closed mouth / lips)
 * 4. Back-hair crown shrink to prevent double-head silhouette on head turn
 * 5. Re-trim bounding box after noise/crown cleanup
 * 6. Multi-ring alpha-edge RGB padding to prevent WebGL2 mipmap halos
 */
export function refinePlacedLayer(
  id: string,
  img: RawImage,
  x: number,
  y: number,
  ctx: { face?: Box; source?: RawImage; noiseAlpha?: number; align?: boolean | number } = {},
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

  if (ctx.source && SOURCE_RGB_PARTS.has(id)) {
    transferSourceRgb(img, px, py, ctx.source);
  }

  if (id === 'back_hair' && ctx.face) {
    shrinkBackHairCrown(img, px, py, ctx.face);
  }

  const trimmed = trimTransparent(img);
  if (!trimmed) return null;
  padAlphaEdges(trimmed.image, 4, TINY_PARTS.has(id) ? 12 : noiseAlpha);
  return { image: trimmed.image, x: px + trimmed.dx, y: py + trimmed.dy };
}
