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

export interface RestoreOptions {
  /** Minimum layer alpha to begin restoring source RGB (default 180, ramping smoothly to full weight at 240 so anti-aliased fringe never absorbs composited background). */
  alphaThreshold?: number;
  /** Color difference below which full restoration weight is applied (default 24). */
  lowColorTolerance?: number;
  /** Color difference above which AI pixels are kept untouched (default 56). */
  highColorTolerance?: number;
  /** Maximum blend factor toward source RGB on unoccluded matching pixels (default 0.92). */
  maxBlend?: number;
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
const SOURCE_RGB_PARTS = new Set(['nose_shadow', 'mouth', 'mouth_lip']);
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

/**
 * Restores crisp original-illustration RGB onto unoccluded, color-consistent pixels of static AI layers.
 * Walks front-to-back in z order, keeping an occlusion buffer (with a 1px 3x3 safety neighborhood and
 * color-similarity gate) so occluded/inpainted regions stay untouched and smoothly transition during motion.
 * Mutates eligible layers' RGB in place and refreshes their alpha-bleed edge padding.
 */
export function restoreVisibleSourceRgb(
  layers: RestoreLayerInput[],
  source: RawImage,
  opts: RestoreOptions = {},
): void {
  const restoreAlpha = opts.alphaThreshold ?? 180;
  const fullAlpha = Math.min(255, restoreAlpha + 60);
  const alphaSpan = Math.max(1, fullAlpha - restoreAlpha);
  const occAlphaThreshold = 16;
  const lowTol = opts.lowColorTolerance ?? 24;
  const highTol = Math.max(lowTol + 1, opts.highColorTolerance ?? 56);
  const maxBlend = opts.maxBlend ?? 0.92;
  const { width: sw, height: sh, data: sd } = source;
  const occ = new Uint8Array(sw * sh);

  const ordered = [...layers].sort((a, b) => b.z - a.z);

  for (const layer of ordered) {
    if (isDynamicVariantId(layer.id)) continue;

    const { width: lw, height: lh, data: ld } = layer.image;
    const ox = Math.round(layer.x);
    const oy = Math.round(layer.y);
    const shouldRestore = layer.restore !== false && !SKIP_RESTORE_PARTS.has(layer.id);

    if (shouldRestore && maxBlend > 0) {
      let modified = false;
      for (let y = 0; y < lh; y++) {
        const sy = oy + y;
        if (sy < 0 || sy >= sh) continue;
        const ny0 = sy > 0 ? sy - 1 : 0;
        const ny1 = sy < sh - 1 ? sy + 1 : sh - 1;
        const lRow = y * lw;
        const sRow = sy * sw;
        for (let x = 0; x < lw; x++) {
          const sx = ox + x;
          if (sx < 0 || sx >= sw) continue;
          const lo = (lRow + x) * 4;
          const la = ld[lo + 3];
          if (la < restoreAlpha) continue;
          const so = (sRow + sx) * 4;
          if (sd[so + 3] < 200) continue;

          // Sample 3x3 max occlusion so edge pixels adjacent to higher layers stay smoothly AI-inpainted.
          const nx0 = sx > 0 ? sx - 1 : 0;
          const nx1 = sx < sw - 1 ? sx + 1 : sw - 1;
          let maxOcc = 0;
          for (let ny = ny0; ny <= ny1; ny++) {
            const oRow = ny * sw;
            for (let nx = nx0; nx <= nx1; nx++) {
              const v = occ[oRow + nx];
              if (v > maxOcc) maxOcc = v;
            }
          }
          if (maxOcc >= 160) continue;
          const visWeight = maxOcc <= 16 ? 1 : (160 - maxOcc) / 144;

          const dr = Math.abs(ld[lo] - sd[so]);
          const dg = Math.abs(ld[lo + 1] - sd[so + 1]);
          const db = Math.abs(ld[lo + 2] - sd[so + 2]);
          const meanDiff = (dr + dg + db) / 3;
          const maxDiff = dr > dg ? (dr > db ? dr : db) : dg > db ? dg : db;
          const dist = meanDiff > maxDiff * 0.7 ? meanDiff : maxDiff * 0.7;
          if (dist >= highTol) continue;
          const colorWeight = dist <= lowTol ? 1 : (highTol - dist) / (highTol - lowTol);
          const alphaWeight = la >= fullAlpha ? 1 : (la - restoreAlpha) / alphaSpan;

          const w = visWeight * colorWeight * alphaWeight * maxBlend;
          if (w <= 0) continue;
          const inv = 1 - w;
          ld[lo] = Math.round(ld[lo] * inv + sd[so] * w);
          ld[lo + 1] = Math.round(ld[lo + 1] * inv + sd[so + 1] * w);
          ld[lo + 2] = Math.round(ld[lo + 2] * inv + sd[so + 2] * w);
          modified = true;
        }
      }
      if (modified) {
        padAlphaEdges(layer.image, 4, TINY_PARTS.has(layer.id) ? 12 : DEFAULT_ALPHA);
      }
    }

    // Mark this rest-pose layer into the occlusion buffer for lower-z layers.
    // Blush is translucent over skin, so amplify its alpha coverage to prevent baking blush onto the bare face base.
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
