import { createImage } from './image.ts';
import { decontaminateAlphaEdges, isSoftTranslucentPart } from './productionQA.ts';
import type { BlendMode, Box, Layout, Part, RawImage } from './types.ts';
import { trimTransparent } from './zip.ts';

export interface TrimmedPiece {
  image: RawImage;
  x: number;
  y: number;
}

export interface AlignOptions {
  /** Optional foreground mask in source coordinates so white-padded canvas backgrounds never attract pale layers. */
  foreground?: SourceForegroundMask | null;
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
  /** Optional Live2D clipping target ID (enforces child > target in occlusion DAG and skips occlusion writes). */
  clippingId?: string;
  /** Optional compositing blend mode (multiply/add layers do not occlude layers underneath). */
  blendMode?: BlendMode;
}

export interface ScaleAlignOptions extends AlignOptions {
  /** Minimum isotropic scale factor to search around opaque centroid (default 0.94). */
  minScale?: number;
  /** Maximum isotropic scale factor to search around opaque centroid (default 1.06). */
  maxScale?: number;
  /** Coarse scale step (default 0.02). */
  coarseScaleStep?: number;
  /** Fine scale step (default 0.005). */
  fineScaleStep?: number;
}

export interface ScaleAlignResult {
  dx: number;
  dy: number;
  scale: number;
  /** Scaling pivot in canvas coordinates (opaque centroid of the layer). */
  cx: number;
  cy: number;
  improved: boolean;
}

export interface OcclusionDagOptions {
  /** Minimum pixel alpha in both overlapping layers and source (default 190). */
  alphaThreshold?: number;
  /** Minimum RGB difference between two layers to treat an overlap pixel as informative (default 18). */
  minLayerDiff?: number;
  /** Minimum error margin between the two layers against source to cast a vote (default 10). */
  minErrorMargin?: number;
  /** Minimum informative overlap pixels to assert an ordering edge (default 28). */
  minVotes?: number;
  /** Minimum win rate for one layer to be proven in front of another (default 0.64). */
  minWinRate?: number;
  /** Minimum informative pixels on BOTH sides to report mutual/crossing occlusion (default 24). */
  minMutualVotes?: number;
}

export interface OcclusionConflict {
  a: string;
  b: string;
  reason: 'mutual_overlap' | 'cycle_broken';
  aVotes: number;
  bVotes: number;
}

export interface OcclusionDagResult {
  /** Map of layer IDs whose z-order changed to their new z value. */
  changed: Record<string, number>;
  /** Solved bottom-to-top order of all rest-pose layers. */
  order: string[];
  /** Number of evidence-backed directed edges kept in the DAG. */
  edgeCount: number;
  /** Mutual-occlusion or cycle conflicts detected and resolved. */
  conflicts: OcclusionConflict[];
}

export interface RestoreSourceOptions {
  /** Optional source foreground mask (non-zero = character foreground) so opaque white canvas padding never bleaches extended parts. */
  foreground?: SourceForegroundMask | null;
  /** Minimum layer alpha to participate in source RGB restoration (default 16). */
  minAlpha?: number;
  /** Minimum source alpha to sample RGB from (default 200). */
  sourceAlphaThreshold?: number;
  /** Mean per-channel RGB diff below which visible opaque pixels get 100% source restoration (default 42). */
  fullMatchDiff?: number;
  /** Mean per-channel RGB diff above which pixels are left untouched to protect against misaligned stamps (default 80). */
  maxMatchDiff?: number;
  /** Overall restoration blend strength in [0, 1] (default 1). */
  strength?: number;
  /** Match occluded/inpainted region exposure & color temperature to visible source delta (default true). */
  matchOccludedTone?: boolean;
  /** Maximum per-channel RGB shift applied to occluded regions during tone matching (default 18). */
  maxToneShift?: number;
}

export interface RestoreSourceStats {
  layersProcessed: number;
  restoredPixels: number;
  toneMatchedPixels: number;
}

export interface LayerQAMetrics {
  fgOverlap: number;
  rgbMatch: number;
  meanL1: number;
  visiblePixels: number;
  conflictRatio: number;
}

export interface CompositeQAReport {
  /** Foreground PSNR in dB (capped at 60 dB when error is ~0). */
  psnr: number;
  /** Mean per-channel L1 RGB error [0..255] over covered foreground pixels. */
  meanL1: number;
  /** Foreground silhouette IoU between rest-pose composite (alpha >= 128) and source foreground. */
  fgIoU: number;
  /** Fraction of source foreground pixels missing coverage (composite alpha < 128). */
  holeRatio: number;
  /** Fraction of composite opaque pixels spilling outside source foreground. */
  overflowRatio: number;
  /** True when composite meets Phase 1 static reconstruction thresholds. */
  passed: boolean;
  /** Per-layer visibility & visible-pixel error metrics. */
  perLayer: Record<string, LayerQAMetrics>;
  /** Rest-pose layer IDs flagged for high visible reconstruction error. */
  flaggedLayers: string[];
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
  opts: { alphaThreshold?: number; blend?: number; maxDiff?: number } = {},
): RawImage {
  const alphaThreshold = opts.alphaThreshold ?? 12;
  const blend = opts.blend ?? 1;
  const maxDiff = opts.maxDiff;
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
      if (maxDiff !== undefined) {
        const diff = (Math.abs(ld[lo] - sd[so]) + Math.abs(ld[lo + 1] - sd[so + 1]) + Math.abs(ld[lo + 2] - sd[so + 2])) / 3;
        if (diff > maxDiff) continue;
      }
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
// Featureless porcelain face bases and largely occluded neck segments surrounded by hair/chin/collar
// must never be isotropically shrunk, or they retract inward and expose dark back_hair gaps.
const SKIP_SCALE_ALIGN_PARTS = new Set(['face', 'face_base', 'neck']);
const SKIP_DRIFT_WARN_PARTS = new Set(['back_hair', 'body', 'face', 'neck', 'blush', 'eye_sclera', 'eye_l_sclera', 'eye_r_sclera', 'hair_tip_l', 'hair_tip_r', 'tail']);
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
  /** Ignore pixels extending outside the original source bounds (e.g. intentionally outpainted cropped-edge crowns/sleeves). */
  ignoreOutOfBounds?: boolean;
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

  const ignoreOob = opts.ignoreOutOfBounds === true;
  let samples = 0;
  let onFg = 0;
  let matched = 0;
  for (let y = 0; y < lh; y += step) {
    const row = y * lw;
    const sy = oy + y;
    for (let x = 0; x < lw; x += step) {
      const lo = (row + x) * 4;
      if (ld[lo + 3] < alphaThreshold) continue;
      const sx = ox + x;
      if (sx < 0 || sx >= sw || sy < 0 || sy >= sh) {
        if (!ignoreOob) samples++;
        continue;
      }
      samples++;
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
  return /^(?:eyes?_(?:[lr]_)?(?:closed|smile|starry)|mouth_(?:open|a|i|o|smile|cavity|teeth(?:_upper|_lower)?|tongue)|fx_[a-z0-9_]+)$/.test(id);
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
  const fg = opts.foreground;

  const { width: lw, height: lh, data: ld } = layer;
  const { width: sw, height: sh, data: sd } = source;
  const fgScaleX = fg ? fg.width / Math.max(1, sw) : 1;
  const fgScaleY = fg ? fg.height / Math.max(1, sh) : 1;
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
      const inFg = fg
        ? fg.data[Math.min(fg.height - 1, Math.max(0, Math.floor(py * fgScaleY))) * fg.width + Math.min(fg.width - 1, Math.max(0, Math.floor(px * fgScaleX)))] > 0
        : sd[so + 3] >= 128;
      if (!inFg) {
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
 * Joint isotropic scale + translation registration of an AI-generated layer back onto `source`.
 * Uses truncated L1 RGB loss around the layer's opaque centroid so occluded/inpainted zones exert zero pull.
 * Only adopts a non-unit scale when it beats the best pure-translation fit by a decisive margin, preventing
 * unnecessary resampling of already accurately scaled layers.
 */
export function alignLayerScaleAndTranslate(
  layer: RawImage,
  lx: number,
  ly: number,
  source: RawImage,
  opts: ScaleAlignOptions = {},
): ScaleAlignResult {
  const maxShift = Math.max(0, Math.round(opts.maxShift ?? 10));
  const alphaThreshold = opts.alphaThreshold ?? 180;
  const cap = opts.cap ?? 48;
  const matchTol = opts.matchTolerance ?? 36;
  const minSamples = opts.minSamples ?? 24;
  const minMatchRatio = opts.minMatchRatio ?? 0.12;
  const maxSamples = opts.maxSamples ?? 2400;
  const minScale = opts.minScale ?? 0.94;
  const maxScale = opts.maxScale ?? 1.06;
  const coarseScaleStep = opts.coarseScaleStep ?? 0.02;
  const fineScaleStep = opts.fineScaleStep ?? 0.005;
  const fg = opts.foreground;

  const { width: lw, height: lh, data: ld } = layer;
  const { width: sw, height: sh, data: sd } = source;
  const fgScaleX = fg ? fg.width / Math.max(1, sw) : 1;
  const fgScaleY = fg ? fg.height / Math.max(1, sh) : 1;
  const ox = Math.round(lx);
  const oy = Math.round(ly);

  let opaqueCount = 0;
  let sumX = 0;
  let sumY = 0;
  for (let y = 0; y < lh; y++) {
    const row = y * lw;
    for (let x = 0; x < lw; x++) {
      if (ld[(row + x) * 4 + 3] >= alphaThreshold) {
        opaqueCount++;
        sumX += ox + x;
        sumY += oy + y;
      }
    }
  }
  if (opaqueCount < minSamples) {
    return { dx: 0, dy: 0, scale: 1, cx: ox + lw / 2, cy: oy + lh / 2, improved: false };
  }
  const cx = sumX / opaqueCount;
  const cy = sumY / opaqueCount;

  const step = Math.max(1, Math.floor(Math.sqrt(opaqueCount / maxSamples)));
  const maxCap = Math.ceil(lw / step) * Math.ceil(lh / step);
  const sDX = new Float32Array(maxCap);
  const sDY = new Float32Array(maxCap);
  const sR = new Uint8Array(maxCap);
  const sG = new Uint8Array(maxCap);
  const sB = new Uint8Array(maxCap);

  let count = 0;
  for (let y = 0; y < lh; y += step) {
    const row = y * lw;
    for (let x = 0; x < lw; x += step) {
      const o = (row + x) * 4;
      if (ld[o + 3] < alphaThreshold) continue;
      sDX[count] = ox + x - cx;
      sDY[count] = oy + y - cy;
      sR[count] = ld[o];
      sG[count] = ld[o + 1];
      sB[count] = ld[o + 2];
      count++;
    }
  }
  if (count < minSamples) return { dx: 0, dy: 0, scale: 1, cx, cy, improved: false };

  const evalTransform = (dx: number, dy: number, scale: number) => {
    let sum = 0;
    let matches = 0;
    const baseX = cx + dx;
    const baseY = cy + dy;
    for (let i = 0; i < count; i++) {
      const px = Math.round(baseX + sDX[i] * scale);
      const py = Math.round(baseY + sDY[i] * scale);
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
      const diff = (Math.abs(sR[i] - sd[so]) + Math.abs(sG[i] - sd[so + 1]) + Math.abs(sB[i] - sd[so + 2])) / 3;
      if (diff < matchTol) matches++;
      sum += diff < cap ? diff : cap;
    }
    const avgCost = sum / count;
    const regCost = avgCost + 0.06 * (Math.abs(dx) + Math.abs(dy)) + 32 * Math.abs(scale - 1);
    return { avgCost, matches, regCost };
  };

  // Step 1: pure translation baseline (scale = 1)
  const zero = evalTransform(0, 0, 1);
  let transDx = 0;
  let transDy = 0;
  let transBest = zero;
  if (maxShift > 0) {
    const coarseStep = maxShift >= 4 ? 2 : 1;
    for (let dy = -maxShift; dy <= maxShift; dy += coarseStep) {
      for (let dx = -maxShift; dx <= maxShift; dx += coarseStep) {
        if (dx === 0 && dy === 0) continue;
        const cur = evalTransform(dx, dy, 1);
        if (cur.regCost < transBest.regCost) {
          transBest = cur;
          transDx = dx;
          transDy = dy;
        }
      }
    }
    if (coarseStep > 1) {
      const sx0 = Math.max(-maxShift, transDx - coarseStep);
      const sx1 = Math.min(maxShift, transDx + coarseStep);
      const sy0 = Math.max(-maxShift, transDy - coarseStep);
      const sy1 = Math.min(maxShift, transDy + coarseStep);
      for (let dy = sy0; dy <= sy1; dy++) {
        for (let dx = sx0; dx <= sx1; dx++) {
          if (dx === transDx && dy === transDy) continue;
          const cur = evalTransform(dx, dy, 1);
          if (cur.regCost < transBest.regCost) {
            transBest = cur;
            transDx = dx;
            transDy = dy;
          }
        }
      }
    }
  }

  // Step 2: coarse scale + local shift search (only worth running on layers with span >= 16px)
  let bestScale = 1;
  let bestDx = transDx;
  let bestDy = transDy;
  let best = transBest;
  if (Math.max(lw, lh) >= 16 && maxScale > minScale) {
    const localR = Math.min(4, Math.max(2, Math.floor(maxShift / 2)));
    for (let s = minScale; s <= maxScale + 1e-6; s += coarseScaleStep) {
      const sc = Number(s.toFixed(4));
      if (Math.abs(sc - 1) < 1e-4) continue;
      for (let dy = transDy - localR; dy <= transDy + localR; dy += 2) {
        for (let dx = transDx - localR; dx <= transDx + localR; dx += 2) {
          const cur = evalTransform(dx, dy, sc);
          if (cur.regCost < best.regCost) {
            best = cur;
            bestScale = sc;
            bestDx = dx;
            bestDy = dy;
          }
        }
      }
    }
    // Step 3: fine scale + 1px shift refinement around the winning coarse scale
    if (bestScale !== 1) {
      const sLo = Math.max(minScale, bestScale - coarseScaleStep);
      const sHi = Math.min(maxScale, bestScale + coarseScaleStep);
      const cdx = bestDx;
      const cdy = bestDy;
      for (let s = sLo; s <= sHi + 1e-6; s += fineScaleStep) {
        const sc = Number(s.toFixed(4));
        for (let dy = cdy - 2; dy <= cdy + 2; dy++) {
          for (let dx = cdx - 2; dx <= cdx + 2; dx++) {
            const cur = evalTransform(dx, dy, sc);
            if (cur.regCost < best.regCost) {
              best = cur;
              bestScale = sc;
              bestDx = dx;
              bestDy = dy;
            }
          }
        }
      }
    }
  }

  // Decide whether scale change is truly warranted over pure translation
  const scaleEnoughMatches = best.matches >= minSamples && best.matches / count >= minMatchRatio;
  const scaleMeaningfulGain =
    bestScale !== 1 &&
    scaleEnoughMatches &&
    transBest.avgCost - best.avgCost > Math.max(1.2, transBest.avgCost * 0.06) &&
    best.matches >= transBest.matches * 0.96;

  if (scaleMeaningfulGain) {
    return { dx: bestDx, dy: bestDy, scale: bestScale, cx, cy, improved: true };
  }

  const transEnoughMatches = transBest.matches >= minSamples && transBest.matches / count >= minMatchRatio;
  const transMeaningfulGain = zero.avgCost - transBest.avgCost > Math.max(0.8, zero.avgCost * 0.03);
  if ((transDx !== 0 || transDy !== 0) && transEnoughMatches && transMeaningfulGain) {
    return { dx: transDx, dy: transDy, scale: 1, cx, cy, improved: true };
  }
  return { dx: 0, dy: 0, scale: 1, cx, cy, improved: false };
}

/**
 * Bilinearly resamples `layer` by isotropic `scale` about canvas pivot `(cx, cy)` and shifts by `(dx, dy)`.
 * Interpolates in premultiplied RGB space to avoid dark fringes along semi-transparent silhouettes.
 */
export function applyScaleToLayer(
  layer: RawImage,
  lx: number,
  ly: number,
  scale: number,
  cx: number,
  cy: number,
  dx = 0,
  dy = 0,
): TrimmedPiece {
  if (Math.abs(scale - 1) < 1e-4) {
    return { image: layer, x: Math.round(lx + dx), y: Math.round(ly + dy) };
  }
  const { width: lw, height: lh, data: ld } = layer;
  const newX0 = Math.floor(cx + dx + (lx - cx) * scale);
  const newY0 = Math.floor(cy + dy + (ly - cy) * scale);
  const newX1 = Math.ceil(cx + dx + (lx + lw - cx) * scale);
  const newY1 = Math.ceil(cy + dy + (ly + lh - cy) * scale);
  const nw = Math.max(1, newX1 - newX0);
  const nh = Math.max(1, newY1 - newY0);
  const out = createImage(nw, nh);
  const od = out.data;
  const invScale = 1 / scale;

  for (let y = 0; y < nh; y++) {
    const sy = (newY0 + y + 0.5 - (cy + dy)) * invScale + cy - ly - 0.5;
    const y0 = Math.floor(sy);
    const y1 = y0 + 1;
    const fy = sy - y0;
    const rowOut = y * nw;
    for (let x = 0; x < nw; x++) {
      const sx = (newX0 + x + 0.5 - (cx + dx)) * invScale + cx - lx - 0.5;
      const x0 = Math.floor(sx);
      const x1 = x0 + 1;
      const fx = sx - x0;

      let pr = 0;
      let pg = 0;
      let pb = 0;
      let pa = 0;
      const sample = (ix: number, iy: number, w: number) => {
        if (ix < 0 || ix >= lw || iy < 0 || iy >= lh || w <= 0) return;
        const o = (iy * lw + ix) * 4;
        const a = ld[o + 3] / 255;
        if (a <= 0) return;
        pr += ld[o] * a * w;
        pg += ld[o + 1] * a * w;
        pb += ld[o + 2] * a * w;
        pa += a * w;
      };
      sample(x0, y0, (1 - fx) * (1 - fy));
      sample(x1, y0, fx * (1 - fy));
      sample(x0, y1, (1 - fx) * fy);
      sample(x1, y1, fx * fy);

      if (pa > 1e-4) {
        const doff = (rowOut + x) * 4;
        const invA = 1 / pa;
        od[doff] = Math.max(0, Math.min(255, Math.round(pr * invA)));
        od[doff + 1] = Math.max(0, Math.min(255, Math.round(pg * invA)));
        od[doff + 2] = Math.max(0, Math.min(255, Math.round(pb * invA)));
        od[doff + 3] = Math.max(0, Math.min(255, Math.round(pa * 255)));
      }
    }
  }

  const trimmed = trimTransparent(out);
  if (!trimmed) return { image: layer, x: Math.round(lx + dx), y: Math.round(ly + dy) };
  return { image: trimmed.image, x: newX0 + trimmed.dx, y: newY0 + trimmed.dy };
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
): { informative: number; aWins: number; aWinErrSum: number; bWinErrSum: number } {
  const ax0 = Math.round(a.x);
  const ay0 = Math.round(a.y);
  const bx0 = Math.round(b.x);
  const by0 = Math.round(b.y);
  const x0 = Math.max(0, ax0, bx0);
  const y0 = Math.max(0, ay0, by0);
  const x1 = Math.min(source.width, ax0 + a.image.width, bx0 + b.image.width);
  const y1 = Math.min(source.height, ay0 + a.image.height, by0 + b.image.height);
  if (x1 <= x0 || y1 <= y0) return { informative: 0, aWins: 0, aWinErrSum: 0, bWinErrSum: 0 };

  let informative = 0;
  let aWins = 0;
  let aWinErrSum = 0;
  let bWinErrSum = 0;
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
      if (errA < errB) {
        aWins++;
        aWinErrSum += errA;
      } else {
        bWinErrSum += errB;
      }
    }
  }
  return { informative, aWins, aWinErrSum, bWinErrSum };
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

const ANATOMICAL_HARD_PAIRS: [RegExp, RegExp][] = [
  [
    /^back_hair(?:_low(?:_[lcr])?)?$/i,
    /^(neck|face|face_base|ear_[lr]|front_hair(?:_[lcr])?|hair_bangs|body|body_inner|collar|jacket_torso|skirt(?:_(?:waist|[lcr]|back))?|arm_[lr](?:_(?:upper|forearm|hand))?|leg_[lr](?:_(?:thigh|calf|foot))?|hair_side_[lr](?:_low)?|headwear|hair_ornament|chest_bow|waist_ornament|ahoge)$/i,
  ],
  [/^skirt_back$/i, /^(leg_[lr](?:_(?:thigh|calf|foot))?|skirt(?:_(?:waist|[lcr]))?)$/i],
  [/^neck$/i, /^(face|face_base|front_hair(?:_[lcr])?|hair_bangs|mouth|mouth_cavity|mouth_lip|nose_shadow|blush|brow_[lr]|eye_[lr](?:_\w+)?|headwear)$/i],
  [/^(face|face_base)$/i, /^(front_hair|hair_bangs|mouth|mouth_cavity|mouth_lip|nose_shadow|blush|brow_[lr]|eye_[lr](?:_\w+)?)$/i],
  [/^eye_l_sclera$/i, /^eye_l_(iris|highlight\w*|lashes\w*)$/i],
  [/^eye_r_sclera$/i, /^eye_r_(iris|highlight\w*|lashes\w*)$/i],
  [/^eye_l_iris$/i, /^eye_l_(highlight\w*|lashes\w*)$/i],
  [/^eye_r_iris$/i, /^eye_r_(highlight\w*|lashes\w*)$/i],
  [/^mouth_cavity$/i, /^mouth_lip$/i],
];

function hasAnatomicalPrior(lowerId: string, upperId: string): boolean {
  for (const [lo, hi] of ANATOMICAL_HARD_PAIRS) {
    if (lo.test(lowerId) && hi.test(upperId)) return true;
  }
  return false;
}

function variantAnchorBase(id: string): RegExp | null {
  if (/^eye_l_/i.test(id)) return /^eye_l(?:_(sclera|iris|highlight\w*|lashes\w*))?$/i;
  if (/^eye_r_/i.test(id)) return /^eye_r(?:_(sclera|iris|highlight\w*|lashes\w*))?$/i;
  if (/^mouth_/i.test(id)) return /^(mouth|mouth_lip|mouth_cavity)$/i;
  return null;
}

/**
 * Global Occlusion DAG solver for Live2D layer stacking order.
 * Replaces static hardcoded `z` tables with a globally consistent directed acyclic graph built from:
 * 1. Hard anatomical & clipping invariants (e.g. `eye_*_sclera < eye_*_iris < eye_*_highlight`, `clippingTarget < child`)
 * 2. All-pairs pixel-level overlap voting against the original illustration (`source`)
 * 3. Mutual-occlusion detection & deterministic minimum-feedback-arc cycle breaking
 * 4. Stable priority-queue topological sort preserving base `z` order whenever no occlusion evidence conflicts
 *
 * Mutates `layer.z` in place (only changing order where backed by evidence) and keeps dynamic expression variants
 * anchored right above their rest-pose feature while below any layer proven to occlude it (e.g. raised hand over mouth).
 */
export function solveOcclusionDag(
  layers: RestoreLayerInput[],
  source: RawImage,
  opts: OcclusionDagOptions = {},
): OcclusionDagResult {
  const alphaThreshold = opts.alphaThreshold ?? 190;
  const minLayerDiff = opts.minLayerDiff ?? 18;
  const minErrorMargin = opts.minErrorMargin ?? 10;
  const resScaleVotes = Math.round((source.width * source.height) / 40000);
  const minVotes = opts.minVotes ?? Math.max(28, resScaleVotes);
  const minWinRate = opts.minWinRate ?? 0.64;
  const minMutualVotes = opts.minMutualVotes ?? Math.max(24, resScaleVotes);

  const rest = layers
    .map((layer, origIdx) => ({ layer, origIdx, baseZ: layer.z }))
    .filter((x) => !isDynamicVariantId(x.layer.id));
  const variants = layers.filter((l) => isDynamicVariantId(l.id));
  const n = rest.length;
  if (n <= 1) {
    return { changed: {}, order: rest.map((r) => r.layer.id), edgeCount: 0, conflicts: [] };
  }

  interface Edge {
    from: number; // behind
    to: number; // in front
    weight: number;
    hard: boolean;
    aVotes: number;
    bVotes: number;
  }

  const byId = new Map<string, number>();
  rest.forEach((r, i) => byId.set(r.layer.id, i));
  const hardSet = new Set<string>();
  const edges: Edge[] = [];
  const conflicts: OcclusionConflict[] = [];

  const addHard = (from: number, to: number) => {
    if (from === to) return;
    const key = `${from}->${to}`;
    if (hardSet.has(key) || hardSet.has(`${to}->${from}`)) return;
    hardSet.add(key);
    edges.push({ from, to, weight: Infinity, hard: true, aVotes: 0, bVotes: 0 });
  };

  // 1. Hard anatomical & clipping constraints
  for (let i = 0; i < n; i++) {
    const a = rest[i].layer;
    if (a.clippingId) {
      const targetIdx = byId.get(a.clippingId);
      if (targetIdx !== undefined) addHard(targetIdx, i);
    }
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      if (hasAnatomicalPrior(a.id, rest[j].layer.id)) addHard(i, j);
    }
  }

  // 2. All-pairs occlusion evidence voting
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (hardSet.has(`${i}->${j}`) || hardSet.has(`${j}->${i}`)) continue;
      const a = rest[i].layer;
      const b = rest[j].layer;
      if (a.restore === false && b.restore === false) continue;
      // Non-normal blend layers (multiply/add) and clipped overlays don't replace pixels underneath
      if ((a.blendMode && a.blendMode !== 'normal') || (b.blendMode && b.blendMode !== 'normal')) continue;
      if (a.clippingId || b.clippingId) continue;

      const { informative, aWins, aWinErrSum, bWinErrSum } = compareLayerOverlap(
        a,
        b,
        source,
        alphaThreshold,
        minLayerDiff,
        minErrorMargin,
      );
      if (informative < minVotes) continue;
      const bWins = informative - aWins;
      const winRateA = aWins / informative;

      // Detect bidirectional / crossing occlusion (e.g. hair strand weaving in front of and behind a collar/arm)
      if (aWins >= minMutualVotes && bWins >= minMutualVotes && winRateA > 0.2 && winRateA < 0.8) {
        conflicts.push({ a: a.id, b: b.id, reason: 'mutual_overlap', aVotes: aWins, bVotes: bWins });
      }

      if (winRateA >= minWinRate) {
        const avgWinErr = aWinErrSum / Math.max(1, aWins);
        const flipsBase = rest[i].baseZ < rest[j].baseZ;
        if (!flipsBase || avgWinErr < 34) {
          edges.push({ from: j, to: i, weight: informative * (winRateA - 0.5) * 2, hard: false, aVotes: aWins, bVotes: bWins });
        }
      } else if (1 - winRateA >= minWinRate) {
        const avgWinErr = bWinErrSum / Math.max(1, bWins);
        const flipsBase = rest[j].baseZ < rest[i].baseZ;
        if (!flipsBase || avgWinErr < 34) {
          edges.push({ from: i, to: j, weight: informative * (0.5 - winRateA) * 2, hard: false, aVotes: aWins, bVotes: bWins });
        }
      }
    }
  }

  // 2.5. Rear-hair torso-to-neck closure: any hanging hair tip / twintail proven behind the torso
  // (body/collar/jacket_torso) — or behind an arm without draping over the front torso/neck — must also sit
  // strictly behind `neck` so Kahn's priority queue never sandwiches swaying rear hair between `neck` and `body`.
  const neckDagIdx = byId.get('neck');
  if (neckDagIdx !== undefined) {
    const REAR_TIP_RE = /^(?:hair_tip|twintail)_[lr](?:_low)?$/i;
    const TORSO_RE = /^(?:body|body_inner|collar|jacket_torso)$/i;
    const ARM_RE = /^arm_[lr](?:_(?:upper|forearm|hand))?$/i;
    const hasEdge = (u: number, v: number) => edges.some((e) => e.from === u && e.to === v);
    const torsoIndices = rest.map((r, idx) => (TORSO_RE.test(r.layer.id) ? idx : -1)).filter((idx) => idx >= 0);

    for (let i = 0; i < n; i++) {
      if (!REAR_TIP_RE.test(rest[i].layer.id)) continue;
      if (hardSet.has(`${i}->${neckDagIdx}`) || hardSet.has(`${neckDagIdx}->${i}`)) continue;
      if (hasEdge(i, neckDagIdx) || hasEdge(neckDagIdx, i)) continue;

      let maxBehindTorsoW = 0;
      let maxBehindArmW = 0;
      let inFrontOfTorso = false;
      for (const e of edges) {
        if (e.from === i && TORSO_RE.test(rest[e.to].layer.id)) {
          if (e.weight > maxBehindTorsoW) maxBehindTorsoW = e.weight;
        } else if (e.to === i && TORSO_RE.test(rest[e.from].layer.id)) {
          inFrontOfTorso = true;
        } else if (e.from === i && ARM_RE.test(rest[e.to].layer.id)) {
          if (e.weight > maxBehindArmW) maxBehindArmW = e.weight;
        }
      }

      if (maxBehindTorsoW > 0 && !inFrontOfTorso) {
        edges.push({ from: i, to: neckDagIdx, weight: maxBehindTorsoW, hard: false, aVotes: 0, bVotes: 0 });
      } else if (maxBehindArmW > 0 && !inFrontOfTorso) {
        // Guard against a front chest-draping lock passing behind a raised hand: only tuck behind neck/torso
        // when the hair tip does not visibly win pixels over torso or neck in `source`.
        let drapesOverFrontTorso = false;
        for (const tIdx of [...torsoIndices, neckDagIdx]) {
          const cmp = compareLayerOverlap(rest[i].layer, rest[tIdx].layer, source, alphaThreshold, minLayerDiff, minErrorMargin);
          if (cmp.informative >= 8 && cmp.aWins > cmp.informative - cmp.aWins) {
            drapesOverFrontTorso = true;
            break;
          }
        }
        if (!drapesOverFrontTorso) {
          edges.push({ from: i, to: neckDagIdx, weight: maxBehindArmW, hard: false, aVotes: 0, bVotes: 0 });
          for (const tIdx of torsoIndices) {
            if (!hasEdge(i, tIdx) && !hasEdge(tIdx, i) && !hardSet.has(`${i}->${tIdx}`) && !hardSet.has(`${tIdx}->${i}`)) {
              edges.push({ from: i, to: tIdx, weight: maxBehindArmW, hard: false, aVotes: 0, bVotes: 0 });
            }
          }
        }
      }
    }
  }

  // 3. Cycle detection & deterministic minimum-feedback-arc removal
  const findCycleEdgeIndices = (activeEdges: Edge[]): number[] | null => {
    const adj: { to: number; edgeIdx: number }[][] = Array.from({ length: n }, () => []);
    activeEdges.forEach((e, idx) => adj[e.from].push({ to: e.to, edgeIdx: idx }));
    const color = new Uint8Array(n); // 0=unvisited, 1=visiting, 2=done
    const parentNode = new Int32Array(n).fill(-1);
    const parentEdge = new Int32Array(n).fill(-1);

    const dfs = (u: number): number[] | null => {
      color[u] = 1;
      for (const { to: v, edgeIdx } of adj[u]) {
        if (color[v] === 1) {
          const cycle: number[] = [edgeIdx];
          let cur = u;
          while (cur !== v && cur !== -1) {
            if (parentEdge[cur] >= 0) cycle.push(parentEdge[cur]);
            cur = parentNode[cur];
          }
          return cycle;
        }
        if (color[v] === 0) {
          parentNode[v] = u;
          parentEdge[v] = edgeIdx;
          const found = dfs(v);
          if (found) return found;
        }
      }
      color[u] = 2;
      return null;
    };

    for (let i = 0; i < n; i++) {
      if (color[i] === 0) {
        const found = dfs(i);
        if (found) return found;
      }
    }
    return null;
  };

  let activeEdges = edges;
  for (let guard = 0; guard < edges.length; guard++) {
    const cycle = findCycleEdgeIndices(activeEdges);
    if (!cycle) break;
    // Drop the weakest soft edge in the cycle (fallback to weakest edge if all hard)
    let dropIdx = -1;
    let minW = Infinity;
    for (const ei of cycle) {
      const e = activeEdges[ei];
      if (!e.hard && e.weight < minW) {
        minW = e.weight;
        dropIdx = ei;
      }
    }
    if (dropIdx < 0) dropIdx = cycle[0];
    const dropped = activeEdges[dropIdx];
    conflicts.push({
      a: rest[dropped.to].layer.id,
      b: rest[dropped.from].layer.id,
      reason: 'cycle_broken',
      aVotes: dropped.aVotes,
      bVotes: dropped.bVotes,
    });
    activeEdges = activeEdges.filter((_, i) => i !== dropIdx);
  }

  // 4. Priority-queue Kahn's topological sort keyed by (baseZ, origIdx) so uncontested order stays 100% stable
  const inDeg = new Int32Array(n);
  const adj: number[][] = Array.from({ length: n }, () => []);
  for (const e of activeEdges) {
    adj[e.from].push(e.to);
    inDeg[e.to]++;
  }
  const available: number[] = [];
  for (let i = 0; i < n; i++) {
    if (inDeg[i] === 0) available.push(i);
  }
  const cmpRest = (a: number, b: number) => rest[a].baseZ - rest[b].baseZ || rest[a].origIdx - rest[b].origIdx;
  const topoIdx: number[] = [];
  while (available.length > 0) {
    available.sort(cmpRest);
    const u = available.shift()!;
    topoIdx.push(u);
    for (const v of adj[u]) {
      inDeg[v]--;
      if (inDeg[v] === 0) available.push(v);
    }
  }
  // Defensive fallback if any node remained
  if (topoIdx.length < n) {
    const seen = new Set(topoIdx);
    for (let i = 0; i < n; i++) if (!seen.has(i)) topoIdx.push(i);
  }

  const order = topoIdx.map((i) => rest[i].layer.id);
  const initialOrder = [...rest.keys()].sort(cmpRest).map((i) => rest[i].layer.id);
  const orderChanged = order.some((id, idx) => id !== initialOrder[idx]);
  const changed: Record<string, number> = {};

  if (orderChanged) {
    // Assign clean monotonic z values preserving natural spacing while guaranteeing strict topological order
    const newZById = new Map<string, number>();
    for (let pos = 0; pos < topoIdx.length; pos++) {
      const r = rest[topoIdx[pos]];
      const targetZ = Number(((pos + 1) * 1.0).toFixed(2));
      if (r.layer.z !== targetZ) {
        r.layer.z = targetZ;
      }
      if (order[pos] !== initialOrder[pos]) {
        changed[r.layer.id] = targetZ;
      }
      newZById.set(r.layer.id, targetZ);
    }
    // Anchor dynamic expression variants right above their base feature (and strictly below the next rest layer)
    for (const v of variants) {
      const baseRe = variantAnchorBase(v.id);
      if (!baseRe) continue;
      let maxBaseZ = -Infinity;
      for (const r of rest) {
        if (baseRe.test(r.layer.id) && r.layer.z > maxBaseZ) maxBaseZ = r.layer.z;
      }
      if (maxBaseZ > -Infinity) {
        const targetZ = Number((maxBaseZ + 0.15).toFixed(2));
        if (v.z !== targetZ) {
          v.z = targetZ;
          changed[v.id] = targetZ;
        }
      }
    }
  }

  return {
    changed,
    order,
    edgeCount: activeEdges.filter((e) => !e.hard).length,
    conflicts,
  };
}

const SKIP_SOURCE_RESTORE_PARTS = new Set(['blush']);

export interface HarmonicDeltaField {
  sample(x: number, y: number): [number, number, number];
}

/**
 * Solves a smooth coarse-grid RGB lighting/colour offset field anchored at seam boundary samples.
 * Initializes unanchored cells from the nearest seam anchor (preserving vertical/spatial shadow gradients
 * across long extended sleeves or hair) and applies Dirichlet-pinned harmonic smoothing so transitions are seamless.
 */
export function buildHarmonicDeltaField(
  width: number,
  height: number,
  samples: { db: number; dg: number; dr: number; x: number; y: number }[],
  maxShift = 48,
): HarmonicDeltaField | null {
  if (samples.length < 8 || width <= 0 || height <= 0) return null;
  const cell = Math.max(4, Math.ceil(Math.max(width, height) / 64));
  const gw = Math.max(1, Math.ceil(width / cell));
  const gh = Math.max(1, Math.ceil(height / cell));
  const n = gw * gh;

  const sumR = new Float32Array(n);
  const sumG = new Float32Array(n);
  const sumB = new Float32Array(n);
  const cnt = new Uint32Array(n);
  const clampS = (v: number) => (v < -maxShift ? -maxShift : v > maxShift ? maxShift : v);

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const cx = Math.max(0, Math.min(gw - 1, Math.floor(s.x / cell)));
    const cy = Math.max(0, Math.min(gh - 1, Math.floor(s.y / cell)));
    const idx = cy * gw + cx;
    sumR[idx] += clampS(s.dr);
    sumG[idx] += clampS(s.dg);
    sumB[idx] += clampS(s.db);
    cnt[idx]++;
  }

  const fR = new Float32Array(n);
  const fG = new Float32Array(n);
  const fB = new Float32Array(n);
  const fixed = new Uint8Array(n);
  const seen = new Uint8Array(n);
  const q = new Int32Array(n);
  let qh = 0;
  let qt = 0;

  for (let i = 0; i < n; i++) {
    if (cnt[i] > 0) {
      fR[i] = sumR[i] / cnt[i];
      fG[i] = sumG[i] / cnt[i];
      fB[i] = sumB[i] / cnt[i];
      fixed[i] = 1;
      seen[i] = 1;
      q[qt++] = i;
    }
  }
  if (qt === 0) return null;

  // Multi-source BFS Voronoi propagation so every extended cell inherits its nearest seam anchor's lighting
  while (qh < qt) {
    const cur = q[qh++];
    const cx = cur % gw;
    const cy = (cur / gw) | 0;
    const push = (nx: number, ny: number) => {
      const ni = ny * gw + nx;
      if (seen[ni]) return;
      seen[ni] = 1;
      fR[ni] = fR[cur];
      fG[ni] = fG[cur];
      fB[ni] = fB[cur];
      q[qt++] = ni;
    };
    if (cx > 0) push(cx - 1, cy);
    if (cx + 1 < gw) push(cx + 1, cy);
    if (cy > 0) push(cx, cy - 1);
    if (cy + 1 < gh) push(cx, cy + 1);
  }

  // Dirichlet-pinned harmonic smoothing removes Voronoi creases while preserving local seam gradients
  const iters = 16;
  for (let it = 0; it < iters; it++) {
    for (let y = 0; y < gh; y++) {
      const row = y * gw;
      for (let x = 0; x < gw; x++) {
        const idx = row + x;
        if (fixed[idx]) continue;
        let nr = 0;
        let ng = 0;
        let nb = 0;
        let deg = 0;
        if (x > 0) { nr += fR[idx - 1]; ng += fG[idx - 1]; nb += fB[idx - 1]; deg++; }
        if (x + 1 < gw) { nr += fR[idx + 1]; ng += fG[idx + 1]; nb += fB[idx + 1]; deg++; }
        if (y > 0) { nr += fR[idx - gw]; ng += fG[idx - gw]; nb += fB[idx - gw]; deg++; }
        if (y + 1 < gh) { nr += fR[idx + gw]; ng += fG[idx + gw]; nb += fB[idx + gw]; deg++; }
        if (deg > 0) {
          const inv = 1 / deg;
          fR[idx] = nr * inv;
          fG[idx] = ng * inv;
          fB[idx] = nb * inv;
        }
      }
    }
  }

  return {
    sample(x: number, y: number): [number, number, number] {
      const fx = Math.max(0, Math.min(gw - 1, (x + 0.5) / cell - 0.5));
      const fy = Math.max(0, Math.min(gh - 1, (y + 0.5) / cell - 0.5));
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const x1 = Math.min(gw - 1, x0 + 1);
      const y1 = Math.min(gh - 1, y0 + 1);
      const tx = fx - x0;
      const ty = fy - y0;
      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;
      const i00 = y0 * gw + x0;
      const i10 = y0 * gw + x1;
      const i01 = y1 * gw + x0;
      const i11 = y1 * gw + x1;
      return [
        fR[i00] * w00 + fR[i10] * w10 + fR[i01] * w01 + fR[i11] * w11,
        fG[i00] * w00 + fG[i10] * w10 + fG[i01] * w01 + fG[i11] * w11,
        fB[i00] * w00 + fB[i10] * w10 + fB[i01] * w01 + fB[i11] * w11,
      ];
    },
  };
}

/** Applies a local lighting/colour shift while protecting crisp dark ink lineart from positive washout. */
export function applyLightingDelta(
  r: number,
  g: number,
  b: number,
  dr: number,
  dg: number,
  db: number,
): [number, number, number] {
  const luma = 0.299 * r + 0.587 * g + 0.114 * b;
  const posScale = luma < 64 ? luma / 64 : 1;
  const er = dr > 0 ? dr * posScale : dr;
  const eg = dg > 0 ? dg * posScale : dg;
  const eb = db > 0 ? db * posScale : db;
  const clamp = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));
  return [clamp(r + er), clamp(g + eg), clamp(b + eb)];
}

/**
 * Builds a binary source-foreground mask in `source` coordinates.
 * Uses `foreground` when provided; otherwise flood-fills strictly border-connected near-pure-white (`>= 246`)
 * studio canvas padding so white reference margins never contaminate or bleach extended layers, while leaving
 * colored/full-bleed canvases intact.
 */
function buildRestoreSourceForeground(
  source: RawImage,
  foreground: SourceForegroundMask | null | undefined,
  sourceAlphaThreshold: number,
): Uint8Array {
  const { width: sw, height: sh, data: sd } = source;
  const total = sw * sh;
  const mask = new Uint8Array(total);
  if (foreground && foreground.width > 0 && foreground.height > 0) {
    const fgScaleX = foreground.width / Math.max(1, sw);
    const fgScaleY = foreground.height / Math.max(1, sh);
    for (let y = 0; y < sh; y++) {
      const fy = Math.min(foreground.height - 1, Math.floor(y * fgScaleY));
      const fRow = fy * foreground.width;
      const sRow = y * sw;
      for (let x = 0; x < sw; x++) {
        const sIdx = sRow + x;
        if (sd[sIdx * 4 + 3] < sourceAlphaThreshold) continue;
        const fx = Math.min(foreground.width - 1, Math.floor(x * fgScaleX));
        if (foreground.data[fRow + fx] > 0) mask[sIdx] = 1;
      }
    }
    return mask;
  }

  for (let i = 0; i < total; i++) {
    if (sd[i * 4 + 3] >= sourceAlphaThreshold) mask[i] = 1;
  }

  const isPureWhiteBg = (idx: number): boolean => {
    const o = idx * 4;
    if (sd[o + 3] < sourceAlphaThreshold) return true;
    return sd[o] >= 246 && sd[o + 1] >= 246 && sd[o + 2] >= 246;
  };
  const visited = new Uint8Array(total);
  const stack = new Int32Array(total);
  let sp = 0;
  const seed = (idx: number) => {
    if (visited[idx] || !isPureWhiteBg(idx)) return;
    visited[idx] = 1;
    mask[idx] = 0;
    stack[sp++] = idx;
  };
  for (let x = 0; x < sw; x++) {
    seed(x);
    seed((sh - 1) * sw + x);
  }
  for (let y = 1; y < sh - 1; y++) {
    seed(y * sw);
    seed(y * sw + (sw - 1));
  }
  while (sp > 0) {
    const idx = stack[--sp];
    const x = idx % sw;
    const y = (idx / sw) | 0;
    if (x > 0) seed(idx - 1);
    if (x + 1 < sw) seed(idx + 1);
    if (y > 0) seed(idx - sw);
    if (y + 1 < sh) seed(idx + sw);
  }
  return mask;
}

/**
 * Pixel-Preserving Source Restoration (Phase 1 core upgrade).
 * Walks rest-pose layers top-to-bottom by `z`, restoring 100% crisp original `source` RGB pixels wherever a layer
 * is visibly exposed inside the original character foreground (guarded by color agreement, source foreground mask,
 * and smooth anti-aliased edge ramp), while keeping AI-inpainted hidden and cropped-edge extended pixels intact
 * and harmonizing their local lighting/exposure seamlessly to `source`.
 * Re-runs WebGL2 alpha-bleed edge padding after restoration.
 */
export function restoreVisibleSourcePixels(
  layers: RestoreLayerInput[],
  source: RawImage,
  opts: RestoreSourceOptions = {},
): RestoreSourceStats {
  const minAlpha = opts.minAlpha ?? 16;
  const sourceAlphaThreshold = opts.sourceAlphaThreshold ?? 200;
  const fullMatchDiff = opts.fullMatchDiff ?? 42;
  const maxMatchDiff = opts.maxMatchDiff ?? 80;
  const strength = Math.max(0, Math.min(1, opts.strength ?? 1));
  const matchOccludedTone = opts.matchOccludedTone ?? true;
  const maxToneShift = opts.maxToneShift ?? 18;

  const { width: sw, height: sh, data: sd } = source;
  const srcFg = buildRestoreSourceForeground(source, opts.foreground, sourceAlphaThreshold);
  const occludedCov = new Float32Array(sw * sh); // 0 = visible, 1 = completely covered by higher-z layers
  const borderGuard = Math.max(3, Math.min(6, Math.round(Math.min(sw, sh) * 0.004)));
  const seamFeather = Math.max(14, Math.min(32, Math.round(Math.min(sw, sh) * 0.02)));
  const seamSpan = borderGuard + seamFeather;

  const topDown = layers
    .map((layer, idx) => ({ layer, idx }))
    .filter(({ layer }) => !isDynamicVariantId(layer.id))
    .sort((a, b) => b.layer.z - a.layer.z || b.idx - a.idx);

  let layersProcessed = 0;
  let restoredPixels = 0;
  let toneMatchedPixels = 0;

  const clampByte = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));

  for (const { layer } of topDown) {
    const isBlend = layer.blendMode !== undefined && layer.blendMode !== 'normal';
    const isClipped = layer.clippingId !== undefined;
    const ox = Math.round(layer.x);
    const oy = Math.round(layer.y);
    const { width: lw, height: lh, data: ld } = layer.image;

    const shouldRestore =
      layer.restore !== false &&
      !isBlend &&
      !SKIP_SOURCE_RESTORE_PARTS.has(layer.id) &&
      strength > 0;

    // Protect `face` / `face_base` from stamping moving facial overlays (`eye_*`, `brow_*`, `mouth*`) and
    // 1–4px anti-aliased hair-edge outlines (`front_hair*`, `hair_side_*`, `headwear`) back onto clean porcelain skin.
    const isFaceBase = /^(face|face_base)$/i.test(layer.id);
    const faceFeatureGuards: Box[] = [];
    let hairRimMask: Uint8Array | null = null;
    if (isFaceBase) {
      const featureGroups: [RegExp, number][] = [
        [/^(mouth|mouth_lip|mouth_closed|mouth_lip_upper|mouth_lip_lower)$/i, 6],
        [/^eye_l(?:_(?:sclera|iris|pupil|lashes(?:_upper|_lower)?))?$/i, 4],
        [/^eye_r(?:_(?:sclera|iris|pupil|lashes(?:_upper|_lower)?))?$/i, 4],
        [/^brow_l$/i, 4],
        [/^brow_r$/i, 4],
      ];
      for (const [re, pad] of featureGroups) {
        let gx0 = Infinity;
        let gy0 = Infinity;
        let gx1 = -Infinity;
        let gy1 = -Infinity;
        for (const l of topDown) {
          if (!re.test(l.layer.id)) continue;
          gx0 = Math.min(gx0, Math.floor(l.layer.x) - pad);
          gy0 = Math.min(gy0, Math.floor(l.layer.y) - pad);
          gx1 = Math.max(gx1, Math.ceil(l.layer.x + l.layer.image.width) + pad);
          gy1 = Math.max(gy1, Math.ceil(l.layer.y + l.layer.image.height) + pad);
        }
        if (gx1 > gx0 && gy1 > gy0) {
          faceFeatureGuards.push({ x: gx0, y: gy0, w: gx1 - gx0, h: gy1 - gy0 });
        }
      }

      // Build a 4px-dilated local mask of overlying hair/headwear layers so anti-aliased hair fringes never trace onto `face`
      const hairLayers = topDown.filter(
        (l) => l.layer.z > layer.z && /^(front_hair(?:_[lcr])?|hair_bangs|hair_side_[lr](?:_low)?|headwear)$/i.test(l.layer.id),
      );
      if (hairLayers.length > 0 && lw > 0 && lh > 0) {
        const rawHair = new Uint8Array(lw * lh);
        let anyHair = false;
        for (const hl of hairLayers) {
          const hox = Math.round(hl.layer.x) - ox;
          const hoy = Math.round(hl.layer.y) - oy;
          const hw = hl.layer.image.width;
          const hh = hl.layer.image.height;
          const hd = hl.layer.image.data;
          const x0 = Math.max(0, hox);
          const y0 = Math.max(0, hoy);
          const x1 = Math.min(lw, hox + hw);
          const y1 = Math.min(lh, hoy + hh);
          for (let y = y0; y < y1; y++) {
            const hy = y - hoy;
            const dRow = y * lw;
            const hRow = hy * hw;
            for (let x = x0; x < x1; x++) {
              if (hd[(hRow + (x - hox)) * 4 + 3] >= 16) {
                rawHair[dRow + x] = 1;
                anyHair = true;
              }
            }
          }
        }
        if (anyHair) {
          // Separable 4px dilation over face's local bbox
          const r = 4;
          const horiz = new Uint8Array(lw * lh);
          for (let y = 0; y < lh; y++) {
            const row = y * lw;
            let sum = 0;
            for (let x = 0; x < Math.min(lw, r + 1); x++) sum += rawHair[row + x];
            for (let x = 0; x < lw; x++) {
              if (sum > 0) horiz[row + x] = 1;
              if (x - r >= 0) sum -= rawHair[row + x - r];
              if (x + r + 1 < lw) sum += rawHair[row + x + r + 1];
            }
          }
          hairRimMask = new Uint8Array(lw * lh);
          for (let x = 0; x < lw; x++) {
            let sum = 0;
            for (let y = 0; y < Math.min(lh, r + 1); y++) sum += horiz[y * lw + x];
            for (let y = 0; y < lh; y++) {
              if (sum > 0) hairRimMask[y * lw + x] = 1;
              if (y - r >= 0) sum -= horiz[(y - r) * lw + x];
              if (y + r + 1 < lh) sum += horiz[(y + r + 1) * lw + x];
            }
          }
        }
      }
    }

    if (shouldRestore) {
      // Detect genuine out-of-source extension regions (e.g. regenerated arm/sleeve completing a cropped edge)
      // so we exclude bilinear white-padding border halos, feather restoration smoothly, and match local seam lighting.
      let extDist: Uint16Array | null = null;
      let extDeltaField: HarmonicDeltaField | null = null;
      if (lw > 0 && lh > 0) {
        const lTotal = lw * lh;
        const extMask = new Uint8Array(lTotal);
        let extCount = 0;
        let inFgCount = 0;
        for (let y = 0; y < lh; y++) {
          const sy = oy + y;
          const lRow = y * lw;
          const sRow = sy * sw;
          for (let x = 0; x < lw; x++) {
            const idx = lRow + x;
            if (ld[idx * 4 + 3] < minAlpha) continue;
            const sx = ox + x;
            const inBounds = sx >= 0 && sx < sw && sy >= 0 && sy < sh;
            if (inBounds && srcFg[sRow + sx]) {
              inFgCount++;
            } else {
              extMask[idx] = 1;
              extCount++;
            }
          }
        }
        if (extCount >= 24 && inFgCount >= 24) {
          // Identify interior extension pixels (at least 3px inside the layer silhouette, not 1-2px outer rim wobble)
          const extSeeds: number[] = [];
          for (let y = 2; y < lh - 2; y++) {
            const row = y * lw;
            for (let x = 2; x < lw - 2; x++) {
              const idx = row + x;
              if (!extMask[idx]) continue;
              if (
                ld[(idx - 2) * 4 + 3] >= minAlpha &&
                ld[(idx + 2) * 4 + 3] >= minAlpha &&
                ld[(idx - 2 * lw) * 4 + 3] >= minAlpha &&
                ld[(idx + 2 * lw) * 4 + 3] >= minAlpha &&
                extMask[idx - 1] &&
                extMask[idx + 1] &&
                extMask[idx - lw] &&
                extMask[idx + lw]
              ) {
                extSeeds.push(idx);
              }
            }
          }
          if (extSeeds.length >= 16) {
            // Flood-fill connected extension components inside `extMask` so the extension's top/bottom edges are included
            const dist = new Uint16Array(lTotal);
            dist.fill(0xffff);
            const q = new Int32Array(lTotal);
            let qh = 0;
            let qt = 0;
            for (let i = 0; i < extSeeds.length; i++) {
              const s = extSeeds[i];
              if (dist[s] === 0) continue;
              dist[s] = 0;
              q[qt++] = s;
            }
            while (qh < qt) {
              const cur = q[qh++];
              const cx = cur % lw;
              const cy = (cur / lw) | 0;
              const pushExt = (ni: number) => {
                if (!extMask[ni] || dist[ni] === 0) return;
                dist[ni] = 0;
                q[qt++] = ni;
              };
              if (cx > 0) pushExt(cur - 1);
              if (cx + 1 < lw) pushExt(cur + 1);
              if (cy > 0) pushExt(cur - lw);
              if (cy + 1 < lh) pushExt(cur + lw);
            }
            // Bounded multi-source BFS inward from the extension region into the layer's source-foreground interior
            const maxBfs = seamSpan + 12;
            qh = 0;
            while (qh < qt) {
              const cur = q[qh++];
              const d = dist[cur];
              if (d >= maxBfs) continue;
              const cx = cur % lw;
              const cy = (cur / lw) | 0;
              const nd = d + 1;
              const pushIn = (ni: number) => {
                if (dist[ni] <= nd || ld[ni * 4 + 3] < minAlpha) return;
                dist[ni] = nd;
                q[qt++] = ni;
              };
              if (cx > 0) pushIn(cur - 1);
              if (cx + 1 < lw) pushIn(cur + 1);
              if (cy > 0) pushIn(cur - lw);
              if (cy + 1 < lh) pushIn(cur + lw);
            }
            extDist = dist;

            // Sample clean source-vs-AI deltas right inside the uncontaminated anchor band along the cut seam
            const anchorSamples: { db: number; dg: number; dr: number; x: number; y: number }[] = [];
            const anchorLo = borderGuard + 1;
            const anchorHi = borderGuard + 12;
            for (let y = 0; y < lh; y++) {
              const sy = oy + y;
              if (sy < 0 || sy >= sh) continue;
              const lRow = y * lw;
              const sRow = sy * sw;
              for (let x = 0; x < lw; x++) {
                const lIdx = lRow + x;
                const d = dist[lIdx];
                if (d < anchorLo || d > anchorHi) continue;
                const lo = lIdx * 4;
                if (ld[lo + 3] < 192) continue;
                const sx = ox + x;
                if (sx < 0 || sx >= sw) continue;
                const sIdx = sRow + sx;
                if (!srcFg[sIdx] || occludedCov[sIdx] > 0.35) continue;
                const so = sIdx * 4;
                if (sd[so + 3] < sourceAlphaThreshold) continue;
                const dr = sd[so] - ld[lo];
                const dg = sd[so + 1] - ld[lo + 1];
                const db = sd[so + 2] - ld[lo + 2];
                const diff = (Math.abs(dr) + Math.abs(dg) + Math.abs(db)) / 3;
                if (diff <= maxMatchDiff) {
                  anchorSamples.push({ db, dg, dr, x, y });
                }
              }
            }
            extDeltaField = buildHarmonicDeltaField(lw, lh, anchorSamples, 48);
          }
        }
      }

      // Pass 1: estimate per-layer exposure/color-temperature delta strictly from cleanly visible source-foreground pixels
      let sumDR = 0;
      let sumDG = 0;
      let sumDB = 0;
      let toneSamples = 0;
      if (matchOccludedTone) {
        for (let y = 0; y < lh; y++) {
          const sy = oy + y;
          if (sy < 0 || sy >= sh) continue;
          const lRow = y * lw;
          const sRow = sy * sw;
          for (let x = 0; x < lw; x++) {
            const sx = ox + x;
            if (sx < 0 || sx >= sw) continue;
            const lIdx = lRow + x;
            if (extDist && extDist[lIdx] <= borderGuard) continue;
            const lo = lIdx * 4;
            if (ld[lo + 3] < 192) continue;
            const sIdx = sRow + sx;
            if (!srcFg[sIdx] || occludedCov[sIdx] > 0.35) continue;
            const so = sIdx * 4;
            if (sd[so + 3] < sourceAlphaThreshold) continue;
            const dr = sd[so] - ld[lo];
            const dg = sd[so + 1] - ld[lo + 1];
            const db = sd[so + 2] - ld[lo + 2];
            const diff = (Math.abs(dr) + Math.abs(dg) + Math.abs(db)) / 3;
            if (diff <= maxMatchDiff) {
              sumDR += dr;
              sumDG += dg;
              sumDB += db;
              toneSamples++;
            }
          }
        }
      }
      const hasToneShift = matchOccludedTone && toneSamples >= 24;
      const clampShift = (v: number) => Math.max(-maxToneShift, Math.min(maxToneShift, v));
      const dR = hasToneShift ? clampShift((sumDR / toneSamples) * 0.7) : 0;
      const dG = hasToneShift ? clampShift((sumDG / toneSamples) * 0.7) : 0;
      const dB = hasToneShift ? clampShift((sumDB / toneSamples) * 0.7) : 0;
      const toneSignificant = hasToneShift && (Math.abs(dR) >= 1 || Math.abs(dG) >= 1 || Math.abs(dB) >= 1);

      // Build a 5px-dilated local rim mask of ALL higher-Z layers already accumulated in `occludedCov`
      // so dark outlines / cast-shadow fringes of overlying skirts, sleeves, hair, or collars never stamp onto
      // smooth underlying layers (`leg_*`, `body`, `face`, `neck`).
      let occluderRimMask: Uint8Array | null = null;
      if (lw > 0 && lh > 0) {
        const rawOcc = new Uint8Array(lw * lh);
        let anyOcc = false;
        for (let y = 0; y < lh; y++) {
          const sy = oy + y;
          if (sy < 0 || sy >= sh) continue;
          const lRow = y * lw;
          const sRow = sy * sw;
          for (let x = 0; x < lw; x++) {
            const sx = ox + x;
            if (sx < 0 || sx >= sw) continue;
            if (occludedCov[sRow + sx] >= 0.35) {
              rawOcc[lRow + x] = 1;
              anyOcc = true;
            }
          }
        }
        if (anyOcc) {
          const r = 5;
          const horiz = new Uint8Array(lw * lh);
          for (let y = 0; y < lh; y++) {
            const row = y * lw;
            let sum = 0;
            for (let x = 0; x < Math.min(lw, r + 1); x++) sum += rawOcc[row + x];
            for (let x = 0; x < lw; x++) {
              if (sum > 0) horiz[row + x] = 1;
              if (x - r >= 0) sum -= rawOcc[row + x - r];
              if (x + r + 1 < lw) sum += rawOcc[row + x + r + 1];
            }
          }
          occluderRimMask = new Uint8Array(lw * lh);
          for (let x = 0; x < lw; x++) {
            let sum = 0;
            for (let y = 0; y < Math.min(lh, r + 1); y++) sum += horiz[y * lw + x];
            for (let y = 0; y < lh; y++) {
              if (sum > 0) occluderRimMask[y * lw + x] = 1;
              if (y - r >= 0) sum -= horiz[(y - r) * lw + x];
              if (y + r + 1 < lh) sum += horiz[(y + r + 1) * lw + x];
            }
          }
        }
      }

      // Pass 2: restore crisp visible source RGB inside source foreground and harmonize occluded/extended AI pixels
      let touched = false;
      const effFullDiff = isFaceBase ? Math.min(fullMatchDiff, 22) : fullMatchDiff;
      const effMaxDiff = isFaceBase ? Math.min(maxMatchDiff, 38) : maxMatchDiff;
      const isSkinUnderLayer = isFaceBase || /^(?:leg_[lr](?:_\w+)?|neck|body|body_inner)$/i.test(layer.id);
      const alphaSpan = Math.max(1, 192 - minAlpha);
      for (let y = 0; y < lh; y++) {
        const sy = oy + y;
        const lRow = y * lw;
        const sRow = sy * sw;
        for (let x = 0; x < lw; x++) {
          const lIdx = lRow + x;
          const lo = lIdx * 4;
          const la = ld[lo + 3];
          if (la < minAlpha) continue;
          const sx = ox + x;
          const inBounds = sx >= 0 && sx < sw && sy >= 0 && sy < sh;
          const sIdx = inBounds ? sRow + sx : -1;
          const inSrcFg = inBounds && srcFg[sIdx] === 1;
          const vis = inSrcFg ? Math.max(0, 1 - occludedCov[sIdx]) : 0;

          const dExt = extDist ? extDist[lIdx] : 0xffff;
          let baseR = ld[lo];
          let baseG = ld[lo + 1];
          let baseB = ld[lo + 2];
          let hasLocalTone = false;
          if (extDeltaField && dExt < seamSpan) {
            const [ldr, ldg, ldb] = extDeltaField.sample(x, y);
            [baseR, baseG, baseB] = applyLightingDelta(ld[lo], ld[lo + 1], ld[lo + 2], ldr, ldg, ldb);
            hasLocalTone = true;
          } else if (toneSignificant) {
            baseR = clampByte(ld[lo] + dR);
            baseG = clampByte(ld[lo + 1] + dG);
            baseB = clampByte(ld[lo + 2] + dB);
          }

          let wSeam = 1;
          if (dExt <= borderGuard) {
            wSeam = 0;
          } else if (dExt < seamSpan) {
            const u = (dExt - borderGuard) / seamFeather;
            wSeam = 0.5 - 0.5 * Math.cos(Math.PI * u);
          }

          let restored = false;
          let inFaceFeatureGuard = false;
          if (faceFeatureGuards.length > 0) {
            for (const g of faceFeatureGuards) {
              if (sx >= g.x && sx <= g.x + g.w && sy >= g.y && sy <= g.y + g.h) {
                inFaceFeatureGuard = true;
                break;
              }
            }
          }
          if (inSrcFg && vis > 0.02 && wSeam > 0.005 && !inFaceFeatureGuard) {
            const so = sIdx * 4;
            if (sd[so + 3] >= sourceAlphaThreshold) {
              const diff = (Math.abs(ld[lo] - sd[so]) + Math.abs(ld[lo + 1] - sd[so + 1]) + Math.abs(ld[lo + 2] - sd[so + 2])) / 3;
              // Along the 4–5px rim of overlying hair, skirt hem, or sleeves, reject high-contrast dark outlines
              // so overlying layer contours never stamp onto smooth skin or cloth underneath.
              const onHairRim = !!(hairRimMask && hairRimMask[lIdx]);
              const onOccluderRim = !!(occluderRimMask && occluderRimMask[lIdx]);
              const localMaxDiff = onHairRim
                ? Math.min(effMaxDiff, 16)
                : onOccluderRim
                  ? Math.min(effMaxDiff, isSkinUnderLayer ? 15 : 22)
                  : effMaxDiff;
              if (diff < localMaxDiff) {
                const localFull = Math.min(effFullDiff, localMaxDiff * 0.65);
                const wColor = diff <= localFull ? 1 : (localMaxDiff - diff) / Math.max(1, localMaxDiff - localFull);
                // Ramp alpha weight across anti-aliased edges [minAlpha..192] so edge pixels never pick up background halo
                const wAlpha = la >= 192 ? 1 : (la - minAlpha) / alphaSpan;
                const w = vis * wColor * wAlpha * strength * wSeam;
                if (w > 0.01) {
                  ld[lo] = clampByte(baseR * (1 - w) + sd[so] * w);
                  ld[lo + 1] = clampByte(baseG * (1 - w) + sd[so + 1] * w);
                  ld[lo + 2] = clampByte(baseB * (1 - w) + sd[so + 2] * w);
                  restoredPixels++;
                  restored = true;
                  touched = true;
                }
              }
            }
          }
          if (!restored && (hasLocalTone || toneSignificant)) {
            ld[lo] = baseR;
            ld[lo + 1] = baseG;
            ld[lo + 2] = baseB;
            toneMatchedPixels++;
            touched = true;
          }
        }
      }

      if (touched) {
        padAlphaEdges(layer.image, 4, Math.min(24, minAlpha));
        layersProcessed++;
      }
    }

    // Update front-to-back coverage for all layers below this one
    if (!isBlend && !isClipped && !SKIP_SOURCE_RESTORE_PARTS.has(layer.id)) {
      for (let y = 0; y < lh; y++) {
        const sy = oy + y;
        if (sy < 0 || sy >= sh) continue;
        const lRow = y * lw;
        const sRow = sy * sw;
        for (let x = 0; x < lw; x++) {
          const sx = ox + x;
          if (sx < 0 || sx >= sw) continue;
          const la = ld[(lRow + x) * 4 + 3];
          if (la < minAlpha) continue;
          const sIdx = sRow + sx;
          const a = la / 255;
          occludedCov[sIdx] = occludedCov[sIdx] + (1 - occludedCov[sIdx]) * a;
        }
      }
    }
  }

  return { layersProcessed, restoredPixels, toneMatchedPixels };
}

/**
 * Static Composite Auto-QA: flattens all rest-pose layers (respecting `z`, `blendMode`, and `clippingId`)
 * and compares the reconstructed character against `source`, reporting foreground PSNR, mean L1, silhouette IoU,
 * hole ratio, overflow ratio, and per-layer visible reconstruction diagnostics.
 */
export function evaluateCompositeQA(
  layers: RestoreLayerInput[],
  source: RawImage,
  opts: { foreground?: SourceForegroundMask | null; matchTolerance?: number } = {},
): CompositeQAReport {
  const { width: sw, height: sh, data: sd } = source;
  const fg = opts.foreground;
  const matchTol = opts.matchTolerance ?? 36;
  const comp = createImage(sw, sh);
  const cd = comp.data;

  const restSorted = layers
    .map((layer, idx) => ({ layer, idx }))
    .filter(({ layer }) => !isDynamicVariantId(layer.id))
    .sort((a, b) => a.layer.z - b.layer.z || a.idx - b.idx)
    .map((x) => x.layer);

  const byId = new Map(restSorted.map((l) => [l.id, l]));

  // Track which layer owns the top visible pixel at each canvas coordinate for per-layer visible QA
  const topOwner = new Int32Array(sw * sh).fill(-1);

  for (let li = 0; li < restSorted.length; li++) {
    const layer = restSorted[li];
    const ox = Math.round(layer.x);
    const oy = Math.round(layer.y);
    const { width: lw, height: lh, data: ld } = layer.image;
    const mode = layer.blendMode ?? 'normal';
    const clipBase = layer.clippingId ? byId.get(layer.clippingId) : undefined;
    const bx0 = clipBase ? Math.round(clipBase.x) : 0;
    const by0 = clipBase ? Math.round(clipBase.y) : 0;
    const bw = clipBase ? clipBase.image.width : 0;
    const bh = clipBase ? clipBase.image.height : 0;
    const bd = clipBase?.image.data;

    for (let y = 0; y < lh; y++) {
      const sy = oy + y;
      if (sy < 0 || sy >= sh) continue;
      const lRow = y * lw;
      const sRow = sy * sw;
      for (let x = 0; x < lw; x++) {
        const sx = ox + x;
        if (sx < 0 || sx >= sw) continue;
        const lo = (lRow + x) * 4;
        let sa = ld[lo + 3] / 255;
        if (sa <= 0) continue;
        if (clipBase && bd) {
          const cx = sx - bx0;
          const cy = sy - by0;
          if (cx < 0 || cy < 0 || cx >= bw || cy >= bh) continue;
          const ba = bd[(cy * bw + cx) * 4 + 3] / 255;
          if (ba <= 0) continue;
          sa *= ba;
        }
        const di = (sRow + sx) * 4;
        const da = cd[di + 3] / 255;
        if (mode === 'multiply') {
          if (da <= 0) continue;
          cd[di] = Math.round(cd[di] * (1 - sa) + ((ld[lo] * cd[di]) / 255) * sa);
          cd[di + 1] = Math.round(cd[di + 1] * (1 - sa) + ((ld[lo + 1] * cd[di + 1]) / 255) * sa);
          cd[di + 2] = Math.round(cd[di + 2] * (1 - sa) + ((ld[lo + 2] * cd[di + 2]) / 255) * sa);
        } else if (mode === 'add') {
          const outA = Math.min(1, sa + da * (1 - sa));
          const denom = Math.max(1e-6, outA);
          cd[di] = Math.min(255, Math.round((cd[di] * da + ld[lo] * sa) / denom));
          cd[di + 1] = Math.min(255, Math.round((cd[di + 1] * da + ld[lo + 1] * sa) / denom));
          cd[di + 2] = Math.min(255, Math.round((cd[di + 2] * da + ld[lo + 2] * sa) / denom));
          cd[di + 3] = Math.round(outA * 255);
        } else {
          const outA = sa + da * (1 - sa);
          if (outA <= 0) continue;
          const inv = 1 / outA;
          cd[di] = Math.round((ld[lo] * sa + cd[di] * da * (1 - sa)) * inv);
          cd[di + 1] = Math.round((ld[lo + 1] * sa + cd[di + 1] * da * (1 - sa)) * inv);
          cd[di + 2] = Math.round((ld[lo + 2] * sa + cd[di + 2] * da * (1 - sa)) * inv);
          cd[di + 3] = Math.round(outA * 255);
          if (sa >= 0.5) topOwner[sRow + sx] = li;
        }
      }
    }
  }

  const fgScaleX = fg ? fg.width / Math.max(1, sw) : 1;
  const fgScaleY = fg ? fg.height / Math.max(1, sh) : 1;
  const isSrcFg = (x: number, y: number): boolean => {
    if (fg) {
      const fx = Math.min(fg.width - 1, Math.max(0, Math.floor(x * fgScaleX)));
      const fy = Math.min(fg.height - 1, Math.max(0, Math.floor(y * fgScaleY)));
      return fg.data[fy * fg.width + fx] > 0;
    }
    const o = (y * sw + x) * 4;
    if (sd[o + 3] < 128) return false;
    // Treat pure near-white canvas background as non-foreground only when source is opaque everywhere
    return true;
  };

  // Detect if source is an opaque white-padded reference canvas (when no explicit foreground mask is provided)
  let opaqueWhiteBg = false;
  if (!fg) {
    const corners = [0, sw - 1, (sh - 1) * sw, (sh - 1) * sw + (sw - 1)];
    opaqueWhiteBg = corners.every((idx) => {
      const o = idx * 4;
      return sd[o + 3] >= 250 && sd[o] >= 248 && sd[o + 1] >= 248 && sd[o + 2] >= 248;
    });
  }
  const inSourceFg = (x: number, y: number): boolean => {
    if (!isSrcFg(x, y)) return false;
    if (!opaqueWhiteBg) return true;
    const o = (y * sw + x) * 4;
    return !(sd[o] >= 250 && sd[o + 1] >= 250 && sd[o + 2] >= 250);
  };

  let srcFgCount = 0;
  let compFgCount = 0;
  let interCount = 0;
  let holeCount = 0;
  let overflowCount = 0;
  let l1Sum = 0;
  let mseSum = 0;
  let evalPixels = 0;

  const layerVisCount = new Int32Array(restSorted.length);
  const layerL1Sum = new Float64Array(restSorted.length);
  const layerConflict = new Int32Array(restSorted.length);
  const layerFgOk = new Int32Array(restSorted.length);
  const layerRgbOk = new Int32Array(restSorted.length);

  for (let y = 0; y < sh; y++) {
    const row = y * sw;
    for (let x = 0; x < sw; x++) {
      const idx = row + x;
      const o = idx * 4;
      const sFg = inSourceFg(x, y);
      const cFg = cd[o + 3] >= 128;
      if (sFg) {
        srcFgCount++;
        if (cFg) {
          interCount++;
          const dr = Math.abs(cd[o] - sd[o]);
          const dg = Math.abs(cd[o + 1] - sd[o + 1]);
          const db = Math.abs(cd[o + 2] - sd[o + 2]);
          l1Sum += (dr + dg + db) / 3;
          mseSum += (dr * dr + dg * dg + db * db) / 3;
          evalPixels++;
        } else {
          holeCount++;
        }
      }
      if (cFg) {
        compFgCount++;
        if (!sFg) overflowCount++;
      }
      const owner = topOwner[idx];
      if (owner >= 0) {
        layerVisCount[owner]++;
        if (sFg) {
          layerFgOk[owner]++;
          const dr = Math.abs(cd[o] - sd[o]);
          const dg = Math.abs(cd[o + 1] - sd[o + 1]);
          const db = Math.abs(cd[o + 2] - sd[o + 2]);
          const diff = (dr + dg + db) / 3;
          layerL1Sum[owner] += diff;
          if (diff < matchTol) layerRgbOk[owner]++;
          else if (diff > 55) layerConflict[owner]++;
        } else {
          layerConflict[owner]++;
        }
      }
    }
  }

  const unionCount = srcFgCount + compFgCount - interCount;
  const fgIoU = unionCount > 0 ? interCount / unionCount : 1;
  const holeRatio = srcFgCount > 0 ? holeCount / srcFgCount : 0;
  const overflowRatio = compFgCount > 0 ? overflowCount / compFgCount : 0;
  const meanL1 = evalPixels > 0 ? l1Sum / evalPixels : 0;
  const mse = evalPixels > 0 ? mseSum / evalPixels : 0;
  const psnr = mse <= 1e-4 ? 60 : Math.min(60, 10 * Math.log10((255 * 255) / mse));

  const perLayer: Record<string, LayerQAMetrics> = {};
  const flaggedLayers: string[] = [];
  for (let i = 0; i < restSorted.length; i++) {
    const id = restSorted[i].id;
    const vis = layerVisCount[i];
    const fgOverlap = vis > 0 ? layerFgOk[i] / vis : 1;
    const rgbMatch = vis > 0 ? layerRgbOk[i] / vis : 1;
    const l1 = layerFgOk[i] > 0 ? layerL1Sum[i] / layerFgOk[i] : 0;
    const conflictRatio = vis > 0 ? layerConflict[i] / vis : 0;
    perLayer[id] = {
      fgOverlap: Number(fgOverlap.toFixed(4)),
      rgbMatch: Number(rgbMatch.toFixed(4)),
      meanL1: Number(l1.toFixed(2)),
      visiblePixels: vis,
      conflictRatio: Number(conflictRatio.toFixed(4)),
    };
    if (
      vis >= 64 &&
      !SKIP_DRIFT_WARN_PARTS.has(id) &&
      (fgOverlap < 0.55 || (conflictRatio > 0.45 && l1 > 42))
    ) {
      flaggedLayers.push(id);
    }
  }

  const passed = fgIoU >= 0.85 && holeRatio <= 0.1 && meanL1 <= 18 && flaggedLayers.length === 0;
  return {
    psnr: Number(psnr.toFixed(2)),
    meanL1: Number(meanL1.toFixed(2)),
    fgIoU: Number(fgIoU.toFixed(4)),
    holeRatio: Number(holeRatio.toFixed(4)),
    overflowRatio: Number(overflowRatio.toFixed(4)),
    passed,
    perLayer,
    flaggedLayers,
  };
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
 * Removes disconnected hallucinated blobs from tiny static facial overlays (`nose_shadow`, `mouth_lip`, `mouth`)
 * that strongly contradict the original `source` illustration while at least one source-matching component exists.
 * For `nose_shadow`, also clears isolated saturated dark-red smudges hallucinated over clean pale skin.
 */
function pruneSourceContradictingComponents(
  img: RawImage,
  lx: number,
  ly: number,
  source: RawImage,
  guardRedOnPaleSkin: boolean,
): void {
  const { width: w, height: h, data: d } = img;
  const { width: sw, height: sh, data: sd } = source;
  const ox = Math.round(lx);
  const oy = Math.round(ly);
  const total = w * h;
  if (total < 4) return;

  if (guardRedOnPaleSkin) {
    for (let y = 0; y < h; y++) {
      const sy = oy + y;
      if (sy < 0 || sy >= sh) continue;
      for (let x = 0; x < w; x++) {
        const sx = ox + x;
        if (sx < 0 || sx >= sw) continue;
        const o = (y * w + x) * 4;
        if (d[o + 3] < 16) continue;
        const so = (sy * sw + sx) * 4;
        if (sd[so + 3] < 200) continue;
        const sr = sd[so];
        const sg = sd[so + 1];
        const sb = sd[so + 2];
        const sLuma = 0.299 * sr + 0.587 * sg + 0.114 * sb;
        const lr = d[o];
        const lg = d[o + 1];
        const lb = d[o + 2];
        const lLuma = 0.299 * lr + 0.587 * lg + 0.114 * lb;
        const diff = (Math.abs(lr - sr) + Math.abs(lg - sg) + Math.abs(lb - sb)) / 3;
        if (sLuma >= 170 && lLuma < sLuma - 45 && diff > 72 && lr - Math.max(lg, lb) >= 24) {
          d[o + 3] = 0;
        }
      }
    }
  }

  const labels = new Int32Array(total);
  const stack = new Int32Array(total);
  interface CompStats {
    id: number;
    meanDiff: number;
    samples: number;
  }
  const comps: CompStats[] = [];
  let nextId = 0;

  for (let start = 0; start < total; start++) {
    if (d[start * 4 + 3] < 16 || labels[start] !== 0) continue;
    const id = ++nextId;
    let sp = 0;
    stack[sp++] = start;
    labels[start] = id;
    let diffSum = 0;
    let samples = 0;

    while (sp > 0) {
      const p = stack[--sp];
      const x = p % w;
      const y = (p / w) | 0;
      const sx = ox + x;
      const sy = oy + y;
      if (sx >= 0 && sx < sw && sy >= 0 && sy < sh) {
        const po = p * 4;
        const so = (sy * sw + sx) * 4;
        if (sd[so + 3] >= 200) {
          diffSum += (Math.abs(d[po] - sd[so]) + Math.abs(d[po + 1] - sd[so + 1]) + Math.abs(d[po + 2] - sd[so + 2])) / 3;
          samples++;
        }
      }
      const y0 = y > 0 ? y - 1 : 0;
      const y1 = y < h - 1 ? y + 1 : h - 1;
      const x0 = x > 0 ? x - 1 : 0;
      const x1 = x < w - 1 ? x + 1 : w - 1;
      for (let yy = y0; yy <= y1; yy++) {
        const row = yy * w;
        for (let xx = x0; xx <= x1; xx++) {
          const q = row + xx;
          if (d[q * 4 + 3] >= 16 && labels[q] === 0) {
            labels[q] = id;
            stack[sp++] = q;
          }
        }
      }
    }
    comps.push({ id, meanDiff: samples > 0 ? diffSum / samples : 0, samples });
  }

  if (comps.length <= 1) return;
  const hasGoodComp = comps.some((c) => c.samples >= 6 && c.meanDiff <= 52);
  if (!hasGoodComp) return;

  const badIds = new Set<number>();
  for (const c of comps) {
    if (c.samples >= 6 && c.meanDiff >= 75) badIds.add(c.id);
  }
  if (badIds.size === 0) return;

  for (let i = 0; i < total; i++) {
    if (badIds.has(labels[i])) d[i * 4 + 3] = 0;
  }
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
  ctx: { face?: Box; foreground?: SourceForegroundMask | null; source?: RawImage; noiseAlpha?: number; align?: boolean | number; scaleAlign?: boolean } = {},
): TrimmedPiece | null {
  const noiseAlpha = ctx.noiseAlpha ?? DEFAULT_ALPHA;
  if (SINGLE_MASS_PARTS.has(id)) {
    dropStrayNoise(img, { alphaThreshold: noiseAlpha, minArea: 64, minRatio: 0.004, mode: 'small' });
  } else if (TINY_PARTS.has(id)) {
    dropStrayNoise(img, { alphaThreshold: Math.min(noiseAlpha, 16), minArea: 3, minRatio: 0, mode: 'small' });
  } else {
    dropStrayNoise(img, { alphaThreshold: noiseAlpha, minArea: 24, minRatio: 0.001, mode: 'small' });
  }

  let curImg = img;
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
      const wide = recoverDriftedLayerOffset(curImg, px, py, ctx.source, { foreground: ctx.foreground });
      if (wide.improved) {
        px += wide.dx;
        py += wide.dy;
        recoveredWide = true;
      }
    }
    const isSmall = TINY_PARTS.has(id) || id.startsWith('eye_') || id.startsWith('brow_');
    const maxShift = typeof ctx.align === 'number' ? ctx.align : recoveredWide ? 4 : isSmall ? 6 : SKIP_SCALE_ALIGN_PARTS.has(id) ? 6 : 12;
    const useScale = ctx.scaleAlign !== false && !TINY_PARTS.has(id) && !SKIP_SCALE_ALIGN_PARTS.has(id) && Math.max(curImg.width, curImg.height) >= 24;
    if (useScale) {
      const fit = alignLayerScaleAndTranslate(curImg, px, py, ctx.source, {
        alphaThreshold: 180,
        foreground: ctx.foreground,
        maxShift,
        minSamples: 24,
      });
      if (fit.improved) {
        if (Math.abs(fit.scale - 1) >= 1e-4) {
          const scaled = applyScaleToLayer(curImg, px, py, fit.scale, fit.cx, fit.cy, fit.dx, fit.dy);
          curImg = scaled.image;
          px = scaled.x;
          py = scaled.y;
        } else {
          px += fit.dx;
          py += fit.dy;
        }
      }
    } else if (!recoveredWide) {
      const shift = alignLayerToSource(curImg, px, py, ctx.source, {
        alphaThreshold: TINY_PARTS.has(id) ? 64 : 180,
        foreground: ctx.foreground,
        maxShift,
        minSamples: TINY_PARTS.has(id) ? 6 : 24,
      });
      if (shift.improved) {
        px += shift.dx;
        py += shift.dy;
      }
    }
  }

  if (ctx.source && (id === 'nose_shadow' || id === 'mouth_lip' || id === 'mouth')) {
    pruneSourceContradictingComponents(curImg, px, py, ctx.source, id === 'nose_shadow');
  }

  if (ctx.source && SOURCE_RGB_PARTS.has(id)) {
    // Guard nose RGB transfer against stamping stray non-skin hair/bang pixels onto the nose shadow
    transferSourceRgb(curImg, px, py, ctx.source, { maxDiff: 68 });
  }

  if (id === 'back_hair' && ctx.face) {
    shrinkBackHairCrown(curImg, px, py, ctx.face);
  }

  if ((id === 'front_hair' || id === 'headwear') && ctx.source && ctx.face) {
    carveFrontHairFaceHole(curImg, px, py, ctx.source, ctx.face, id === 'headwear' ? { minAreaRatio: 0.03 } : undefined);
  }

  const trimmed = trimTransparent(curImg);
  if (!trimmed) return null;
  const minRim = TINY_PARTS.has(id) ? 12 : noiseAlpha;
  let finalImg = trimmed.image;
  if (!isSoftTranslucentPart({ id })) {
    finalImg = decontaminateAlphaEdges(finalImg, { minRimAlpha: minRim }).image;
  }
  padAlphaEdges(finalImg, 4, minRim);
  return { image: finalImg, x: px + trimmed.dx, y: py + trimmed.dy };
}

/**
 * Strips an accidentally opaque flat backdrop (e.g. solid white `#FFFFFF` when an image model ignores
 * "transparent PNG" on close-ups such as `eye_iris`, `eye_lashes`, or `brow`) via border flood-fill with
 * soft 1px anti-aliased edge feathering. Leaves genuinely transparent PNGs untouched.
 */
export function stripOpaqueFlatBackdrop(
  img: RawImage,
  tolerance = 28,
  opts: { stripEnclosedHoles?: boolean } = {},
): boolean {
  const { width: w, height: h, data } = img;
  if (w < 4 || h < 4) return false;

  const borderR: number[] = [];
  const borderG: number[] = [];
  const borderB: number[] = [];
  let borderTotal = 0;
  let borderOpaque = 0;
  const sampleBorder = (x: number, y: number) => {
    borderTotal++;
    const o = (y * w + x) * 4;
    if (data[o + 3] >= 240) {
      borderOpaque++;
      borderR.push(data[o]);
      borderG.push(data[o + 1]);
      borderB.push(data[o + 2]);
    }
  };
  const stepX = Math.max(1, Math.floor(w / 64));
  const stepY = Math.max(1, Math.floor(h / 64));
  for (let x = 0; x < w; x += stepX) {
    sampleBorder(x, 0);
    sampleBorder(x, h - 1);
  }
  for (let y = stepY; y < h - 1; y += stepY) {
    sampleBorder(0, y);
    sampleBorder(w - 1, y);
  }
  // Only trigger when virtually the entire border is opaque and flat-colored (or a bimodal neutral fake PNG checkerboard)
  if (borderTotal === 0 || borderOpaque / borderTotal < 0.92) return false;
  const sortedR = [...borderR].sort((a, b) => a - b);
  const sortedG = [...borderG].sort((a, b) => a - b);
  const sortedB = [...borderB].sort((a, b) => a - b);
  const mid = sortedR.length >> 1;
  const bgR = sortedR[mid];
  const bgG = sortedG[mid];
  const bgB = sortedB[mid];

  let bgLike = 0;
  for (let i = 0; i < borderR.length; i++) {
    const diff = (Math.abs(borderR[i] - bgR) + Math.abs(borderG[i] - bgG) + Math.abs(borderB[i] - bgB)) / 3;
    if (diff <= tolerance) bgLike++;
  }

  let palette: [number, number, number][] | null = null;
  if (bgLike / borderR.length >= 0.88) {
    palette = [[bgR, bgG, bgB]];
  } else {
    // Check for a baked fake PNG checkerboard (two bright neutral gray/white tones covering >= 88% of the border)
    const neutralLumas: number[] = [];
    for (let i = 0; i < borderR.length; i++) {
      const r = borderR[i];
      const g = borderG[i];
      const b = borderB[i];
      const spread = Math.max(r, g, b) - Math.min(r, g, b);
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      if (spread <= 18 && luma >= 140) neutralLumas.push(luma);
    }
    if (neutralLumas.length / borderR.length >= 0.88) {
      neutralLumas.sort((a, b) => a - b);
      const lo = Math.round(neutralLumas[Math.floor(neutralLumas.length * 0.2)]);
      const hi = Math.round(neutralLumas[Math.floor(neutralLumas.length * 0.8)]);
      if (hi - lo >= 16) {
        let twoTone = 0;
        for (let i = 0; i < borderR.length; i++) {
          const r = borderR[i];
          const g = borderG[i];
          const b = borderB[i];
          const dLo = (Math.abs(r - lo) + Math.abs(g - lo) + Math.abs(b - lo)) / 3;
          const dHi = (Math.abs(r - hi) + Math.abs(g - hi) + Math.abs(b - hi)) / 3;
          if (Math.min(dLo, dHi) <= tolerance) twoTone++;
        }
        if (twoTone / borderR.length >= 0.88) {
          palette = [
            [lo, lo, lo],
            [hi, hi, hi],
          ];
        }
      }
    }
  }
  if (!palette) return false;

  const minPaletteDiff = (r: number, g: number, b: number): number => {
    let best = Infinity;
    for (let k = 0; k < palette!.length; k++) {
      const p = palette![k];
      const d = (Math.abs(r - p[0]) + Math.abs(g - p[1]) + Math.abs(b - p[2])) / 3;
      if (d < best) best = d;
    }
    return best;
  };

  const total = w * h;
  const visited = new Uint8Array(total);
  const stack = new Int32Array(total);
  let sp = 0;
  const isBg = (idx: number, tol: number): boolean => {
    const o = idx * 4;
    if (data[o + 3] < 24) return true;
    return minPaletteDiff(data[o], data[o + 1], data[o + 2]) <= tol;
  };
  const push = (idx: number) => {
    if (visited[idx] || !isBg(idx, tolerance)) return;
    visited[idx] = 1;
    stack[sp++] = idx;
  };
  for (let x = 0; x < w; x++) {
    push(x);
    push((h - 1) * w + x);
  }
  for (let y = 1; y < h - 1; y++) {
    push(y * w);
    push(y * w + (w - 1));
  }

  let removed = 0;
  while (sp > 0) {
    const idx = stack[--sp];
    removed++;
    const x = idx % w;
    const y = (idx / w) | 0;
    if (x > 0) push(idx - 1);
    if (x < w - 1) push(idx + 1);
    if (y > 0) push(idx - w);
    if (y < h - 1) push(idx + w);
  }

  if (removed < total * 0.25) return false;

  // Optionally also clear trapped interior pockets matching the exact stripped backdrop palette
  // (e.g. a pure-white mouth opening enclosed inside a closed `mouth_lip` ring when the model painted on white).
  if (opts.stripEnclosedHoles) {
    const holeTol = Math.max(10, Math.round(tolerance * 0.65));
    for (let i = 0; i < total; i++) {
      if (visited[i]) continue;
      const o = i * 4;
      if (data[o + 3] < 24) continue;
      if (minPaletteDiff(data[o], data[o + 1], data[o + 2]) <= holeTol) {
        visited[i] = 1;
      }
    }
  }

  // Clear flood-filled backdrop and gently feather 1px anti-aliased fringe pixels adjacent to it
  const softTol = tolerance * 1.9;
  for (let i = 0; i < total; i++) {
    if (visited[i]) {
      const o = i * 4;
      data[o] = 0;
      data[o + 1] = 0;
      data[o + 2] = 0;
      data[o + 3] = 0;
    }
  }
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      if (visited[idx]) continue;
      if (!visited[idx - 1] && !visited[idx + 1] && !visited[idx - w] && !visited[idx + w]) continue;
      const o = idx * 4;
      if (data[o + 3] < 24) continue;
      const diff = minPaletteDiff(data[o], data[o + 1], data[o + 2]);
      if (diff < softTol) {
        const t = Math.max(0, Math.min(1, (diff - tolerance * 0.6) / Math.max(1, softTol - tolerance * 0.6)));
        data[o + 3] = Math.round(data[o + 3] * t);
      }
    }
  }
  return true;
}

export interface EyeIrisRecoveryResult {
  parts: Part[];
  recoveredSides: ('l' | 'r')[];
  snappedSides: ('l' | 'r')[];
}

/**
 * Guarantees that every open-eye eyeball (`eye_l_sclera` / `eye_r_sclera`) has a visible, properly aligned
 * iris layer (`eye_l_iris` / `eye_r_iris`) inside it, preventing "pure white eyeball" (翻白眼) failures when
 * an AI generator outputs a blank, washed-out, or drifted `eye_iris` layer that gets clipped invisible by
 * the sclera stencil mask:
 *  1. Leaves healthy irises untouched.
 *  2. Snaps drifted irises back into their matching sclera using source RGB agreement.
 *  3. If an iris is missing, empty, or blank/white-only, extracts the real iris & pupil losslessly from
 *     `source` inside the sclera silhouette (excluding upper lash rim).
 */
export function ensureEyeIrisesInSclera(parts: Part[], source: RawImage): EyeIrisRecoveryResult {
  const { width: sw, height: sh, data: sd } = source;
  const nextParts = [...parts];
  const recoveredSides: ('l' | 'r')[] = [];
  const snappedSides: ('l' | 'r')[] = [];

  for (const side of ['l', 'r'] as const) {
    const scleraIdx = nextParts.findIndex((p) => p.id === `eye_${side}_sclera`);
    if (scleraIdx < 0) continue;
    const sclera = nextParts[scleraIdx];
    const sclW = sclera.image.width;
    const sclH = sclera.image.height;
    const sclOx = Math.round(sclera.x);
    const sclOy = Math.round(sclera.y);
    if (sclW < 4 || sclH < 4) continue;

    // Precompute sclera opaque centroid & median bright RGB
    let sclOpaque = 0;
    let sclSumX = 0;
    let sclSumY = 0;
    const sclData = sclera.image.data;
    for (let y = 0; y < sclH; y++) {
      const row = y * sclW;
      for (let x = 0; x < sclW; x++) {
        if (sclData[(row + x) * 4 + 3] >= 64) {
          sclOpaque++;
          sclSumX += sclOx + x;
          sclSumY += sclOy + y;
        }
      }
    }
    if (sclOpaque < 16) continue;
    const sclCx = sclSumX / sclOpaque;
    const sclCy = sclSumY / sclOpaque;

    const irisId = `eye_${side}_iris`;
    const irisIdx = nextParts.findIndex((p) => p.id === irisId);
    const iris = irisIdx >= 0 ? nextParts[irisIdx] : null;

    const measureOverlap = (part: Part, dx = 0, dy = 0) => {
      const iw = part.image.width;
      const ih = part.image.height;
      const idata = part.image.data;
      const ox = Math.round(part.x) + dx;
      const oy = Math.round(part.y) + dy;
      let opaque = 0;
      let sumX = 0;
      let sumY = 0;
      let insideSclera = 0;
      let coloredInside = 0;
      let srcErrSum = 0;
      for (let y = 0; y < ih; y++) {
        const gy = oy + y;
        const row = y * iw;
        for (let x = 0; x < iw; x++) {
          const io = (row + x) * 4;
          if (idata[io + 3] < 64) continue;
          opaque++;
          const gx = ox + x;
          sumX += gx;
          sumY += gy;
          const sx = gx - sclOx;
          const sy = gy - sclOy;
          if (sx < 0 || sx >= sclW || sy < 0 || sy >= sclH) continue;
          const so = (sy * sclW + sx) * 4;
          if (sclData[so + 3] < 64) continue;
          insideSclera++;
          const sclDiff =
            (Math.abs(idata[io] - sclData[so]) +
              Math.abs(idata[io + 1] - sclData[so + 1]) +
              Math.abs(idata[io + 2] - sclData[so + 2])) /
            3;
          if (sclDiff >= 18) coloredInside++;
          if (gx >= 0 && gx < sw && gy >= 0 && gy < sh) {
            const srcO = (gy * sw + gx) * 4;
            const e =
              (Math.abs(idata[io] - sd[srcO]) +
                Math.abs(idata[io + 1] - sd[srcO + 1]) +
                Math.abs(idata[io + 2] - sd[srcO + 2])) /
              3;
            srcErrSum += Math.min(60, e);
          }
        }
      }
      return {
        avgSrcErr: insideSclera > 0 ? srcErrSum / insideSclera : 999,
        coloredInside,
        cx: opaque > 0 ? sumX / opaque : sclCx,
        cy: opaque > 0 ? sumY / opaque : sclCy,
        insideSclera,
        opaque,
      };
    };

    if (iris) {
      const m = measureOverlap(iris, 0, 0);
      const healthy =
        m.insideSclera >= Math.max(10, m.opaque * 0.25) &&
        m.coloredInside >= Math.max(8, m.insideSclera * 0.16);
      if (healthy) continue;

      // Try snapping a drifted iris back into the sclera silhouette
      if (m.opaque >= 12) {
        const baseDx = Math.round(sclCx - m.cx);
        const baseDy = Math.round(sclCy - m.cy);
        let bestDx = baseDx;
        let bestDy = baseDy;
        let bestScore = Infinity;
        let bestMeas = measureOverlap(iris, baseDx, baseDy);
        const searchR = Math.min(8, Math.max(4, Math.round(Math.min(sclW, sclH) * 0.2)));
        for (let ddy = -searchR; ddy <= searchR; ddy += 2) {
          for (let ddx = -searchR; ddx <= searchR; ddx += 2) {
            const dx = baseDx + ddx;
            const dy = baseDy + ddy;
            const cur = measureOverlap(iris, dx, dy);
            if (cur.insideSclera < Math.max(10, m.opaque * 0.25)) continue;
            if (cur.coloredInside < Math.max(8, cur.insideSclera * 0.16)) continue;
            const score = cur.avgSrcErr + 0.15 * (Math.abs(ddx) + Math.abs(ddy));
            if (score < bestScore) {
              bestScore = score;
              bestDx = dx;
              bestDy = dy;
              bestMeas = cur;
            }
          }
        }
        if (
          bestMeas.insideSclera >= Math.max(10, m.opaque * 0.25) &&
          bestMeas.coloredInside >= Math.max(8, bestMeas.insideSclera * 0.16)
        ) {
          nextParts[irisIdx] = {
            ...iris,
            clippingId: sclera.id,
            x: iris.x + bestDx,
            y: iris.y + bestDy,
            z: Math.max(iris.z, Number((sclera.z + 0.1).toFixed(2))),
          };
          snappedSides.push(side);
          continue;
        }
      }
    }

    // Fallback: extract real iris & pupil losslessly from `source` inside the sclera mask
    const lashParts = nextParts.filter((p) =>
      p.id === `eye_${side}_lashes` ||
      p.id === `eye_${side}_lashes_upper` ||
      p.id === `eye_${side}_lashes_lower`,
    );
    const isLashPixel = (gx: number, gy: number): boolean => {
      for (const lp of lashParts) {
        const lx = gx - Math.round(lp.x);
        const ly = gy - Math.round(lp.y);
        if (lx >= 0 && lx < lp.image.width && ly >= 0 && ly < lp.image.height) {
          if (lp.image.data[(ly * lp.image.width + lx) * 4 + 3] >= 150) return true;
        }
      }
      return false;
    };
    let lashMinY = Infinity;
    let lashMaxY = -Infinity;
    for (const lp of lashParts) {
      const lw = lp.image.width;
      const lh = lp.image.height;
      const ld = lp.image.data;
      const loy = Math.round(lp.y);
      for (let y = 0; y < lh; y++) {
        for (let x = 0; x < lw; x++) {
          if (ld[(y * lw + x) * 4 + 3] < 150) continue;
          const gy = loy + y;
          if (gy < lashMinY) lashMinY = gy;
          if (gy > lashMaxY) lashMaxY = gy;
        }
      }
    }
    const hasLashSpan = lashMaxY > lashMinY + 4;

    // Estimate clean sclera white reference from the brightest 25% of source pixels inside sclera
    const samples: { b: number; g: number; luma: number; r: number }[] = [];
    for (let y = 0; y < sclH; y++) {
      const gy = sclOy + y;
      if (gy < 0 || gy >= sh) continue;
      if (hasLashSpan && (gy < lashMinY || gy > lashMaxY)) continue;
      for (let x = 0; x < sclW; x++) {
        if (sclData[(y * sclW + x) * 4 + 3] < 96) continue;
        const gx = sclOx + x;
        if (gx < 0 || gx >= sw) continue;
        if (isLashPixel(gx, gy)) continue;
        const srcO = (gy * sw + gx) * 4;
        if (sd[srcO + 3] < 160) continue;
        const r = sd[srcO];
        const g = sd[srcO + 1];
        const b = sd[srcO + 2];
        samples.push({ b, g, luma: 0.299 * r + 0.587 * g + 0.114 * b, r });
      }
    }
    if (samples.length < 16) continue;
    samples.sort((a, b) => b.luma - a.luma);
    const topN = Math.max(4, Math.floor(samples.length * 0.25));
    let wr = 0;
    let wg = 0;
    let wb = 0;
    for (let i = 0; i < topN; i++) {
      wr += samples[i].r;
      wg += samples[i].g;
      wb += samples[i].b;
    }
    wr /= topN;
    wg /= topN;
    wb /= topN;
    const wLuma = 0.299 * wr + 0.587 * wg + 0.114 * wb;

    const diffMap = new Float32Array(sclW * sclH);
    let maxDiff = 0;
    for (let y = 0; y < sclH; y++) {
      const gy = sclOy + y;
      if (gy < 0 || gy >= sh) continue;
      if (hasLashSpan && (gy < lashMinY || gy > lashMaxY)) continue;
      const row = y * sclW;
      for (let x = 0; x < sclW; x++) {
        if (sclData[(row + x) * 4 + 3] < 64) continue;
        const gx = sclOx + x;
        if (gx < 0 || gx >= sw) continue;
        // Exclude both upper and lower lash strokes anywhere along the eyeball
        if (isLashPixel(gx, gy)) continue;
        const srcO = (gy * sw + gx) * 4;
        if (sd[srcO + 3] < 160) continue;
        const r = sd[srcO];
        const g = sd[srcO + 1];
        const b = sd[srcO + 2];
        const cDiff = (Math.abs(r - wr) + Math.abs(g - wg) + Math.abs(b - wb)) / 3;
        const lDrop = Math.max(0, wLuma - (0.299 * r + 0.587 * g + 0.114 * b));
        const score = Math.max(cDiff, lDrop);
        diffMap[row + x] = score;
        if (score > maxDiff) maxDiff = score;
      }
    }
    if (maxDiff < 24) continue;

    const thr = Math.max(20, Math.min(38, maxDiff * 0.34));
    const softLo = thr * 0.65;
    const outImg = createImage(sclW, sclH);
    let extractedPx = 0;
    for (let y = 0; y < sclH; y++) {
      const gy = sclOy + y;
      if (gy < 0 || gy >= sh) continue;
      const row = y * sclW;
      for (let x = 0; x < sclW; x++) {
        const s = diffMap[row + x];
        if (s <= softLo) continue;
        const gx = sclOx + x;
        if (gx < 0 || gx >= sw) continue;
        const t = Math.max(0, Math.min(1, (s - softLo) / Math.max(1, thr - softLo)));
        const sa = sclData[(row + x) * 4 + 3];
        const a = Math.round(sa * t);
        if (a < 24) continue;
        const srcO = (gy * sw + gx) * 4;
        const o = (row + x) * 4;
        outImg.data[o] = sd[srcO];
        outImg.data[o + 1] = sd[srcO + 1];
        outImg.data[o + 2] = sd[srcO + 2];
        outImg.data[o + 3] = a;
        if (a >= 128) extractedPx++;
      }
    }
    if (extractedPx < 8) continue;

    // Keep only the single coherent central iris disc (never disconnected eyelid/cheek rim strips along sclera borders)
    dropStrayNoise(outImg, { alphaThreshold: 24, mode: 'largest' });
    const trimmed = trimTransparent(outImg);
    if (!trimmed) continue;
    padAlphaEdges(trimmed.image, 4, 16);

    const sideLabel = side === 'l' ? 'L' : 'R';
    const sideZh = side === 'l' ? '左' : '右';
    const recoveredPart: Part = {
      clippingId: sclera.id,
      group: 'face',
      head: true,
      id: irisId,
      image: trimmed.image,
      name: `${sideLabel} eye iris`,
      nameZh: `${sideZh}眼 虹膜`,
      x: sclOx + trimmed.dx,
      y: sclOy + trimmed.dy,
      z: Number((sclera.z + 0.1).toFixed(2)),
    };
    if (irisIdx >= 0) nextParts[irisIdx] = recoveredPart;
    else nextParts.push(recoveredPart);
    recoveredSides.push(side);
  }

  return { parts: nextParts, recoveredSides, snappedSides };
}

export interface EyeScleraAlignResult {
  parts: Part[];
  alignedSides: ('l' | 'r')[];
}

/**
 * Aligns each open-eye eyeball (`eye_{l,r}_sclera`, which cannot use direct RGB registration because
 * the iris sits over its center in `source`) against its already source-aligned peer layers (`eye_{l,r}_lashes`,
 * `eye_{l,r}_iris`) and the surrounding `source` eye socket. Eliminates vertical/horizontal detachment
 * where lashes align to `source` while sclera lags behind and opens a skin gap or protruding white bar.
 */
export function alignEyeScleraToPeers(parts: Part[], source: RawImage): EyeScleraAlignResult {
  const { width: sw, height: sh, data: sd } = source;
  const nextParts = [...parts];
  const alignedSides: ('l' | 'r')[] = [];

  for (const side of ['l', 'r'] as const) {
    const scleraIdx = nextParts.findIndex((p) => p.id === `eye_${side}_sclera`);
    if (scleraIdx < 0) continue;
    const sclera = nextParts[scleraIdx];
    const sclW = sclera.image.width;
    const sclH = sclera.image.height;
    const sclOx = Math.round(sclera.x);
    const sclOy = Math.round(sclera.y);
    if (sclW < 6 || sclH < 6) continue;

    const lashParts = nextParts.filter(
      (p) =>
        p.id === `eye_${side}_lashes` ||
        p.id === `eye_${side}_lashes_upper` ||
        p.id === `eye_${side}_lashes_lower`,
    );
    const iris = nextParts.find((p) => p.id === `eye_${side}_iris`) ?? null;
    if (lashParts.length === 0 && !iris) continue;

    // Determine whether `iris` is genuinely source-aligned (so we should keep sclera centered around it)
    let irisPts: { x: number; y: number }[] = [];
    if (iris) {
      const iw = iris.image.width;
      const ih = iris.image.height;
      const idata = iris.image.data;
      const iox = Math.round(iris.x);
      const ioy = Math.round(iris.y);
      const iStep = Math.max(1, Math.floor(Math.sqrt((iw * ih) / 160)));
      let iTotal = 0;
      let iMatched = 0;
      const pts: { x: number; y: number }[] = [];
      for (let y = 0; y < ih; y += iStep) {
        const gy = ioy + y;
        if (gy < 0 || gy >= sh) continue;
        for (let x = 0; x < iw; x += iStep) {
          const io = (y * iw + x) * 4;
          if (idata[io + 3] < 128) continue;
          const gx = iox + x;
          if (gx < 0 || gx >= sw) continue;
          iTotal++;
          pts.push({ x: gx, y: gy });
          const so = (gy * sw + gx) * 4;
          const diff =
            (Math.abs(idata[io] - sd[so]) + Math.abs(idata[io + 1] - sd[so + 1]) + Math.abs(idata[io + 2] - sd[so + 2])) / 3;
          if (diff < 42) iMatched++;
        }
      }
      if (iTotal >= 10 && iMatched / iTotal >= 0.4) {
        irisPts = pts;
      }
    }

    // Compute lash-framed eye socket bounds (and helper to check lash strokes)
    let lMinX = Infinity;
    let lMaxX = -Infinity;
    let lMinY = Infinity;
    let lMaxY = -Infinity;
    let lashPx = 0;
    for (const lp of lashParts) {
      const lw = lp.image.width;
      const lh = lp.image.height;
      const ld = lp.image.data;
      const lox = Math.round(lp.x);
      const loy = Math.round(lp.y);
      for (let y = 0; y < lh; y++) {
        for (let x = 0; x < lw; x++) {
          if (ld[(y * lw + x) * 4 + 3] < 128) continue;
          lashPx++;
          const gx = lox + x;
          const gy = loy + y;
          if (gx < lMinX) lMinX = gx;
          if (gx > lMaxX) lMaxX = gx;
          if (gy < lMinY) lMinY = gy;
          if (gy > lMaxY) lMaxY = gy;
        }
      }
    }
    const hasLashBox = lashPx >= 12 && lMaxX > lMinX && lMaxY > lMinY;
    if (!hasLashBox && irisPts.length === 0) continue;

    // Also compute per-column [colMinY, colMaxY] across lash strokes so tilted eyes enforce the true diagonal eyelid contour
    const lashSpanW = hasLashBox ? lMaxX - lMinX + 1 : 0;
    const colMinY = hasLashBox ? new Int32Array(lashSpanW).fill(1e9) : null;
    const colMaxY = hasLashBox ? new Int32Array(lashSpanW).fill(-1e9) : null;
    if (hasLashBox && colMinY && colMaxY) {
      for (const lp of lashParts) {
        const lw = lp.image.width;
        const lh = lp.image.height;
        const ld = lp.image.data;
        const lox = Math.round(lp.x);
        const loy = Math.round(lp.y);
        for (let y = 0; y < lh; y++) {
          const gy = loy + y;
          for (let x = 0; x < lw; x++) {
            if (ld[(y * lw + x) * 4 + 3] < 128) continue;
            const ci = lox + x - lMinX;
            if (ci >= 0 && ci < lashSpanW) {
              if (gy < colMinY[ci]) colMinY[ci] = gy;
              if (gy > colMaxY[ci]) colMaxY[ci] = gy;
            }
          }
        }
      }
    }

    const isLashAt = (gx: number, gy: number): boolean => {
      for (const lp of lashParts) {
        const lx = gx - Math.round(lp.x);
        const ly = gy - Math.round(lp.y);
        if (lx >= 0 && lx < lp.image.width && ly >= 0 && ly < lp.image.height) {
          if (lp.image.data[(ly * lp.image.width + lx) * 4 + 3] >= 160) return true;
        }
      }
      return false;
    };

    // Sample sclera opaque points
    const sclData = sclera.image.data;
    const step = Math.max(1, Math.floor(Math.sqrt((sclW * sclH) / 360)));
    const sclPts: { x: number; y: number; r: number; g: number; b: number }[] = [];
    for (let y = 0; y < sclH; y += step) {
      const row = y * sclW;
      for (let x = 0; x < sclW; x += step) {
        const o = (row + x) * 4;
        if (sclData[o + 3] < 96) continue;
        sclPts.push({ x: sclOx + x, y: sclOy + y, r: sclData[o], g: sclData[o + 1], b: sclData[o + 2] });
      }
    }
    if (sclPts.length < 12) continue;

    // Fast lookup for whether a global point falls inside sclera at shift (dx, dy)
    const inSclera = (gx: number, gy: number, dx: number, dy: number): boolean => {
      const lx = gx - (sclOx + dx);
      const ly = gy - (sclOy + dy);
      if (lx < 0 || lx >= sclW || ly < 0 || ly >= sclH) return false;
      return sclData[(ly * sclW + lx) * 4 + 3] >= 64;
    };

    const evalShift = (dx: number, dy: number): number => {
      let sclLoss = 0;
      for (let i = 0; i < sclPts.length; i++) {
        const pt = sclPts[i];
        const gx = pt.x + dx;
        const gy = pt.y + dy;
        if (gx < 0 || gx >= sw || gy < 0 || gy >= sh) {
          sclLoss += 42;
          continue;
        }
        // Strong penalty when sclera spills outside the lash-framed eye socket onto cheek or forehead skin
        if (hasLashBox) {
          const outX = gx < lMinX - 2 ? lMinX - 2 - gx : gx > lMaxX + 2 ? gx - (lMaxX + 2) : 0;
          let yLo = lMinY;
          let yHi = lMaxY;
          if (colMinY && colMaxY && gx >= lMinX && gx <= lMaxX) {
            const ci = gx - lMinX;
            // Only tighten to per-column lash bounds when both upper & lower lash strokes exist in that column
            if (colMaxY[ci] - colMinY[ci] >= 4) {
              yLo = colMinY[ci];
              yHi = colMaxY[ci];
            }
          }
          const outY = gy < yLo - 1 ? yLo - 1 - gy : gy > yHi + 1 ? gy - (yHi + 1) : 0;
          if (outX > 0 || outY > 0) {
            sclLoss += 34 + Math.min(20, (outX + outY) * 2);
            continue;
          }
          if (isLashAt(gx, gy)) {
            sclLoss += 10;
            continue;
          }
        }
        // Inside the socket: reward bright sclera match in source, cap loss across the iris so the iris doesn't repel sclera
        const so = (gy * sw + gx) * 4;
        const diff = (Math.abs(pt.r - sd[so]) + Math.abs(pt.g - sd[so + 1]) + Math.abs(pt.b - sd[so + 2])) / 3;
        sclLoss += Math.min(22, diff);
      }
      let score = sclLoss / sclPts.length;

      // Every source-aligned iris pixel that falls outside sclera is clipped invisible -> heavy penalty
      if (irisPts.length > 0) {
        let missed = 0;
        for (let i = 0; i < irisPts.length; i++) {
          if (!inSclera(irisPts[i].x, irisPts[i].y, dx, dy)) missed++;
        }
        score += (missed / irisPts.length) * 48;
      }

      // Gentle prior keeping well-aligned scleras anchored at (0, 0)
      return score + 0.18 * (Math.abs(dx) + Math.abs(dy));
    };

    const maxShift = Math.min(18, Math.max(8, Math.round(sclH * 0.75)));
    const zeroScore = evalShift(0, 0);
    let bestDx = 0;
    let bestDy = 0;
    let bestScore = zeroScore;

    // Coarse 2px scan
    for (let dy = -maxShift; dy <= maxShift; dy += 2) {
      for (let dx = -maxShift; dx <= maxShift; dx += 2) {
        if (dx === 0 && dy === 0) continue;
        const s = evalShift(dx, dy);
        if (s < bestScore) {
          bestScore = s;
          bestDx = dx;
          bestDy = dy;
        }
      }
    }
    // Fine 1px refinement around coarse winner
    const cx = bestDx;
    const cy = bestDy;
    for (let dy = Math.max(-maxShift, cy - 2); dy <= Math.min(maxShift, cy + 2); dy++) {
      for (let dx = Math.max(-maxShift, cx - 2); dx <= Math.min(maxShift, cx + 2); dx++) {
        if (dx === bestDx && dy === bestDy) continue;
        const s = evalShift(dx, dy);
        if (s < bestScore) {
          bestScore = s;
          bestDx = dx;
          bestDy = dy;
        }
      }
    }

    if ((bestDx !== 0 || bestDy !== 0) && zeroScore - bestScore > Math.max(2.5, zeroScore * 0.08)) {
      nextParts[scleraIdx] = {
        ...sclera,
        x: sclera.x + bestDx,
        y: sclera.y + bestDy,
      };
      alignedSides.push(side);
    }
  }

  return { parts: nextParts, alignedSides };
}

export interface EyeHighlightSanitizeResult {
  parts: Part[];
  droppedSides: ('l' | 'r')[];
}

/**
 * Guards against corrupted/unstripped opaque `eye_{l,r}_highlight` layers (e.g., an AI generator returning
 * a solid white or off-white rectangle for "white sparkles" at `z = 9.2`, above `eye_*_iris` at `z = 9.1` and
 * clipped to `eye_*_sclera`), which otherwise paint a solid white mask over the entire eyeball and hide a
 * normally generated iris underneath. Genuine small specular sparkles cover a small fraction of the sclera/iris
 * and are left untouched; oversized opaque blankets are dropped so procedural `add`-blended catchlights can
 * take over cleanly.
 */
export function sanitizeEyeHighlightsInSclera(parts: Part[]): EyeHighlightSanitizeResult {
  const byId = new Map(parts.map((p) => [p.id, p]));
  const dropIds = new Set<string>();
  const droppedSides: ('l' | 'r')[] = [];

  const coverageRatio = (target: Part, overlay: Part): number => {
    const tw = target.image.width;
    const th = target.image.height;
    const td = target.image.data;
    const tox = Math.round(target.x);
    const toy = Math.round(target.y);
    const ow = overlay.image.width;
    const oh = overlay.image.height;
    const od = overlay.image.data;
    const oox = Math.round(overlay.x);
    const ooy = Math.round(overlay.y);

    let targetOpaque = 0;
    let covered = 0;
    for (let y = 0; y < th; y++) {
      const gy = toy + y;
      const tRow = y * tw;
      const oy = gy - ooy;
      const inY = oy >= 0 && oy < oh;
      const oRow = inY ? oy * ow : 0;
      for (let x = 0; x < tw; x++) {
        if (td[(tRow + x) * 4 + 3] < 64) continue;
        targetOpaque++;
        if (!inY) continue;
        const ox = tox + x - oox;
        if (ox >= 0 && ox < ow && od[(oRow + ox) * 4 + 3] >= 100) {
          covered++;
        }
      }
    }
    return targetOpaque > 0 ? covered / targetOpaque : 0;
  };

  for (const side of ['l', 'r'] as const) {
    const hlId = `eye_${side}_highlight`;
    const hl = byId.get(hlId);
    if (!hl || hl.blendMode === 'add') continue;
    const sclera = byId.get(`eye_${side}_sclera`);
    const iris = byId.get(`eye_${side}_iris`);
    const scleraCov = sclera ? coverageRatio(sclera, hl) : 0;
    const irisCov = iris ? coverageRatio(iris, hl) : 0;
    if (scleraCov >= 0.5 || irisCov >= 0.65) {
      dropIds.add(hlId);
      droppedSides.push(side);
    }
  }

  if (dropIds.size === 0) return { parts, droppedSides };
  return { parts: parts.filter((p) => !dropIds.has(p.id)), droppedSides };
}

export interface NeckExtendResult {
  parts: Part[];
  extended: boolean;
}

/**
 * Seamlessly extends the upper neck skin of `neck` (or `body`) upward behind `face`'s opaque chin interior
 * so head pitch/yaw/roll (up to ±30°) never lifts the chin off the neck to expose dark `back_hair`.
 *
 * Strictly confined inside `face`'s opaque alpha (inset by 2px from `face`'s silhouette edge) and strictly
 * within the existing neck column width, so rest-pose appearance and PSNR are 100% unchanged.
 */
export function extendNeckUnderFace(parts: Part[], layout: Layout): NeckExtendResult {
  const face = parts.find((p) => p.id === 'face' || p.id === 'face_base');
  const neckIdx = parts.findIndex((p) => p.id === 'neck');
  const targetIdx = neckIdx >= 0 ? neckIdx : parts.findIndex((p) => p.id === 'body');
  if (!face || targetIdx < 0) return { parts, extended: false };

  const target = parts[targetIdx];
  if (target.z >= face.z) return { parts, extended: false };

  const fw = face.image.width;
  const fh = face.image.height;
  const fd = face.image.data;
  const fox = Math.round(face.x);
  const foy = Math.round(face.y);

  const tw = target.image.width;
  const th = target.image.height;
  const td = target.image.data;
  const tox = Math.round(target.x);
  const toy = Math.round(target.y);
  if (fw < 8 || fh < 8 || tw < 4 || th < 4) return { parts, extended: false };

  const faceBottom = foy + fh;
  const extHeight = Math.max(12, Math.min(48, Math.round(Math.max(layout.face.h, fh) * 0.24)));

  // Check whether pixel (gx, gy) is strictly inside face's opaque interior (2px horizontal inset so zero pixels leak past the jawline at rest)
  const inFaceInterior = (gx: number, gy: number): boolean => {
    const fx = gx - fox;
    const fy = gy - foy;
    if (fx < 2 || fx >= fw - 2 || fy < 1 || fy >= fh) return false;
    if (fd[(fy * fw + fx) * 4 + 3] < 210) return false;
    return (
      fd[(fy * fw + (fx - 2)) * 4 + 3] >= 180 &&
      fd[(fy * fw + (fx + 2)) * 4 + 3] >= 180 &&
      fd[((fy - 1) * fw + fx) * 4 + 3] >= 180
    );
  };

  // Restrict neck columns horizontally to the face's jaw/neck zone so shoulders/collars are never extended upward
  const bandX0 = Math.max(tox, fox + Math.round(fw * 0.05));
  const bandX1 = Math.min(tox + tw - 1, fox + Math.round(fw * 0.95));
  if (bandX1 <= bandX0) return { parts, extended: false };

  const isDedicatedNeck = target.id === 'neck';
  const chinBandTop = Math.floor(faceBottom - fh * 0.58);
  const chinBandBottom = Math.ceil(faceBottom + fh * (isDedicatedNeck ? 0.28 : 0.18));
  const maxGapBridge = isDedicatedNeck
    ? Math.max(14, Math.min(56, Math.round(Math.max(layout.face.h, fh) * 0.18)))
    : 14;

  // Per column in [bandX0..bandX1], locate the topmost existing opaque pixel of `target` near the chin-neck seam
  const colCount = bandX1 - bandX0 + 1;
  const colTopY = new Int32Array(colCount).fill(-1);
  const colFaceEntryDy = new Int32Array(colCount).fill(-1);
  const colR = new Uint8Array(colCount);
  const colG = new Uint8Array(colCount);
  const colB = new Uint8Array(colCount);
  let minWriteY = toy;
  let activeCols = 0;

  for (let i = 0; i < colCount; i++) {
    const gx = bandX0 + i;
    const lx = gx - tox;
    const yStart = Math.max(0, chinBandTop - toy);
    const yEnd = Math.min(th - 1, chinBandBottom - toy);
    let topLocal = -1;
    for (let ly = yStart; ly <= yEnd; ly++) {
      if (td[(ly * tw + lx) * 4 + 3] >= 180) {
        topLocal = ly;
        break;
      }
    }
    if (topLocal < 0) continue;
    const topGlobalY = toy + topLocal;
    // Only extend columns that abut face's chin interior (bridging rest-pose chin-neck gaps proportionally on high-res dedicated neck layers)
    let entryDy = -1;
    for (let probe = 0; probe <= maxGapBridge; probe++) {
      if (inFaceInterior(gx, topGlobalY - probe)) {
        entryDy = probe;
        break;
      }
    }
    if (entryDy < 0) continue;

    // Sample clean neck skin RGB from 1..5px below the top edge of this column
    let sr = 0;
    let sg = 0;
    let sb = 0;
    let cnt = 0;
    for (let dy = 1; dy <= 5; dy++) {
      const sy = topLocal + dy;
      if (sy >= th) break;
      const o = (sy * tw + lx) * 4;
      if (td[o + 3] >= 200) {
        sr += td[o];
        sg += td[o + 1];
        sb += td[o + 2];
        cnt++;
      }
    }
    if (cnt === 0) {
      const o = (topLocal * tw + lx) * 4;
      sr = td[o];
      sg = td[o + 1];
      sb = td[o + 2];
      cnt = 1;
    }
    colTopY[i] = topGlobalY;
    colFaceEntryDy[i] = entryDy;
    colR[i] = Math.round(sr / cnt);
    colG[i] = Math.round(sg / cnt);
    colB[i] = Math.round(sb / cnt);
    activeCols++;

    for (let dy = 1; dy <= entryDy + extHeight; dy++) {
      const gy = topGlobalY - dy;
      if (dy > entryDy && !inFaceInterior(gx, gy)) break;
      if (gy < minWriteY) minWriteY = gy;
    }
  }

  if (activeCols < 4) return { parts, extended: false };

  const padTop = Math.max(0, toy - minWriteY);
  const newH = th + padTop;
  const newY = toy - padTop;
  const outImg = createImage(tw, newH);
  // Copy existing target pixels down by padTop
  for (let y = 0; y < th; y++) {
    outImg.data.set(td.subarray(y * tw * 4, (y + 1) * tw * 4), (y + padTop) * tw * 4);
  }

  const od = outImg.data;
  let written = 0;
  for (let i = 0; i < colCount; i++) {
    const topGlobalY = colTopY[i];
    const entryDy = colFaceEntryDy[i];
    if (topGlobalY < 0 || entryDy < 0) continue;
    const gx = bandX0 + i;
    const lx = gx - tox;
    // Lightly smooth RGB across +/-2 neighboring active columns to eliminate vertical striping
    let sr = 0;
    let sg = 0;
    let sb = 0;
    let cnt = 0;
    for (let j = Math.max(0, i - 2); j <= Math.min(colCount - 1, i + 2); j++) {
      if (colTopY[j] < 0) continue;
      sr += colR[j];
      sg += colG[j];
      sb += colB[j];
      cnt++;
    }
    const baseR = sr / Math.max(1, cnt);
    const baseG = sg / Math.max(1, cnt);
    const baseB = sb / Math.max(1, cnt);

    const maxDy = entryDy + extHeight;
    for (let dy = 1; dy <= maxDy; dy++) {
      const gy = topGlobalY - dy;
      if (dy > entryDy && !inFaceInterior(gx, gy)) break;
      const ny = gy - newY;
      if (ny < 0 || ny >= newH) break;
      const o = (ny * tw + lx) * 4;
      if (od[o + 3] >= 240) continue;
      // Softly feather the top 4px of the hidden plug and apply subtle under-chin shading (up to 6%)
      const insideDy = Math.max(0, dy - entryDy);
      const t = insideDy / extHeight;
      const fade = insideDy > extHeight - 4 ? Math.max(0, (extHeight - insideDy + 1) / 5) : 1;
      const shade = 1 - 0.06 * t;
      const alpha = Math.round(255 * fade);
      if (alpha <= od[o + 3]) continue;
      od[o] = Math.round(baseR * shade);
      od[o + 1] = Math.round(baseG * shade);
      od[o + 2] = Math.round(baseB * shade);
      od[o + 3] = alpha;
      written++;
    }
  }

  if (written < 16) return { parts, extended: false };
  padAlphaEdges(outImg, 4, 16);
  const nextParts = [...parts];
  nextParts[targetIdx] = {
    ...target,
    image: outImg,
    y: newY,
  };
  return { parts: nextParts, extended: true };
}

export interface NeckSanitizeResult {
  parts: Part[];
  reordered: boolean;
  extended: boolean;
  extendedId?: string;
  touchedIds: string[];
}

/**
 * Lightweight (<2ms) anatomical guard for `neck` and rear-hair stacking:
 * 1. Guarantees `max(back_hair*.z) < neck.z < face.z` (and `max(back_hair*.z) < body.z` when no dedicated
 *    `neck` layer exists), pushing misordered `back_hair*` down when needed and keeping `chin_shadow_on_neck`
 *    anchored right above `neck`.
 * 2. Prevents rear/flanking `hair_tip_*` and `twintail_*` (sandwiched between `neck` and `body`, behind an arm,
 *    or hanging purely outside torso/arms without front chest/sleeve drape) from sitting in front of `neck`,
 *    so swaying hair tips never sweep across the front of the neck while front-draping braids/locks stay untouched.
 * 3. Bridges full or tilted-head partial chin-to-neck cracks via `extendNeckUnderFace`.
 * Safe to run both after splitting and when reopening already-saved models (`refine: false`).
 */
export function sanitizeNeckLayerOrder(parts: Part[], layout: Layout): NeckSanitizeResult {
  const face = parts.find((p) => p.id === 'face' || p.id === 'face_base');
  const neckIdx = parts.findIndex((p) => p.id === 'neck');
  const bodyIdx = parts.findIndex((p) => p.id === 'body');
  const primaryIdx = neckIdx >= 0 ? neckIdx : bodyIdx;
  if (!face || primaryIdx < 0) {
    return { parts, reordered: false, extended: false, touchedIds: [] };
  }

  const BACK_HAIR_RE = /^back_hair(?:_low(?:_[lcr])?)?$/i;
  const TORSO_RE = /^(?:body|body_inner|collar|jacket_torso)$/i;
  const ARM_RE = /^arm_[lr](?:_(?:upper|forearm|hand))?$/i;

  let nextParts = parts;
  let reordered = false;
  const touched = new Set<string>();
  const ensureMutable = () => {
    if (nextParts === parts) nextParts = [...parts];
  };

  const faceZ = face.z;
  const bodyPart = bodyIdx >= 0 ? nextParts[bodyIdx] : undefined;

  // 1. Guarantee every `back_hair*` sits strictly below `face` and `body` (and below `neck` when present)
  const backHairIndices: number[] = [];
  for (let i = 0; i < nextParts.length; i++) {
    if (BACK_HAIR_RE.test(nextParts[i].id)) backHairIndices.push(i);
  }

  const backHardCap =
    neckIdx >= 0
      ? Math.min(faceZ, bodyPart && bodyPart.z < faceZ ? bodyPart.z : faceZ)
      : Math.min(faceZ, nextParts[primaryIdx].z);

  const highBackHairs = backHairIndices.filter((i) => nextParts[i].z >= backHardCap);
  if (highBackHairs.length > 0) {
    ensureMutable();
    const minNonBackZ = nextParts.reduce(
      (m, p) => (BACK_HAIR_RE.test(p.id) || p.z >= backHardCap ? m : Math.min(m, p.z)),
      backHardCap,
    );
    const orderedBack = [...backHairIndices].sort((a, b) => nextParts[a].z - nextParts[b].z || a - b);
    const baseBackZ = Math.min(1, minNonBackZ - 1);
    const span = Math.max(0.05, Math.min(0.4, (minNonBackZ - baseBackZ) * 0.5));
    const step = orderedBack.length > 1 ? span / (orderedBack.length - 1) : 0;
    for (let k = 0; k < orderedBack.length; k++) {
      const idx = orderedBack[k];
      const z = Number((baseBackZ + k * step).toFixed(2));
      if (nextParts[idx].z !== z) {
        nextParts[idx] = { ...nextParts[idx], z };
        reordered = true;
        touched.add(nextParts[idx].id);
      }
    }
  }

  let maxBackHairZ = -Infinity;
  for (const idx of backHairIndices) {
    if (nextParts[idx].z > maxBackHairZ) maxBackHairZ = nextParts[idx].z;
  }

  if (neckIdx >= 0) {
    const neck = nextParts[neckIdx];
    const belowBackHair = maxBackHairZ > -Infinity && neck.z <= maxBackHairZ;
    const aboveFace = neck.z >= faceZ;
    if (belowBackHair || aboveFace) {
      const floorZ = maxBackHairZ > -Infinity ? maxBackHairZ : Math.min(faceZ - 2, 1);
      const body = nextParts.find((p) => p.id === 'body' && p.z > floorZ && p.z < faceZ);
      const upperCap = body ? body.z : faceZ;
      let targetZ: number;
      if (upperCap > floorZ + 0.04) {
        targetZ = Number((floorZ + (upperCap - floorZ) * 0.85).toFixed(2));
        if (targetZ <= floorZ) targetZ = Number((floorZ + (upperCap - floorZ) * 0.5).toFixed(2));
        if (targetZ >= upperCap) targetZ = Number((floorZ + (upperCap - floorZ) * 0.5).toFixed(2));
      } else if (faceZ > floorZ + 0.02) {
        targetZ = Number((floorZ + (faceZ - floorZ) * 0.5).toFixed(2));
      } else {
        targetZ = Number((faceZ - 0.1).toFixed(2));
      }
      ensureMutable();
      nextParts[neckIdx] = { ...neck, z: targetZ };
      reordered = true;
      touched.add('neck');

      const chinShIdx = nextParts.findIndex((p) => p.id === 'chin_shadow_on_neck' && p.clippingId === 'neck');
      if (chinShIdx >= 0) {
        const shUpper = Math.min(faceZ, body && body.z > targetZ ? body.z : faceZ);
        const shZ = shUpper > targetZ + 0.02 ? Number(Math.min(targetZ + 0.05, (targetZ + shUpper) * 0.5).toFixed(2)) : targetZ;
        nextParts[chinShIdx] = { ...nextParts[chinShIdx], z: shZ };
        touched.add('chin_shadow_on_neck');
      }
    }
  }

  // 2. Tuck rear / sandwiched `hair_tip_*` & `twintail_*` strictly below `min(neck.z, torso.z)` so swaying
  // rear hair never sweeps across the front of the neck (while preserving front-draping braids/chest locks).
  const overlapFraction = (src: Part, targets: readonly Part[], inset: number): number => {
    if (targets.length === 0) return 0;
    const sw = src.image.width;
    const sh = src.image.height;
    const sd = src.image.data;
    const sox = Math.round(src.x);
    const soy = Math.round(src.y);
    const step = Math.max(1, Math.floor(Math.sqrt((sw * sh) / 1600)));
    let total = 0;
    let hit = 0;
    for (let y = 0; y < sh; y += step) {
      const gy = soy + y;
      const row = y * sw;
      for (let x = 0; x < sw; x += step) {
        if (sd[(row + x) * 4 + 3] < 140) continue;
        total++;
        const gx = sox + x;
        for (const t of targets) {
          const lx = gx - Math.round(t.x);
          const ly = gy - Math.round(t.y);
          const tw = t.image.width;
          const th = t.image.height;
          if (lx < inset || lx >= tw - inset || ly < inset || ly >= th - inset) continue;
          const td = t.image.data;
          if (
            td[(ly * tw + lx) * 4 + 3] >= 180 &&
            td[(ly * tw + (lx - inset)) * 4 + 3] >= 150 &&
            td[(ly * tw + (lx + inset)) * 4 + 3] >= 150
          ) {
            hit++;
            break;
          }
        }
      }
    }
    return total < 8 ? 0 : hit / total;
  };

  const primaryPart = nextParts[primaryIdx];
  const torsoParts = nextParts.filter((p) => TORSO_RE.test(p.id));
  const armParts = nextParts.filter((p) => ARM_RE.test(p.id));
  const minTorsoZ = torsoParts.length > 0 ? Math.min(...torsoParts.map((p) => p.z)) : primaryPart.z;
  const neckCeilingZ = Math.min(primaryPart.z, minTorsoZ);

  const rearTipIndices: number[] = [];
  const rearParentIds = new Set<string>();
  const tipCandidates: { idx: number; isLow: boolean; parentId: string; side: 'l' | 'r' }[] = [];
  for (let i = 0; i < nextParts.length; i++) {
    const m = /^((?:hair_tip|twintail)_([lr]))(_low)?$/i.exec(nextParts[i].id);
    if (!m) continue;
    tipCandidates.push({
      idx: i,
      isLow: Boolean(m[3]),
      parentId: m[1].toLowerCase(),
      side: m[2].toLowerCase() as 'l' | 'r',
    });
  }
  // Evaluate parents before `_low` children so children inherit rear classification cleanly
  tipCandidates.sort((a, b) => Number(a.isLow) - Number(b.isLow));

  for (const cand of tipCandidates) {
    const p = nextParts[cand.idx];
    if (p.z < neckCeilingZ) {
      if (!cand.isLow) rearParentIds.add(cand.parentId);
      continue;
    }
    const sandwichedBehindTorso = torsoParts.length > 0 && p.z < minTorsoZ;
    const parentIsRear = cand.isLow && rearParentIds.has(cand.parentId);
    let isRear = sandwichedBehindTorso || parentIsRear;

    if (!isRear) {
      const sideArms = armParts.filter((a) => new RegExp(`^arm_${cand.side}(?:_|$)`, 'i').test(a.id));
      const maxSideArmZ = sideArms.length > 0 ? Math.max(...sideArms.map((a) => a.z)) : -Infinity;
      const inTorso = overlapFraction(p, torsoParts, 4);
      const inNeck = neckIdx >= 0 ? overlapFraction(p, [nextParts[neckIdx]], 2) : 0;
      if (maxSideArmZ > -Infinity && p.z < maxSideArmZ && inTorso <= 0.14 && inNeck <= 0.14) {
        isRear = true;
      } else if (inTorso <= 0.14 && inNeck <= 0.14) {
        const inArm = overlapFraction(p, armParts, 4);
        if (inArm <= 0.14) isRear = true;
      }
    }

    if (isRear) {
      if (!cand.isLow) rearParentIds.add(cand.parentId);
      rearTipIndices.push(cand.idx);
    }
  }

  if (rearTipIndices.length > 0) {
    ensureMutable();
    const floorZ = maxBackHairZ > -Infinity ? maxBackHairZ : neckCeilingZ - 1;
    const hasRoom = neckCeilingZ > floorZ + 0.04;
    const orderedTips = [...rearTipIndices].sort((a, b) => {
      const aLow = /_low$/i.test(nextParts[a].id) ? 0 : 1;
      const bLow = /_low$/i.test(nextParts[b].id) ? 0 : 1;
      return aLow - bLow || nextParts[a].z - nextParts[b].z || a - b;
    });
    const span = hasRoom ? (neckCeilingZ - floorZ) * 0.6 : Math.min(0.24, orderedTips.length * 0.04);
    const startZ = hasRoom ? floorZ + (neckCeilingZ - floorZ) * 0.2 : neckCeilingZ - span - 0.04;
    const step = orderedTips.length > 1 ? span / (orderedTips.length - 1) : 0;
    for (let k = 0; k < orderedTips.length; k++) {
      const idx = orderedTips[k];
      let targetZ = Number((startZ + k * step).toFixed(2));
      if (targetZ >= neckCeilingZ) targetZ = Number((neckCeilingZ - 0.02).toFixed(2));
      if (nextParts[idx].z !== targetZ) {
        nextParts[idx] = { ...nextParts[idx], z: targetZ };
        reordered = true;
        touched.add(nextParts[idx].id);
      }
    }
  }

  // 3. Check if `neck` has zero/shallow overlap or a partial tilted-chin crack below `face`
  let extended = false;
  let extendedId: string | undefined;
  if (neckIdx >= 0) {
    const curNeck = nextParts[neckIdx];
    const nx0 = Math.round(curNeck.x);
    const ny0 = Math.round(curNeck.y);
    const nw = curNeck.image.width;
    const nh = curNeck.image.height;
    const fx0 = Math.round(face.x);
    const fy0 = Math.round(face.y);
    const fw = face.image.width;
    const fh = face.image.height;
    const nd = curNeck.image.data;
    const fd = face.image.data;

    const bandX0 = Math.max(nx0, fx0 + Math.round(fw * 0.05));
    const bandX1 = Math.min(nx0 + nw - 1, fx0 + Math.round(fw * 0.95));
    const faceBottom = fy0 + fh;
    const chinBandTop = Math.floor(faceBottom - fh * 0.58);
    const chinBandBottom = Math.ceil(faceBottom + fh * 0.28);
    const maxGapBridge = Math.max(14, Math.min(56, Math.round(Math.max(layout.face.h, fh) * 0.18)));

    let overlapPx = 0;
    let shallowOrDetachedCols = 0;
    if (bandX1 > bandX0) {
      for (let gx = bandX0; gx <= bandX1; gx++) {
        const lx = gx - nx0;
        const fx = gx - fx0;
        if (fx < 2 || fx >= fw - 2) continue;
        // Find topmost opaque neck pixel in chin band
        const yStart = Math.max(0, chinBandTop - ny0);
        const yEnd = Math.min(nh - 1, chinBandBottom - ny0);
        let topLocal = -1;
        for (let ly = yStart; ly <= yEnd; ly++) {
          if (nd[(ly * nw + lx) * 4 + 3] >= 180) {
            topLocal = ly;
            break;
          }
        }
        if (topLocal < 0) continue;
        const topGy = ny0 + topLocal;
        // Find bottommost opaque face pixel in this column
        let faceBotGy = -1;
        for (let fy = fh - 1; fy >= Math.floor(fh * 0.35); fy--) {
          if (fd[(fy * fw + fx) * 4 + 3] >= 180) {
            faceBotGy = fy0 + fy;
            break;
          }
        }
        if (faceBotGy < 0) continue;
        const colOverlap = faceBotGy - topGy + 1;
        if (colOverlap > 0) {
          overlapPx += colOverlap;
        }
        // Detached gap within bridge range, or shallow (<6px) tuck behind chin that opens on head tilt/pitch
        if (colOverlap < 6 && topGy - faceBotGy <= maxGapBridge) {
          shallowOrDetachedCols++;
        }
      }
    }

    if (overlapPx < 24 || shallowOrDetachedCols >= 4) {
      const ext = extendNeckUnderFace(nextParts, layout);
      if (ext.extended) {
        nextParts = ext.parts;
        extended = true;
        extendedId = 'neck';
        touched.add('neck');
      }
    }
  }

  return { parts: nextParts, reordered, extended, ...(extendedId ? { extendedId } : {}), touchedIds: [...touched] };
}

export interface NeckRecoveryOptions {
  foreground?: SourceForegroundMask | null;
}

export interface NeckRecoveryResult {
  parts: Part[];
  recoveredPixels: number;
  createdNeck: boolean;
}

/**
 * Deterministic, lossless recovery of missing or partially dropped neck skin directly from `source`
 * (for example when See-through V3 drops the `neck` layer on a tilted/high-collar portrait while `topwear`
 * stops at the collar, or when a per-layer AI `neck` is truncated and leaves `back_hair` showing under the chin).
 *
 * Strictly scans the anatomical neck corridor directly below `face`'s opaque jawline and above `body`/`collar`:
 * - Only recovers foreground `source` pixels that are uncovered by non-back-hair layers AND (when covered by
 *   `back_hair*`) strongly disagree with `back_hair*` RGB while matching `face`'s skin chroma envelope (allowing
 *   darkened/cool chin cast shadows while rejecting hair and vivid collars).
 * - Merges recovered pixels into transparent zones of an existing `neck` layer, or creates a new `neck` layer
 *   strictly ordered in `(maxBackHairZ, min(face.z, body.z, collar.z, chest_bow.z))` with a small bottom tuck
 *   behind the collar so breathing never opens a gap.
 */
export function recoverMissingNeckFromSource(
  parts: Part[],
  layout: Layout,
  source: RawImage,
  opts: NeckRecoveryOptions = {},
): NeckRecoveryResult {
  const face = parts.find((p) => p.id === 'face' || p.id === 'face_base');
  if (!face) return { parts, recoveredPixels: 0, createdNeck: false };

  const { width: sw, height: sh, data: sd } = source;
  const fw = face.image.width;
  const fh = face.image.height;
  const fd = face.image.data;
  const fox = Math.round(face.x);
  const foy = Math.round(face.y);
  if (fw < 12 || fh < 12 || sw < 16 || sh < 16) return { parts, recoveredPixels: 0, createdNeck: false };

  // 1. Sample median reference face skin RGB from lower-middle opaque interior of `face`
  const skinRs: number[] = [];
  const skinGs: number[] = [];
  const skinBs: number[] = [];
  const fySample0 = Math.floor(fh * 0.45);
  const fySample1 = Math.max(fySample0 + 1, Math.floor(fh * 0.92));
  const fxSample0 = Math.floor(fw * 0.18);
  const fxSample1 = Math.max(fxSample0 + 1, Math.floor(fw * 0.82));
  for (let y = fySample0; y < fySample1; y += 2) {
    const row = y * fw;
    for (let x = fxSample0; x < fxSample1; x += 2) {
      const o = (row + x) * 4;
      if (fd[o + 3] < 220) continue;
      const r = fd[o];
      const g = fd[o + 1];
      const b = fd[o + 2];
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      if (luma < 80) continue; // skip dark outline/mouth residue
      skinRs.push(r);
      skinGs.push(g);
      skinBs.push(b);
    }
  }
  if (skinRs.length < 12) return { parts, recoveredPixels: 0, createdNeck: false };
  skinRs.sort((a, b) => a - b);
  skinGs.sort((a, b) => a - b);
  skinBs.sort((a, b) => a - b);
  const midSkin = skinRs.length >> 1;
  const skinR = skinRs[midSkin];
  const skinG = skinGs[midSkin];
  const skinB = skinBs[midSkin];
  const skinSum = skinR + skinG + skinB + 1;
  const skinNr = skinR / skinSum;
  const skinNg = skinG / skinSum;
  const skinNb = skinB / skinSum;
  const skinLuma = 0.299 * skinR + 0.587 * skinG + 0.114 * skinB;
  const skinMax = Math.max(skinR, skinG, skinB);
  const skinMin = Math.min(skinR, skinG, skinB);
  const skinSat = skinMax > 0 ? (skinMax - skinMin) / skinMax : 0;
  const faceIsNearWhite = skinMin >= 242 && skinMax - skinMin <= 8;

  // 2. Compute `face` opaque bottom jawline Y per column within the central neck corridor
  const corrX0 = Math.max(0, fox + Math.round(fw * 0.12));
  const corrX1 = Math.min(sw - 1, fox + Math.round(fw * 0.88));
  if (corrX1 <= corrX0 + 4) return { parts, recoveredPixels: 0, createdNeck: false };
  const cw = corrX1 - corrX0 + 1;

  const faceBotY = new Int32Array(cw).fill(-1);
  let minFaceBot = sh;
  let maxFaceBot = -1;
  for (let i = 0; i < cw; i++) {
    const gx = corrX0 + i;
    const fx = gx - fox;
    if (fx < 0 || fx >= fw) continue;
    for (let fy = fh - 1; fy >= Math.floor(fh * 0.25); fy--) {
      if (fd[(fy * fw + fx) * 4 + 3] >= 180) {
        const gy = foy + fy;
        faceBotY[i] = gy;
        if (gy < minFaceBot) minFaceBot = gy;
        if (gy > maxFaceBot) maxFaceBot = gy;
        break;
      }
    }
  }
  if (maxFaceBot < 0 || minFaceBot >= sh - 2) return { parts, recoveredPixels: 0, createdNeck: false };

  const corrY0 = Math.max(0, minFaceBot - 4);
  const corrY1 = Math.min(sh - 1, Math.round(maxFaceBot + Math.max(layout.face.h, fh) * 0.48));
  if (corrY1 <= corrY0 + 4) return { parts, recoveredPixels: 0, createdNeck: false };
  const ch = corrY1 - corrY0 + 1;
  const total = cw * ch;

  // 3. Rasterize non-back-hair coverage, back_hair composite, and topmost torso/collar Y inside the corridor
  const nonBackCov = new Float32Array(total);
  const backAlpha = new Float32Array(total);
  const backR = new Float32Array(total);
  const backG = new Float32Array(total);
  const backB = new Float32Array(total);
  const bodyTopY = new Int32Array(cw).fill(corrY1 + 1);

  const restSorted = parts
    .filter((p) => !isDynamicVariantId(p.id) && !p.clippingId && (!p.blendMode || p.blendMode === 'normal'))
    .sort((a, b) => a.z - b.z);

  for (const p of restSorted) {
    const ox = Math.round(p.x);
    const oy = Math.round(p.y);
    const pw = p.image.width;
    const ph = p.image.height;
    const pd = p.image.data;
    const x0 = Math.max(corrX0, ox);
    const y0 = Math.max(corrY0, oy);
    const x1 = Math.min(corrX1 + 1, ox + pw);
    const y1 = Math.min(corrY1 + 1, oy + ph);
    if (x1 <= x0 || y1 <= y0) continue;

    const isBackHair = /^back_hair(?:_low(?:_[lcr])?)?$/i.test(p.id);
    const isTorsoStop = /^(?:body|body_inner|collar|jacket_torso|chest_bow)$/i.test(p.id);

    for (let gy = y0; gy < y1; gy++) {
      const pRow = (gy - oy) * pw;
      const cRow = (gy - corrY0) * cw;
      for (let gx = x0; gx < x1; gx++) {
        const po = (pRow + (gx - ox)) * 4;
        const a = pd[po + 3];
        if (a < 16) continue;
        const af = a / 255;
        const ci = cRow + (gx - corrX0);
        if (isBackHair) {
          const prevA = backAlpha[ci];
          const outA = af + prevA * (1 - af);
          if (outA > 0) {
            backR[ci] = (pd[po] * af + backR[ci] * prevA * (1 - af)) / outA;
            backG[ci] = (pd[po + 1] * af + backG[ci] * prevA * (1 - af)) / outA;
            backB[ci] = (pd[po + 2] * af + backB[ci] * prevA * (1 - af)) / outA;
            backAlpha[ci] = outA;
          }
        } else {
          nonBackCov[ci] = af + nonBackCov[ci] * (1 - af);
          if (isTorsoStop && a >= 180) {
            const col = gx - corrX0;
            if (faceBotY[col] >= 0 && gy >= faceBotY[col] && gy < bodyTopY[col]) {
              bodyTopY[col] = gy;
            }
          }
        }
      }
    }
  }

  const fg = opts.foreground ?? null;
  const fgScaleX = fg ? fg.width / Math.max(1, sw) : 1;
  const fgScaleY = fg ? fg.height / Math.max(1, sh) : 1;
  const isFg = (x: number, y: number): boolean => {
    if (!fg) return sd[(y * sw + x) * 4 + 3] >= 180;
    const fx = Math.min(fg.width - 1, Math.max(0, Math.floor(x * fgScaleX)));
    const fy = Math.min(fg.height - 1, Math.max(0, Math.floor(y * fgScaleY)));
    return fg.data[fy * fg.width + fx] > 0;
  };

  // 4. Identify candidate missing neck skin pixels in `source`
  const cand = new Uint8Array(total);
  let candCount = 0;
  for (let ly = 0; ly < ch; ly++) {
    const gy = corrY0 + ly;
    const cRow = ly * cw;
    const sRow = gy * sw;
    for (let lx = 0; lx < cw; lx++) {
      const fBot = faceBotY[lx];
      if (fBot < 0) continue;
      if (gy < fBot - 1 || gy > bodyTopY[lx] + 1) continue;
      const ci = cRow + lx;
      if (nonBackCov[ci] >= 0.35) continue;
      const gx = corrX0 + lx;
      const so = (sRow + gx) * 4;
      if (sd[so + 3] < 180 || !isFg(gx, gy)) continue;

      const sr = sd[so];
      const sg = sd[so + 1];
      const sb = sd[so + 2];

      // If `back_hair*` covers this pixel, `source` must strongly disagree with `back_hair*`
      if (backAlpha[ci] >= 0.35) {
        const diffBack = (Math.abs(sr - backR[ci]) + Math.abs(sg - backG[ci]) + Math.abs(sb - backB[ci])) / 3;
        if (diffBack < 26) continue;
      }

      const maxC = Math.max(sr, sg, sb);
      const minC = Math.min(sr, sg, sb);
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
      const luma = 0.299 * sr + 0.587 * sg + 0.114 * sb;
      if (!faceIsNearWhite && minC >= 246 && maxC - minC <= 6) continue;
      if (luma < Math.max(40, skinLuma * 0.38) || luma > Math.min(255, skinLuma + 22)) continue;
      if (sat > Math.max(0.42, skinSat + 0.18)) continue;

      const sum = sr + sg + sb + 1;
      const chromaDist =
        Math.abs(sr / sum - skinNr) +
        Math.abs(sg / sum - skinNg) +
        Math.abs(sb / sum - skinNb);
      if (chromaDist > 0.14) continue;

      cand[ci] = 1;
      candCount++;
    }
  }

  const minNeckArea = Math.max(48, Math.round(fw * fh * 0.004));
  if (candCount < minNeckArea) return { parts, recoveredPixels: 0, createdNeck: false };

  // 5. Keep only connected components that sit close below `face`'s jawline (reject unrelated lower chest shards)
  const labels = new Int32Array(total);
  const stack = new Int32Array(total);
  const keptMask = new Uint8Array(total);
  const maxChinAttachGap = Math.max(12, Math.round(fh * 0.22));
  let nextLabel = 0;
  let keptPixels = 0;

  for (let start = 0; start < total; start++) {
    if (!cand[start] || labels[start] !== 0) continue;
    const lbl = ++nextLabel;
    let sp = 0;
    stack[sp++] = start;
    labels[start] = lbl;
    const pixels: number[] = [];
    let minGapToChin = Infinity;

    while (sp > 0) {
      const p = stack[--sp];
      pixels.push(p);
      const lx = p % cw;
      const ly = (p / cw) | 0;
      const gap = corrY0 + ly - faceBotY[lx];
      if (gap < minGapToChin) minGapToChin = gap;

      const x0 = lx > 0 ? lx - 1 : 0;
      const x1 = lx < cw - 1 ? lx + 1 : cw - 1;
      const y0 = ly > 0 ? ly - 1 : 0;
      const y1 = ly < ch - 1 ? ly + 1 : ch - 1;
      for (let yy = y0; yy <= y1; yy++) {
        const r = yy * cw;
        for (let xx = x0; xx <= x1; xx++) {
          const q = r + xx;
          if (cand[q] && labels[q] === 0) {
            labels[q] = lbl;
            stack[sp++] = q;
          }
        }
      }
    }

    if (pixels.length >= minNeckArea && minGapToChin <= maxChinAttachGap) {
      for (const p of pixels) {
        keptMask[p] = 1;
        keptPixels++;
      }
    }
  }

  if (keptPixels < minNeckArea) return { parts, recoveredPixels: 0, createdNeck: false };

  // 6. Build recovered neck RGBA patch with a small downward underlap tuck behind the collar/body below
  const tuckPx = Math.max(4, Math.min(12, Math.round(fh * 0.05)));
  const patchH = Math.min(sh - corrY0, ch + tuckPx);
  const patch = createImage(cw, patchH);
  const pd = patch.data;

  for (let ly = 0; ly < ch; ly++) {
    const gy = corrY0 + ly;
    const cRow = ly * cw;
    const sRow = gy * sw;
    for (let lx = 0; lx < cw; lx++) {
      if (!keptMask[cRow + lx]) continue;
      const gx = corrX0 + lx;
      const so = (sRow + gx) * 4;
      const doff = (cRow + lx) * 4;
      pd[doff] = sd[so];
      pd[doff + 1] = sd[so + 1];
      pd[doff + 2] = sd[so + 2];
      pd[doff + 3] = 255;
    }
  }

  // Tuck each active column smoothly behind the collar/torso below so breathing never exposes a seam
  for (let lx = 0; lx < cw; lx++) {
    let botLy = -1;
    for (let ly = ch - 1; ly >= 0; ly--) {
      if (keptMask[ly * cw + lx]) {
        botLy = ly;
        break;
      }
    }
    if (botLy < 0) continue;
    const botGy = corrY0 + botLy;
    if (bodyTopY[lx] > corrY1 || bodyTopY[lx] - botGy > 6) continue;
    const sampleOff = (botLy * cw + lx) * 4;
    const br = pd[sampleOff];
    const bg = pd[sampleOff + 1];
    const bb = pd[sampleOff + 2];
    for (let dy = 1; dy <= tuckPx; dy++) {
      const ny = botLy + dy;
      if (ny >= patchH) break;
      const doff = (ny * cw + lx) * 4;
      if (pd[doff + 3] >= 240) continue;
      const fade = dy > tuckPx - 2 ? Math.max(0.25, (tuckPx - dy + 1) / 3) : 1;
      pd[doff] = br;
      pd[doff + 1] = bg;
      pd[doff + 2] = bb;
      pd[doff + 3] = Math.round(255 * fade);
    }
  }

  const trimmed = trimTransparent(patch);
  if (!trimmed) return { parts, recoveredPixels: 0, createdNeck: false };
  padAlphaEdges(trimmed.image, 4, 16);
  const recX = corrX0 + trimmed.dx;
  const recY = corrY0 + trimmed.dy;

  const neckIdx = parts.findIndex((p) => p.id === 'neck');
  const nextParts = [...parts];
  if (neckIdx >= 0) {
    // Merge recovered pixels strictly into transparent areas of existing `neck`
    const existing = nextParts[neckIdx];
    const ex0 = Math.round(existing.x);
    const ey0 = Math.round(existing.y);
    const x0 = Math.min(ex0, recX);
    const y0 = Math.min(ey0, recY);
    const x1 = Math.max(ex0 + existing.image.width, recX + trimmed.image.width);
    const y1 = Math.max(ey0 + existing.image.height, recY + trimmed.image.height);
    const mw = x1 - x0;
    const mh = y1 - y0;
    const merged = createImage(mw, mh);
    // Paint recovered pixels first (underneath), then existing `neck` on top so existing opaque pixels stay untouched
    for (let y = 0; y < trimmed.image.height; y++) {
      const sRow = y * trimmed.image.width;
      const dRow = (recY - y0 + y) * mw;
      for (let x = 0; x < trimmed.image.width; x++) {
        const si = (sRow + x) * 4;
        if (trimmed.image.data[si + 3] === 0) continue;
        const di = (dRow + (recX - x0 + x)) * 4;
        merged.data[di] = trimmed.image.data[si];
        merged.data[di + 1] = trimmed.image.data[si + 1];
        merged.data[di + 2] = trimmed.image.data[si + 2];
        merged.data[di + 3] = trimmed.image.data[si + 3];
      }
    }
    for (let y = 0; y < existing.image.height; y++) {
      const sRow = y * existing.image.width;
      const dRow = (ey0 - y0 + y) * mw;
      for (let x = 0; x < existing.image.width; x++) {
        const si = (sRow + x) * 4;
        const sa = existing.image.data[si + 3] / 255;
        if (sa <= 0) continue;
        const di = (dRow + (ex0 - x0 + x)) * 4;
        const da = merged.data[di + 3] / 255;
        const oa = sa + da * (1 - sa);
        if (oa <= 0) continue;
        merged.data[di] = Math.round((existing.image.data[si] * sa + merged.data[di] * da * (1 - sa)) / oa);
        merged.data[di + 1] = Math.round((existing.image.data[si + 1] * sa + merged.data[di + 1] * da * (1 - sa)) / oa);
        merged.data[di + 2] = Math.round((existing.image.data[si + 2] * sa + merged.data[di + 2] * da * (1 - sa)) / oa);
        merged.data[di + 3] = Math.round(oa * 255);
      }
    }
    const finalTrim = trimTransparent(merged);
    if (finalTrim) {
      padAlphaEdges(finalTrim.image, 4, 16);
      nextParts[neckIdx] = {
        ...existing,
        image: finalTrim.image,
        x: x0 + finalTrim.dx,
        y: y0 + finalTrim.dy,
      };
    }
    const san = sanitizeNeckLayerOrder(nextParts, layout);
    return { parts: san.parts, recoveredPixels: keptPixels, createdNeck: false };
  }

  // Create a brand-new dedicated `neck` part strictly ordered in (maxBackHairZ, minUpperZ)
  let maxBackHairZ = -Infinity;
  let minUpperZ = face.z;
  for (const p of parts) {
    if (/^back_hair(?:_low(?:_[lcr])?)?$/i.test(p.id) && p.z > maxBackHairZ) {
      maxBackHairZ = p.z;
    }
    if (/^(?:body|body_inner|collar|jacket_torso|chest_bow|face|face_base)$/i.test(p.id) && p.z < minUpperZ) {
      minUpperZ = p.z;
    }
  }
  const floorZ = maxBackHairZ > -Infinity ? maxBackHairZ : Math.min(minUpperZ - 1, 1);
  const neckZ =
    minUpperZ > floorZ + 0.02
      ? Number((floorZ + (minUpperZ - floorZ) * 0.85).toFixed(2))
      : Number((face.z - 0.1).toFixed(2));

  nextParts.push({
    id: 'neck',
    name: 'Neck',
    nameZh: '颈部',
    group: 'body',
    head: false,
    depth: 0,
    image: trimmed.image,
    x: recX,
    y: recY,
    z: neckZ,
  });

  const san = sanitizeNeckLayerOrder(nextParts, layout);
  return { parts: san.parts, recoveredPixels: keptPixels, createdNeck: true };
}

export interface ArmExtendResult {
  parts: Part[];
  extendedSides: ('l' | 'r')[];
}

/**
 * Heals an arm (`arm_l` / `arm_r` or subdivided `arm_{l,r}_upper` + `arm_{l,r}_forearm`) whose upper sleeve
 * was pinched or hollowed out along the torso/bust silhouette by the AI splitter.
 *
 * Strictly skips front-crossing / hand-on-hip arms (whose lower half overlaps `body`'s opaque front) and
 * healthy full-width arms. For a pinched rear/side-tucked arm, tucks it cleanly behind `body` (if not already
 * behind) and extends its missing inner upper-arm volume strictly inside `body`'s opaque interior (2px inset)
 * so rest-pose appearance is 100% lossless while swinging the arm outward reveals a solid, continuous sleeve.
 */
export function extendArmUnderBody(parts: Part[], layout: Layout): ArmExtendResult {
  const body = parts.find((p) => /^(body|body_inner|jacket_torso)$/i.test(p.id));
  if (!body) return { parts, extendedSides: [] };
  const bw = body.image.width;
  const bh = body.image.height;
  const bd = body.image.data;
  const box = Math.round(body.x);
  const boy = Math.round(body.y);
  if (bw < 16 || bh < 16) return { parts, extendedSides: [] };

  const inBodyInterior = (gx: number, gy: number, inset = 2): boolean => {
    const bx = gx - box;
    const by = gy - boy;
    if (bx < inset || bx >= bw - inset || by < inset || by >= bh - inset) return false;
    if (bd[(by * bw + bx) * 4 + 3] < 210) return false;
    return (
      bd[(by * bw + (bx - inset)) * 4 + 3] >= 180 &&
      bd[(by * bw + (bx + inset)) * 4 + 3] >= 180 &&
      bd[((by - inset) * bw + bx) * 4 + 3] >= 180 &&
      bd[((by + inset) * bw + bx) * 4 + 3] >= 180
    );
  };

  // Also track all skirt layers so an arm whose hand rests on the hip/skirt is never mistaken for a rear-tucked arm
  const torsoOrSkirtParts = parts.filter((p) => /^(?:body|body_inner|jacket_torso|skirt(?:_(?:waist|[lcr]))?)$/i.test(p.id));
  const inTorsoOrSkirtInterior = (gx: number, gy: number, inset = 3): boolean => {
    for (const tp of torsoOrSkirtParts) {
      const tw = tp.image.width;
      const th = tp.image.height;
      const tx = gx - Math.round(tp.x);
      const ty = gy - Math.round(tp.y);
      if (tx < inset || tx >= tw - inset || ty < inset || ty >= th - inset) continue;
      const td = tp.image.data;
      if (td[(ty * tw + tx) * 4 + 3] < 200) continue;
      if (
        td[(ty * tw + (tx - inset)) * 4 + 3] >= 160 &&
        td[(ty * tw + (tx + inset)) * 4 + 3] >= 160 &&
        td[((ty - inset) * tw + tx) * 4 + 3] >= 160 &&
        td[((ty + inset) * tw + tx) * 4 + 3] >= 160
      ) {
        return true;
      }
    }
    return false;
  };

  const backHairZ = parts.reduce((m, p) => (/^back_hair/i.test(p.id) ? Math.max(m, p.z) : m), 1);
  let nextParts = parts;
  const extendedSides: ('l' | 'r')[] = [];

  for (const side of ['l', 'r'] as const) {
    const wholeId = `arm_${side}`;
    const upperId = `arm_${side}_upper`;
    const forearmId = `arm_${side}_forearm`;
    const handId = `arm_${side}_hand`;

    const segIds = [wholeId, upperId, forearmId, handId];
    const segEntries: { idx: number; part: Part }[] = [];
    for (let i = 0; i < nextParts.length; i++) {
      if (segIds.includes(nextParts[i].id.toLowerCase())) {
        segEntries.push({ idx: i, part: nextParts[i] });
      }
    }
    if (segEntries.length === 0) continue;

    // Never tuck an arm that was explicitly occlusion-promoted above face/mouth/chest_bow
    const maxArmZ = segEntries.reduce((m, e) => Math.max(m, e.part.z), -Infinity);
    if (maxArmZ > Math.max(body.z + 2.5, 6)) continue;

    // Compute aggregate arm bounding box across all segments of this side
    let armTopY = Infinity;
    let armBotY = -Infinity;
    for (const { part } of segEntries) {
      const oy = Math.round(part.y);
      if (oy < armTopY) armTopY = oy;
      if (oy + part.image.height > armBotY) armBotY = oy + part.image.height;
    }
    const armH = armBotY - armTopY;
    if (armH < 36) continue;

    // Guard against front-crossing / hand-on-hip (akimbo) arms:
    // 1. Check whether the lower arm OR distal hand/wrist overlaps `body` OR any `skirt*` interior
    // 2. Check whether the distal bottom bends inward toward the torso compared to the mid-arm (hand-on-hip pose)
    const lowerCutY = armTopY + Math.round(armH * 0.45);
    const distalCutY = armTopY + Math.round(armH * 0.72);
    const midY0 = armTopY + Math.round(armH * 0.35);
    const midY1 = armTopY + Math.round(armH * 0.65);
    let lowerOpaque = 0;
    let lowerInTorso = 0;
    let distalOpaque = 0;
    let distalInTorso = 0;
    let midSumX = 0;
    let midCnt = 0;
    let distalSumX = 0;
    let distalCnt = 0;
    for (const { part } of segEntries) {
      const pw = part.image.width;
      const ph = part.image.height;
      const pd = part.image.data;
      const pox = Math.round(part.x);
      const poy = Math.round(part.y);
      for (let y = 0; y < ph; y++) {
        const gy = poy + y;
        const row = y * pw;
        const inMid = gy >= midY0 && gy <= midY1;
        const inLower = gy >= lowerCutY;
        const inDistal = gy >= distalCutY;
        if (!inMid && !inLower && !inDistal) continue;
        for (let x = 0; x < pw; x++) {
          if (pd[(row + x) * 4 + 3] < 140) continue;
          const gx = pox + x;
          if (inMid) {
            midSumX += gx;
            midCnt++;
          }
          if (inLower) {
            lowerOpaque++;
            if (inTorsoOrSkirtInterior(gx, gy, 3)) lowerInTorso++;
          }
          if (inDistal) {
            distalOpaque++;
            distalSumX += gx;
            distalCnt++;
            if (inTorsoOrSkirtInterior(gx, gy, 3)) distalInTorso++;
          }
        }
      }
    }
    if (lowerOpaque >= 20 && lowerInTorso >= 36 && lowerInTorso / lowerOpaque > 0.04) continue;
    if (distalOpaque >= 20 && distalInTorso >= 20 && distalInTorso / distalOpaque > 0.05) continue;
    if (midCnt >= 20 && distalCnt >= 20) {
      const midCx = midSumX / midCnt;
      const distalCx = distalSumX / distalCnt;
      const inwardShift = side === 'l' ? distalCx - midCx : midCx - distalCx;
      if (inwardShift > armH * 0.1) continue;
    }

    // Measure per-row horizontal spans across sleeve segments (exclude hand segment when subdivided)
    const sleeveSegs = segEntries.filter((e) => e.part.id.toLowerCase() !== handId);
    if (sleeveSegs.length === 0) continue;

    const rowMinX = new Int32Array(armH).fill(1e9);
    const rowMaxX = new Int32Array(armH).fill(-1e9);
    for (const { part } of sleeveSegs) {
      const pw = part.image.width;
      const ph = part.image.height;
      const pd = part.image.data;
      const pox = Math.round(part.x);
      const poy = Math.round(part.y);
      for (let y = 0; y < ph; y++) {
        const ri = poy + y - armTopY;
        if (ri < 0 || ri >= armH) continue;
        const row = y * pw;
        for (let x = 0; x < pw; x++) {
          if (pd[(row + x) * 4 + 3] < 120) continue;
          const gx = pox + x;
          if (gx < rowMinX[ri]) rowMinX[ri] = gx;
          if (gx > rowMaxX[ri]) rowMaxX[ri] = gx;
        }
      }
    }

    // Reference full sleeve width: 80th percentile of row widths across mid-to-lower sleeve [35%..78%]
    const refWidths: number[] = [];
    const refStart = Math.floor(armH * 0.35);
    const refEnd = Math.min(armH - 1, Math.ceil(armH * 0.78));
    for (let ri = refStart; ri <= refEnd; ri++) {
      if (rowMaxX[ri] < rowMinX[ri]) continue;
      const w = rowMaxX[ri] - rowMinX[ri] + 1;
      if (w >= 6) refWidths.push(w);
    }
    if (refWidths.length < 6) continue;
    refWidths.sort((a, b) => a - b);
    const refWidth = refWidths[Math.min(refWidths.length - 1, Math.floor(refWidths.length * 0.8))];
    if (refWidth < 14) continue;

    // Inward direction toward body center: left arm extends RIGHT (+1), right arm extends LEFT (-1)
    const inwardDir = side === 'l' ? 1 : -1;
    const upperEnd = Math.min(armH - 1, Math.round(armH * 0.68));
    const maxAllowedExt = Math.min(Math.round(refWidth * 1.05), Math.round(bw * 0.38));

    // Identify pinched rows in the upper arm that abut `body`'s opaque interior on their inner side
    let pinchedCount = 0;
    const targetSegs = sleeveSegs.filter((e) => {
      const lc = e.part.id.toLowerCase();
      return lc === wholeId || lc === upperId || lc === forearmId;
    });

    // Helper: check if a global row is pinched and compute its inner edge + body entry offset
    const rowInnerX = new Int32Array(armH).fill(-1);
    const rowWidthArr = new Int32Array(armH).fill(0);
    const rowEntryDx = new Int32Array(armH).fill(-1);
    const rowDeficit = new Int32Array(armH).fill(0);

    // First fill existing rows
    let firstValidRow = -1;
    let lastUpperValidRow = -1;
    for (let ri = 0; ri <= upperEnd; ri++) {
      if (rowMaxX[ri] >= rowMinX[ri]) {
        rowInnerX[ri] = side === 'l' ? rowMaxX[ri] : rowMinX[ri];
        rowWidthArr[ri] = rowMaxX[ri] - rowMinX[ri] + 1;
        if (firstValidRow < 0) firstValidRow = ri;
        lastUpperValidRow = ri;
      }
    }
    if (firstValidRow < 0 || lastUpperValidRow <= firstValidRow) continue;

    // Interpolate inner edge across short severed gaps (<= 16 rows) between shoulder cap and lower sleeve
    for (let ri = firstValidRow + 1; ri < lastUpperValidRow; ri++) {
      if (rowWidthArr[ri] > 0) continue;
      let prev = ri - 1;
      while (prev >= firstValidRow && rowWidthArr[prev] === 0) prev--;
      let next = ri + 1;
      while (next <= lastUpperValidRow && rowWidthArr[next] === 0) next++;
      if (prev >= firstValidRow && next <= lastUpperValidRow && next - prev <= 16) {
        const t = (ri - prev) / (next - prev);
        rowInnerX[ri] = Math.round(rowInnerX[prev] * (1 - t) + rowInnerX[next] * t);
      }
    }

    const startRow = Math.max(firstValidRow, Math.floor(armH * 0.04));
    const maxArmProbe = Math.max(12, Math.min(36, Math.round(Math.max(24, layout.face.w) * 0.12)));
    for (let ri = startRow; ri <= upperEnd; ri++) {
      if (rowInnerX[ri] < 0) continue;
      const curW = rowWidthArr[ri];
      if (curW >= refWidth * 0.84) continue;
      const gy = armTopY + ri;
      const ix = rowInnerX[ri];
      let entryDx = -1;
      for (let probe = 0; probe <= maxArmProbe; probe++) {
        if (inBodyInterior(ix + inwardDir * probe, gy, 2)) {
          entryDx = probe;
          break;
        }
      }
      if (entryDx < 0) continue;
      const deficit = Math.min(maxAllowedExt, Math.max(8, Math.round(refWidth - curW)));
      rowEntryDx[ri] = entryDx;
      rowDeficit[ri] = deficit;
      if (curW < refWidth * 0.62) pinchedCount++;
    }

    const minPinchedRows = Math.max(6, Math.round(armH * 0.05));
    if (pinchedCount < minPinchedRows) continue;

    // Sample clean sleeve RGB per row from the inner 1..6 opaque pixels; for razor-thin rows (< 5px wide),
    // prefer the nearest thicker sleeve row below (matching the row's own tone when present) so a shoulder skin
    // cap above never bleeds down into a pinched red/dark sleeve.
    const rowR = new Int32Array(armH).fill(-1);
    const rowG = new Int32Array(armH).fill(-1);
    const rowB = new Int32Array(armH).fill(-1);
    const thinR = new Int32Array(armH).fill(-1);
    const thinG = new Int32Array(armH).fill(-1);
    const thinB = new Int32Array(armH).fill(-1);
    for (let ri = 0; ri < armH; ri++) {
      if (rowWidthArr[ri] <= 0) continue;
      const gy = armTopY + ri;
      const ix = rowInnerX[ri];
      const maxProbe = rowWidthArr[ri] >= 5 ? 6 : Math.min(4, rowWidthArr[ri]);
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let cnt = 0;
      for (let step = 0; step < maxProbe; step++) {
        const gx = ix - inwardDir * step;
        for (const { part } of sleeveSegs) {
          const lx = gx - Math.round(part.x);
          const ly = gy - Math.round(part.y);
          if (lx < 0 || lx >= part.image.width || ly < 0 || ly >= part.image.height) continue;
          const o = (ly * part.image.width + lx) * 4;
          if (part.image.data[o + 3] >= 180) {
            sr += part.image.data[o];
            sg += part.image.data[o + 1];
            sb += part.image.data[o + 2];
            cnt++;
            break;
          }
        }
      }
      if (cnt > 0) {
        if (rowWidthArr[ri] >= 5) {
          rowR[ri] = Math.round(sr / cnt);
          rowG[ri] = Math.round(sg / cnt);
          rowB[ri] = Math.round(sb / cnt);
        } else {
          thinR[ri] = Math.round(sr / cnt);
          thinG[ri] = Math.round(sg / cnt);
          thinB[ri] = Math.round(sb / cnt);
        }
      }
    }

    for (let ri = startRow; ri <= upperEnd; ri++) {
      if (rowEntryDx[ri] < 0 || rowR[ri] >= 0) continue;
      let belowRi = -1;
      for (let rj = ri + 1; rj < armH; rj++) {
        if (rowR[rj] >= 0) {
          belowRi = rj;
          break;
        }
      }
      let aboveRi = -1;
      for (let rj = ri - 1; rj >= 0; rj--) {
        if (rowR[rj] >= 0) {
          aboveRi = rj;
          break;
        }
      }
      let srcRi = belowRi >= 0 ? belowRi : aboveRi;
      if (thinR[ri] >= 0) {
        const distTo = (idx: number) =>
          (Math.abs(thinR[ri] - rowR[idx]) + Math.abs(thinG[ri] - rowG[idx]) + Math.abs(thinB[ri] - rowB[idx])) / 3;
        if (belowRi >= 0 && aboveRi >= 0) {
          srcRi = distTo(aboveRi) + 12 < distTo(belowRi) ? aboveRi : belowRi;
        }
        // If neither thick neighbor matches this thin row's own color, trust the row's own sampled RGB
        if (srcRi < 0 || distTo(srcRi) > 65) {
          rowR[ri] = thinR[ri];
          rowG[ri] = thinG[ri];
          rowB[ri] = thinB[ri];
          continue;
        }
      }
      if (srcRi >= 0) {
        rowR[ri] = rowR[srcRi];
        rowG[ri] = rowG[srcRi];
        rowB[ri] = rowB[srcRi];
      }
    }

    // Apply extension onto each sleeve segment that covers pinched rows
    const updatedMap = new Map<number, Part>();
    let totalWritten = 0;

    for (const { idx, part } of targetSegs) {
      const pw = part.image.width;
      const ph = part.image.height;
      const pd = part.image.data;
      const pox = Math.round(part.x);
      const poy = Math.round(part.y);

      let minWriteX = pox;
      let maxWriteX = pox + pw - 1;
      let segHasRows = false;

      const segRowStart = Math.max(startRow, poy - armTopY);
      const segRowEnd = Math.min(upperEnd, poy + ph - 1 - armTopY);
      for (let ri = segRowStart; ri <= segRowEnd; ri++) {
        const entryDx = rowEntryDx[ri];
        const deficit = rowDeficit[ri];
        if (entryDx < 0 || deficit <= 0 || rowR[ri] < 0) continue;
        const gy = armTopY + ri;
        const ix = rowInnerX[ri];
        for (let step = 1; step <= entryDx + deficit; step++) {
          const gx = ix + inwardDir * step;
          if (step > entryDx && !inBodyInterior(gx, gy, 2)) break;
          if (gx < minWriteX) minWriteX = gx;
          if (gx > maxWriteX) maxWriteX = gx;
          segHasRows = true;
        }
      }
      if (!segHasRows) continue;

      const padLeft = Math.max(0, pox - minWriteX);
      const padRight = Math.max(0, maxWriteX - (pox + pw - 1));
      const newW = pw + padLeft + padRight;
      const newX = pox - padLeft;
      const outImg = createImage(newW, ph);
      for (let y = 0; y < ph; y++) {
        outImg.data.set(pd.subarray(y * pw * 4, (y + 1) * pw * 4), (y * newW + padLeft) * 4);
      }
      const od = outImg.data;
      let written = 0;

      for (let ri = segRowStart; ri <= segRowEnd; ri++) {
        const entryDx = rowEntryDx[ri];
        const deficit = rowDeficit[ri];
        if (entryDx < 0 || deficit <= 0 || rowR[ri] < 0) continue;
        const gy = armTopY + ri;
        const ly = gy - poy;
        if (ly < 0 || ly >= ph) continue;

        // Smooth RGB across ±3 neighboring rows to eliminate horizontal striping
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let cnt = 0;
        for (let rj = Math.max(0, ri - 3); rj <= Math.min(armH - 1, ri + 3); rj++) {
          if (rowR[rj] < 0) continue;
          sr += rowR[rj];
          sg += rowG[rj];
          sb += rowB[rj];
          cnt++;
        }
        const baseR = sr / Math.max(1, cnt);
        const baseG = sg / Math.max(1, cnt);
        const baseB = sb / Math.max(1, cnt);

        const ix = rowInnerX[ri];
        for (let step = 1; step <= entryDx + deficit; step++) {
          const gx = ix + inwardDir * step;
          if (step > entryDx && !inBodyInterior(gx, gy, 2)) break;
          const nx = gx - newX;
          if (nx < 0 || nx >= newW) break;
          const o = (ly * newW + nx) * 4;
          if (od[o + 3] >= 240) continue;
          const insideStep = Math.max(0, step - entryDx);
          const t = insideStep / Math.max(1, deficit);
          const fade = insideStep > deficit - 4 ? Math.max(0, (deficit - insideStep + 1) / 5) : 1;
          const shade = 1 - 0.12 * t;
          const alpha = Math.round(255 * fade);
          if (alpha <= od[o + 3]) continue;
          od[o] = Math.round(baseR * shade);
          od[o + 1] = Math.round(baseG * shade);
          od[o + 2] = Math.round(baseB * shade);
          od[o + 3] = alpha;
          written++;
        }
      }

      if (written >= 16) {
        padAlphaEdges(outImg, 4, 16);
        // Preserve the original anatomical shoulder pivot so extending inward never shifts rotation center
        const preservedPivot =
          part.pivot ??
          (part.id.toLowerCase() === wholeId || part.id.toLowerCase() === upperId
            ? { x: side === 'l' ? pox + pw * 0.92 : pox + pw * 0.08, y: poy + ph * 0.08 }
            : undefined);
        updatedMap.set(idx, {
          ...part,
          image: outImg,
          x: newX,
          ...(preservedPivot ? { pivot: preservedPivot } : {}),
        });
        totalWritten += written;
      }
    }

    if (totalWritten < 16) continue;

    if (nextParts === parts) nextParts = [...parts];
    for (const [idx, updated] of updatedMap) nextParts[idx] = updated;

    // Tuck rear-occluded pinched arm cleanly behind `body` so extended sleeve stays 100% hidden at rest pose
    const needsTuck = segEntries.some((e) => nextParts[e.idx].z >= body.z);
    if (needsTuck) {
      const baseZ = Number(Math.max(backHairZ + 0.1, body.z - 0.14).toFixed(2));
      for (const { idx } of segEntries) {
        const cur = nextParts[idx];
        const lc = cur.id.toLowerCase();
        const offset = lc === handId ? 0.06 : lc === forearmId ? 0.03 : 0;
        const z = Number(Math.min(body.z - 0.02, baseZ + offset).toFixed(2));
        nextParts[idx] = { ...cur, z };
      }
    }

    extendedSides.push(side);
  }

  void layout;
  return { parts: nextParts, extendedSides };
}

/**
 * Harmonically erases residual eye ghosts (blue/colored iris arcs, dark lash lines) and mouth ghosts
 * left on `face` / `face_base` under the placed `eye_*` and `mouth*` footprints, so blinking, gaze,
 * and lip-sync never reveal baked-in duplicate features underneath. Mutates `face` in place without
 * altering its alpha silhouette, and skips regions that are already clean skin.
 */
export function cleanFaceFeatureResidue(
  face: RawImage,
  faceX: number,
  faceY: number,
  featureBoxes: readonly Box[],
  opts: { minDiff?: number; iterations?: number } = {},
): boolean {
  if (!featureBoxes.length) return false;
  const minDiff = opts.minDiff ?? 16;
  const iterations = opts.iterations ?? 72;
  const fw = face.width;
  const fh = face.height;
  const fd = face.data;
  if (fw < 8 || fh < 8) return false;

  const fox = Math.round(faceX);
  const foy = Math.round(faceY);
  let cleanedAny = false;

  for (const box of featureBoxes) {
    const pad = Math.max(3, Math.min(8, Math.round(Math.min(box.w, box.h) * 0.16)));
    const ring = pad + 6;
    const x0 = Math.max(1, Math.floor(box.x) - pad - fox);
    const y0 = Math.max(1, Math.floor(box.y) - pad - foy);
    const x1 = Math.min(fw - 2, Math.ceil(box.x + box.w) + pad - fox);
    const y1 = Math.min(fh - 2, Math.ceil(box.y + box.h) + pad - foy);
    if (x1 <= x0 + 2 || y1 <= y0 + 2) continue;

    // Sample clean surrounding skin ring outside [x0..x1, y0..y1] within `ring` px
    const rx0 = Math.max(0, x0 - ring);
    const ry0 = Math.max(0, y0 - ring);
    const rx1 = Math.min(fw - 1, x1 + ring);
    const ry1 = Math.min(fh - 1, y1 + ring);

    const ringR: number[] = [];
    const ringG: number[] = [];
    const ringB: number[] = [];
    for (let y = ry0; y <= ry1; y++) {
      for (let x = rx0; x <= rx1; x++) {
        if (x >= x0 && x <= x1 && y >= y0 && y <= y1) continue;
        const o = (y * fw + x) * 4;
        if (fd[o + 3] < 210) continue;
        ringR.push(fd[o]);
        ringG.push(fd[o + 1]);
        ringB.push(fd[o + 2]);
      }
    }
    if (ringR.length < 16) continue;
    ringR.sort((a, b) => a - b);
    ringG.sort((a, b) => a - b);
    ringB.sort((a, b) => a - b);
    const mid = Math.floor(ringR.length * 0.55);
    const skinR = ringR[mid];
    const skinG = ringG[mid];
    const skinB = ringB[mid];

    // Check whether the interior actually contains non-skin residue (colored iris, dark lash, or lip mark)
    let residuePx = 0;
    let totalIn = 0;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const o = (y * fw + x) * 4;
        if (fd[o + 3] < 200) continue;
        totalIn++;
        const diff = (Math.abs(fd[o] - skinR) + Math.abs(fd[o + 1] - skinG) + Math.abs(fd[o + 2] - skinB)) / 3;
        // Also catch colored blue/cool iris ghosts even if luminance is similar to pale skin
        const coolShift = fd[o + 2] - fd[o] - (skinB - skinR);
        if (diff >= minDiff || coolShift >= 14) residuePx++;
      }
    }
    if (totalIn < 12 || residuePx < Math.max(6, Math.round(totalIn * 0.03))) continue;

    // Harmonically diffuse surrounding skin into the interior mask
    const px0 = Math.max(0, x0 - 2);
    const py0 = Math.max(0, y0 - 2);
    const px1 = Math.min(fw - 1, x1 + 2);
    const py1 = Math.min(fh - 1, y1 + 2);
    const rw = px1 - px0 + 1;
    const rh = py1 - py0 + 1;
    const mask = new Uint8Array(rw * rh);
    const bufR = new Float32Array(rw * rh);
    const bufG = new Float32Array(rw * rh);
    const bufB = new Float32Array(rw * rh);

    for (let y = 0; y < rh; y++) {
      const fy = py0 + y;
      for (let x = 0; x < rw; x++) {
        const fx = px0 + x;
        const idx = y * rw + x;
        const o = (fy * fw + fx) * 4;
        const inside = fx >= x0 && fx <= x1 && fy >= y0 && fy <= y1 && fd[o + 3] >= 180;
        if (inside) {
          mask[idx] = 1;
          bufR[idx] = skinR;
          bufG[idx] = skinG;
          bufB[idx] = skinB;
        } else if (fd[o + 3] >= 180) {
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

    const omega = 1.45;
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
      const fy = py0 + y;
      const row = y * rw;
      for (let x = 0; x < rw; x++) {
        const idx = row + x;
        if (!mask[idx]) continue;
        // Soft 2px blend at box border so lighting transitions seamlessly
        const edge = Math.min(px0 + x - x0, x1 - (px0 + x), py0 + y - y0, y1 - (py0 + y));
        const w = edge === 0 ? 0.5 : edge === 1 ? 0.85 : 1;
        const o = (fy * fw + (px0 + x)) * 4;
        fd[o] = Math.max(0, Math.min(255, Math.round(fd[o] * (1 - w) + bufR[idx] * w)));
        fd[o + 1] = Math.max(0, Math.min(255, Math.round(fd[o + 1] * (1 - w) + bufG[idx] * w)));
        fd[o + 2] = Math.max(0, Math.min(255, Math.round(fd[o + 2] * (1 - w) + bufB[idx] * w)));
      }
    }
    cleanedAny = true;
  }

  return cleanedAny;
}

/** Collects bounding boxes of dedicated `eye_l`, `eye_r`, and `mouth` feature groups from a part list for face residue cleanup. */
export function facialFeatureBoxesOf(parts: readonly Part[]): Box[] {
  const groups: RegExp[] = [
    /^eye_l(?:_(?:sclera|iris|pupil|lashes(?:_upper|_lower)?))?$/i,
    /^eye_r(?:_(?:sclera|iris|pupil|lashes(?:_upper|_lower)?))?$/i,
    /^(mouth|mouth_lip|mouth_closed|mouth_lip_upper|mouth_lip_lower)$/i,
  ];
  const boxes: Box[] = [];
  for (const re of groups) {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const p of parts) {
      if (!re.test(p.id)) continue;
      if (p.x < x0) x0 = p.x;
      if (p.y < y0) y0 = p.y;
      if (p.x + p.image.width > x1) x1 = p.x + p.image.width;
      if (p.y + p.image.height > y1) y1 = p.y + p.image.height;
    }
    if (x1 > x0 && y1 > y0) boxes.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
  }
  return boxes;
}

export interface HairRootExtendResult {
  parts: Part[];
  extendedIds: string[];
}

/**
 * Prevents split hair seams & floating bust-cut hair voids during head turns and hair sway:
 * 1. Extends the top root of `hair_tip_{l,r}` upward strictly behind its upper `hair_side_{l,r}` / `front_hair` occluder
 *    and extends the top root of `hair_side_{l,r}` upward strictly behind `front_hair*` / `headwear` (2px inset, zero rest leak).
 * 2. For `hair_tip_{l,r}` whose inner edge was cut diagonally along `body`'s outer bust/shoulder silhouette (without crossing
 *    over the front chest), tucks it cleanly behind `body` and extends its cut inner edge strictly inside `body`'s opaque interior.
 * Front cheek-framing edges of `hair_side_{l,r}` are NEVER filled inward so foreground hair wisps remain crisp & transparent.
 */
export function extendHairRootsUnderParent(parts: Part[], layout: Layout): HairRootExtendResult {
  let nextParts = parts;
  const extendedIds: string[] = [];

  const opaqueInAny = (occluders: Part[], gx: number, gy: number, inset = 2): boolean => {
    for (const occ of occluders) {
      const ow = occ.image.width;
      const oh = occ.image.height;
      const od = occ.image.data;
      const lx = gx - Math.round(occ.x);
      const ly = gy - Math.round(occ.y);
      if (lx < inset || lx >= ow - inset || ly < inset || ly >= oh - inset) continue;
      if (od[(ly * ow + lx) * 4 + 3] < 200) continue;
      if (
        od[(ly * ow + (lx - inset)) * 4 + 3] >= 165 &&
        od[(ly * ow + (lx + inset)) * 4 + 3] >= 165 &&
        od[((ly - inset) * ow + lx) * 4 + 3] >= 165
      ) {
        return true;
      }
    }
    return false;
  };

  // Pass 1: Upward hidden root extension under overlying parent hair/headwear
  const rootConfigs: { id: string; parentRe: RegExp; heightRatio: number; minH: number; maxH: number }[] = [
    { id: 'hair_tip_l', parentRe: /^(hair_side_l|front_hair(?:_[lcr])?|hair_bangs)$/i, heightRatio: 0.22, minH: 14, maxH: 44 },
    { id: 'hair_tip_r', parentRe: /^(hair_side_r|front_hair(?:_[lcr])?|hair_bangs)$/i, heightRatio: 0.22, minH: 14, maxH: 44 },
    { id: 'hair_side_l', parentRe: /^(front_hair(?:_[lcr])?|hair_bangs|headwear)$/i, heightRatio: 0.18, minH: 12, maxH: 36 },
    { id: 'hair_side_r', parentRe: /^(front_hair(?:_[lcr])?|hair_bangs|headwear)$/i, heightRatio: 0.18, minH: 12, maxH: 36 },
  ];

  for (const cfg of rootConfigs) {
    const idx = nextParts.findIndex((p) => p.id.toLowerCase() === cfg.id);
    if (idx < 0) continue;
    const child = nextParts[idx];
    const parents = nextParts.filter((p) => cfg.parentRe.test(p.id) && p.z > child.z);
    if (parents.length === 0) continue;

    const cw = child.image.width;
    const ch = child.image.height;
    const cd = child.image.data;
    const cox = Math.round(child.x);
    const coy = Math.round(child.y);
    if (cw < 6 || ch < 12) continue;

    const extHeight = Math.max(cfg.minH, Math.min(cfg.maxH, Math.round(layout.face.h * cfg.heightRatio)));
    const scanMaxLocalY = Math.min(ch - 1, Math.max(12, Math.round(ch * 0.35)));
    const colTopY = new Int32Array(cw).fill(-1);
    const colEntryDy = new Int32Array(cw).fill(-1);
    const colR = new Uint8Array(cw);
    const colG = new Uint8Array(cw);
    const colB = new Uint8Array(cw);
    let minWriteY = coy;
    let activeCols = 0;

    for (let lx = 0; lx < cw; lx++) {
      let topLocal = -1;
      for (let ly = 0; ly <= scanMaxLocalY; ly++) {
        if (cd[(ly * cw + lx) * 4 + 3] >= 160) {
          topLocal = ly;
          break;
        }
      }
      if (topLocal < 0) continue;
      const gx = cox + lx;
      const topGlobalY = coy + topLocal;
      let entryDy = -1;
      for (let probe = 0; probe <= 10; probe++) {
        if (opaqueInAny(parents, gx, topGlobalY - probe, 2)) {
          entryDy = probe;
          break;
        }
      }
      if (entryDy < 0) continue;

      let sr = 0;
      let sg = 0;
      let sb = 0;
      let cnt = 0;
      for (let dy = 0; dy <= 5; dy++) {
        const sy = topLocal + dy;
        if (sy >= ch) break;
        const o = (sy * cw + lx) * 4;
        if (cd[o + 3] >= 180) {
          sr += cd[o];
          sg += cd[o + 1];
          sb += cd[o + 2];
          cnt++;
        }
      }
      if (cnt === 0) continue;
      colTopY[lx] = topGlobalY;
      colEntryDy[lx] = entryDy;
      colR[lx] = Math.round(sr / cnt);
      colG[lx] = Math.round(sg / cnt);
      colB[lx] = Math.round(sb / cnt);
      activeCols++;

      const startDy = entryDy <= 4 ? 1 : entryDy;
      for (let dy = startDy; dy <= entryDy + extHeight; dy++) {
        const gy = topGlobalY - dy;
        if (dy > entryDy && !opaqueInAny(parents, gx, gy, 2)) break;
        if (gy < minWriteY) minWriteY = gy;
      }
    }

    if (activeCols < 4) continue;

    const padTop = Math.max(0, coy - minWriteY);
    const newH = ch + padTop;
    const newY = coy - padTop;
    const outImg = createImage(cw, newH);
    for (let y = 0; y < ch; y++) {
      outImg.data.set(cd.subarray(y * cw * 4, (y + 1) * cw * 4), (y + padTop) * cw * 4);
    }
    const od = outImg.data;
    let written = 0;

    for (let lx = 0; lx < cw; lx++) {
      const topGlobalY = colTopY[lx];
      const entryDy = colEntryDy[lx];
      if (topGlobalY < 0 || entryDy < 0) continue;
      const gx = cox + lx;
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let cnt = 0;
      for (let j = Math.max(0, lx - 2); j <= Math.min(cw - 1, lx + 2); j++) {
        if (colTopY[j] < 0) continue;
        sr += colR[j];
        sg += colG[j];
        sb += colB[j];
        cnt++;
      }
      const baseR = sr / Math.max(1, cnt);
      const baseG = sg / Math.max(1, cnt);
      const baseB = sb / Math.max(1, cnt);

      const startDy = entryDy <= 4 ? 1 : entryDy;
      for (let dy = startDy; dy <= entryDy + extHeight; dy++) {
        const gy = topGlobalY - dy;
        if (dy > entryDy && !opaqueInAny(parents, gx, gy, 2)) break;
        const ny = gy - newY;
        if (ny < 0 || ny >= newH) break;
        const o = (ny * cw + lx) * 4;
        if (od[o + 3] >= 240) continue;
        const insideDy = Math.max(0, dy - entryDy);
        const t = insideDy / extHeight;
        const fade = insideDy > extHeight - 4 ? Math.max(0, (extHeight - insideDy + 1) / 5) : 1;
        const shade = 1 - 0.08 * t;
        const alpha = Math.round(255 * fade);
        if (alpha <= od[o + 3]) continue;
        od[o] = Math.round(baseR * shade);
        od[o + 1] = Math.round(baseG * shade);
        od[o + 2] = Math.round(baseB * shade);
        od[o + 3] = alpha;
        written++;
      }
    }

    if (written >= 16) {
      padAlphaEdges(outImg, 4, 16);
      if (nextParts === parts) nextParts = [...parts];
      nextParts[idx] = { ...child, image: outImg, y: newY };
      extendedIds.push(child.id);
    }
  }

  // Pass 2: Rear-tucked `hair_tip_{l,r}` carved along `body`'s outer bust/shoulder edge -> tuck behind `body` & extend inward
  const body = nextParts.find((p) => /^(body|body_inner|jacket_torso)$/i.test(p.id));
  if (body && body.image.width >= 16 && body.image.height >= 16) {
    const backHairZ = nextParts.reduce((m, p) => (/^back_hair/i.test(p.id) ? Math.max(m, p.z) : m), 1);
    const bodyArr = [body];
    for (const side of ['l', 'r'] as const) {
      const tipId = `hair_tip_${side}`;
      const idx = nextParts.findIndex((p) => p.id.toLowerCase() === tipId);
      if (idx < 0) continue;
      const tip = nextParts[idx];
      const tw = tip.image.width;
      const th = tip.image.height;
      const td = tip.image.data;
      const tox = Math.round(tip.x);
      const toy = Math.round(tip.y);
      if (tw < 8 || th < 20) continue;

      // Skip tips that genuinely drape over the front interior of `body`
      let opaqueCount = 0;
      let inBodyCount = 0;
      for (let y = 0; y < th; y++) {
        const gy = toy + y;
        const row = y * tw;
        for (let x = 0; x < tw; x++) {
          if (td[(row + x) * 4 + 3] < 140) continue;
          opaqueCount++;
          if (opaqueInAny(bodyArr, tox + x, gy, 5)) inBodyCount++;
        }
      }
      if (opaqueCount < 24 || inBodyCount / opaqueCount > 0.14) continue;

      const inwardDir = side === 'l' ? 1 : -1;
      const extWidth = Math.max(12, Math.min(32, Math.round(layout.face.w * 0.16)));
      const rowInnerX = new Int32Array(th).fill(-1);
      const rowEntryDx = new Int32Array(th).fill(-1);
      const rowR = new Int32Array(th).fill(-1);
      const rowG = new Int32Array(th).fill(-1);
      const rowB = new Int32Array(th).fill(-1);
      let abutRows = 0;
      let minWriteX = tox;
      let maxWriteX = tox + tw - 1;

      for (let ly = 0; ly < th; ly++) {
        let minX = tw;
        let maxX = -1;
        const row = ly * tw;
        for (let lx = 0; lx < tw; lx++) {
          if (td[(row + lx) * 4 + 3] >= 140) {
            if (lx < minX) minX = lx;
            if (lx > maxX) maxX = lx;
          }
        }
        if (maxX < minX) continue;
        const innerLocal = side === 'l' ? maxX : minX;
        const ix = tox + innerLocal;
        const gy = toy + ly;
        let entryDx = -1;
        for (let probe = 0; probe <= 6; probe++) {
          if (opaqueInAny(bodyArr, ix + inwardDir * probe, gy, 2)) {
            entryDx = probe;
            break;
          }
        }
        if (entryDx < 0) continue;

        let sr = 0;
        let sg = 0;
        let sb = 0;
        let cnt = 0;
        for (let s = 0; s < 5; s++) {
          const sx = innerLocal - inwardDir * s;
          if (sx < 0 || sx >= tw) break;
          const o = (row + sx) * 4;
          if (td[o + 3] >= 160) {
            sr += td[o];
            sg += td[o + 1];
            sb += td[o + 2];
            cnt++;
          }
        }
        if (cnt === 0) continue;
        rowInnerX[ly] = ix;
        rowEntryDx[ly] = entryDx;
        rowR[ly] = Math.round(sr / cnt);
        rowG[ly] = Math.round(sg / cnt);
        rowB[ly] = Math.round(sb / cnt);
        abutRows++;

        const startStep = entryDx <= 3 ? 1 : entryDx;
        for (let step = startStep; step <= entryDx + extWidth; step++) {
          const gx = ix + inwardDir * step;
          if (step > entryDx && !opaqueInAny(bodyArr, gx, gy, 2)) break;
          if (gx < minWriteX) minWriteX = gx;
          if (gx > maxWriteX) maxWriteX = gx;
        }
      }

      if (abutRows < Math.max(8, Math.round(th * 0.12))) continue;

      const padLeft = Math.max(0, tox - minWriteX);
      const padRight = Math.max(0, maxWriteX - (tox + tw - 1));
      const newW = tw + padLeft + padRight;
      const newX = tox - padLeft;
      const outImg = createImage(newW, th);
      for (let y = 0; y < th; y++) {
        outImg.data.set(td.subarray(y * tw * 4, (y + 1) * tw * 4), (y * newW + padLeft) * 4);
      }
      const od = outImg.data;
      let written = 0;

      for (let ly = 0; ly < th; ly++) {
        const ix = rowInnerX[ly];
        const entryDx = rowEntryDx[ly];
        if (ix < 0 || entryDx < 0) continue;
        const gy = toy + ly;
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let cnt = 0;
        for (let rj = Math.max(0, ly - 2); rj <= Math.min(th - 1, ly + 2); rj++) {
          if (rowR[rj] < 0) continue;
          sr += rowR[rj];
          sg += rowG[rj];
          sb += rowB[rj];
          cnt++;
        }
        const baseR = sr / Math.max(1, cnt);
        const baseG = sg / Math.max(1, cnt);
        const baseB = sb / Math.max(1, cnt);

        const startStep = entryDx <= 3 ? 1 : entryDx;
        for (let step = startStep; step <= entryDx + extWidth; step++) {
          const gx = ix + inwardDir * step;
          if (step > entryDx && !opaqueInAny(bodyArr, gx, gy, 2)) break;
          const nx = gx - newX;
          if (nx < 0 || nx >= newW) break;
          const o = (ly * newW + nx) * 4;
          if (od[o + 3] >= 240) continue;
          const insideStep = Math.max(0, step - entryDx);
          const t = insideStep / extWidth;
          const fade = insideStep > extWidth - 4 ? Math.max(0, (extWidth - insideStep + 1) / 5) : 1;
          const shade = 1 - 0.12 * t;
          const alpha = Math.round(255 * fade);
          if (alpha <= od[o + 3]) continue;
          od[o] = Math.round(baseR * shade);
          od[o + 1] = Math.round(baseG * shade);
          od[o + 2] = Math.round(baseB * shade);
          od[o + 3] = alpha;
          written++;
        }
      }

      if (written >= 16) {
        padAlphaEdges(outImg, 4, 16);
        if (nextParts === parts) nextParts = [...parts];
        const neck = nextParts.find((p) => p.id === 'neck');
        const upperZ = neck && neck.z < body.z ? neck.z : body.z;
        const tuckedZ =
          tip.z >= upperZ
            ? upperZ > backHairZ + 0.04
              ? Number((backHairZ + (upperZ - backHairZ) * 0.5).toFixed(2))
              : Number((upperZ - 0.12).toFixed(2))
            : tip.z;
        nextParts[idx] = { ...tip, image: outImg, x: newX, z: tuckedZ };
        const lowIdx = nextParts.findIndex((p) => p.id.toLowerCase() === `${tipId}_low`);
        if (lowIdx >= 0 && nextParts[lowIdx].z >= upperZ) {
          const lowZ = tuckedZ > backHairZ + 0.04 ? Number(Math.max(backHairZ + 0.02, tuckedZ - 0.04).toFixed(2)) : Number((tuckedZ - 0.04).toFixed(2));
          nextParts[lowIdx] = { ...nextParts[lowIdx], z: lowZ };
        }
        if (!extendedIds.includes(tip.id)) extendedIds.push(tip.id);
      }
    }
  }

  return { parts: nextParts, extendedIds };
}

export interface DuplicateLimbCarveResult {
  parts: Part[];
  carvedIds: string[];
}

/**
 * Erases duplicate legs and protruding hanging hands accidentally left behind on `body` (or `skirt`)
 * when dedicated `leg_l` / `leg_r` or `arm_l` / `arm_r` layers already exist, eliminating ghost double
 * thighs and double hands when limbs swing during idle or animation.
 *
 * Strictly guards torso clothing and white hem trim: only carves `body` leg duplicates below the skirt hem
 * (or matching leg RGB below the upper waist) and outer-protruding hand duplicates matching distal hand RGB.
 */
export function carveDuplicateLimbsFromBody(parts: Part[], layout: Layout): DuplicateLimbCarveResult {
  let nextParts = parts;
  const carvedIds: string[] = [];

  const legParts = parts.filter((p) => /^leg_[lr](?:_(?:thigh|calf|foot))?$/i.test(p.id));
  const bodyIdx = parts.findIndex((p) => /^(body|body_inner|jacket_torso)$/i.test(p.id));
  const skirtIdx = parts.findIndex((p) => /^skirt$/i.test(p.id));

  // Build a combined dilated mask + nearest-pixel RGB lookup for a set of limb parts
  const buildLimbField = (
    limbs: { part: Part; yStartLocal?: number }[],
    pad: number,
  ): {
    x0: number;
    y0: number;
    w: number;
    h: number;
    mask: Uint8Array;
    rgb: Uint8Array;
    medR: number;
    medG: number;
    medB: number;
    area: number;
  } | null => {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const { part, yStartLocal } of limbs) {
      const sy0 = Math.max(0, yStartLocal ?? 0);
      if (sy0 >= part.image.height) continue;
      x0 = Math.min(x0, Math.floor(part.x) - pad);
      y0 = Math.min(y0, Math.floor(part.y + sy0) - pad);
      x1 = Math.max(x1, Math.ceil(part.x + part.image.width) + pad);
      y1 = Math.max(y1, Math.ceil(part.y + part.image.height) + pad);
    }
    if (!(x1 > x0 && y1 > y0)) return null;
    const w = x1 - x0;
    const h = y1 - y0;
    if (w * h > 16_000_000) return null;

    const raw = new Uint8Array(w * h);
    const rgb = new Uint8Array(w * h * 3);
    const rVals: number[] = [];
    const gVals: number[] = [];
    const bVals: number[] = [];
    let area = 0;

    for (const { part, yStartLocal } of limbs) {
      const pw = part.image.width;
      const ph = part.image.height;
      const pd = part.image.data;
      const pox = Math.round(part.x);
      const poy = Math.round(part.y);
      const sy0 = Math.max(0, yStartLocal ?? 0);
      for (let y = sy0; y < ph; y++) {
        const fy = poy + y - y0;
        if (fy < 0 || fy >= h) continue;
        const pRow = y * pw;
        const fRow = fy * w;
        for (let x = 0; x < pw; x++) {
          const po = (pRow + x) * 4;
          if (pd[po + 3] < 140) continue;
          const fx = pox + x - x0;
          if (fx < 0 || fx >= w) continue;
          const fi = fRow + fx;
          raw[fi] = 1;
          rgb[fi * 3] = pd[po];
          rgb[fi * 3 + 1] = pd[po + 1];
          rgb[fi * 3 + 2] = pd[po + 2];
          if ((area & 7) === 0) {
            rVals.push(pd[po]);
            gVals.push(pd[po + 1]);
            bVals.push(pd[po + 2]);
          }
          area++;
        }
      }
    }
    if (area < 24 || rVals.length === 0) return null;
    rVals.sort((a, b) => a - b);
    gVals.sort((a, b) => a - b);
    bVals.sort((a, b) => a - b);
    const mid = Math.floor(rVals.length / 2);
    const medR = rVals[mid];
    const medG = gVals[mid];
    const medB = bVals[mid];

    // Separable dilation of mask by `pad` pixels + propagate nearest RGB outward into the dilated halo
    const mask = new Uint8Array(raw);
    if (pad > 0) {
      const horiz = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) {
        const row = y * w;
        let sum = 0;
        for (let x = 0; x < Math.min(w, pad + 1); x++) sum += raw[row + x];
        for (let x = 0; x < w; x++) {
          if (sum > 0) horiz[row + x] = 1;
          if (x - pad >= 0) sum -= raw[row + x - pad];
          if (x + pad + 1 < w) sum += raw[row + x + pad + 1];
        }
      }
      for (let x = 0; x < w; x++) {
        let sum = 0;
        for (let y = 0; y < Math.min(h, pad + 1); y++) sum += horiz[y * w + x];
        for (let y = 0; y < h; y++) {
          if (sum > 0) mask[y * w + x] = 1;
          if (y - pad >= 0) sum -= horiz[(y - pad) * w + x];
          if (y + pad + 1 < h) sum += horiz[(y + pad + 1) * w + x];
        }
      }
      // Fill halo RGB with limb median RGB where raw === 0
      for (let i = 0; i < w * h; i++) {
        if (mask[i] && !raw[i]) {
          rgb[i * 3] = medR;
          rgb[i * 3 + 1] = medG;
          rgb[i * 3 + 2] = medB;
        }
      }
    }

    return { x0, y0, w, h, mask, rgb, medR, medG, medB, area };
  };

  const medianClothRgb = (part: Part, maxFracY = 0.55): [number, number, number] | null => {
    const { width: w, height: h, data: d } = part.image;
    const yEnd = Math.max(1, Math.floor(h * maxFracY));
    const rs: number[] = [];
    const gs: number[] = [];
    const bs: number[] = [];
    for (let y = 0; y < yEnd; y += 2) {
      const row = y * w;
      for (let x = 0; x < w; x += 2) {
        const o = (row + x) * 4;
        if (d[o + 3] < 200) continue;
        rs.push(d[o]);
        gs.push(d[o + 1]);
        bs.push(d[o + 2]);
      }
    }
    if (rs.length < 16) return null;
    rs.sort((a, b) => a - b);
    gs.sort((a, b) => a - b);
    bs.sort((a, b) => a - b);
    const mid = Math.floor(rs.length / 2);
    return [rs[mid], gs[mid], bs[mid]];
  };

  // 1. Carve duplicate legs off `skirt` (only if skirt painted legs extending deep below hem in leg skin color) and off `body`
  if (legParts.length > 0) {
    const legField = buildLimbField(
      legParts.map((part) => ({ part })),
      10,
    );
    if (legField) {
      // 1A. Optional carve on `skirt` when skirt accidentally includes bare thighs hanging far below the skirt cloth
      if (skirtIdx >= 0) {
        const skirt = nextParts[skirtIdx];
        const clothRgb = medianClothRgb(skirt, 0.5);
        const clothVsLeg = clothRgb
          ? (Math.abs(clothRgb[0] - legField.medR) + Math.abs(clothRgb[1] - legField.medG) + Math.abs(clothRgb[2] - legField.medB)) / 3
          : 0;
        const legSpanH = Math.max(...legParts.map((p) => p.y + p.image.height)) - Math.min(...legParts.map((p) => p.y));
        const skirtBot = skirt.y + skirt.image.height;
        const legBot = Math.max(...legParts.map((p) => p.y + p.image.height));
        if (clothRgb && clothVsLeg >= 48 && skirtBot >= legBot - legSpanH * 0.45) {
          const sw = skirt.image.width;
          const sh = skirt.image.height;
          const sd = skirt.image.data;
          const sox = Math.round(skirt.x);
          const soy = Math.round(skirt.y);
          const minLocalY = Math.floor(sh * 0.45);
          const cand = new Uint8Array(sw * sh);
          let candCount = 0;

          for (let y = minLocalY; y < sh; y++) {
            const gy = soy + y;
            const fy = gy - legField.y0;
            if (fy < 0 || fy >= legField.h) continue;
            const sRow = y * sw;
            const fRow = fy * legField.w;
            for (let x = 0; x < sw; x++) {
              const so = (sRow + x) * 4;
              if (sd[so + 3] < 24) continue;
              const gx = sox + x;
              const fx = gx - legField.x0;
              if (fx < 0 || fx >= legField.w) continue;
              const fi = fRow + fx;
              if (!legField.mask[fi]) continue;
              const sr = sd[so];
              const sg = sd[so + 1];
              const sb = sd[so + 2];
              // Avoid white fur hem trim: require closer leg-color agreement and non-pure-white unless leg itself is pure white
              const legDiff =
                (Math.abs(sr - legField.rgb[fi * 3]) +
                  Math.abs(sg - legField.rgb[fi * 3 + 1]) +
                  Math.abs(sb - legField.rgb[fi * 3 + 2])) /
                3;
              const clothDiff = (Math.abs(sr - clothRgb[0]) + Math.abs(sg - clothRgb[1]) + Math.abs(sb - clothRgb[2])) / 3;
              const isPureWhiteTrim = sr >= 238 && sg >= 238 && sb >= 238 && Math.max(sr, sg, sb) - Math.min(sr, sg, sb) <= 10;
              if (legDiff <= 34 && clothDiff >= 48 && !isPureWhiteTrim) {
                cand[sRow + x] = 1;
                candCount++;
              }
            }
          }

          if (candCount >= Math.max(80, Math.round(legField.area * 0.14))) {
            // Flood-fill only from candidate pixels touching skirt's outer/bottom transparent boundary
            const carve = new Uint8Array(sw * sh);
            const stack = new Int32Array(sw * sh);
            let sp = 0;
            for (let y = minLocalY; y < sh; y++) {
              const row = y * sw;
              for (let x = 0; x < sw; x++) {
                const idx = row + x;
                if (!cand[idx]) continue;
                const touchesEdge =
                  y === sh - 1 ||
                  x === 0 ||
                  x === sw - 1 ||
                  sd[(idx - 1) * 4 + 3] < 24 ||
                  sd[(idx + 1) * 4 + 3] < 24 ||
                  sd[(idx + sw) * 4 + 3] < 24;
                if (touchesEdge && !carve[idx]) {
                  carve[idx] = 1;
                  stack[sp++] = idx;
                }
              }
            }
            while (sp > 0) {
              const p = stack[--sp];
              const x = p % sw;
              const y = (p / sw) | 0;
              if (x > 0 && cand[p - 1] && !carve[p - 1]) { carve[p - 1] = 1; stack[sp++] = p - 1; }
              if (x < sw - 1 && cand[p + 1] && !carve[p + 1]) { carve[p + 1] = 1; stack[sp++] = p + 1; }
              if (y > minLocalY && cand[p - sw] && !carve[p - sw]) { carve[p - sw] = 1; stack[sp++] = p - sw; }
              if (y < sh - 1 && cand[p + sw] && !carve[p + sw]) { carve[p + sw] = 1; stack[sp++] = p + sw; }
            }
            let carvedPx = 0;
            for (let i = 0; i < sw * sh; i++) {
              if (carve[i]) carvedPx++;
            }
            if (carvedPx >= 80) {
              const outImg = createImage(sw, sh);
              outImg.data.set(sd);
              for (let i = 0; i < sw * sh; i++) {
                if (carve[i]) outImg.data[i * 4 + 3] = 0;
              }
              const trimmed = trimTransparent(outImg);
              if (trimmed) {
                padAlphaEdges(trimmed.image, 4, 16);
                if (nextParts === parts) nextParts = [...parts];
                nextParts[skirtIdx] = {
                  ...skirt,
                  image: trimmed.image,
                  x: sox + trimmed.dx,
                  y: soy + trimmed.dy,
                };
                carvedIds.push(skirt.id);
              }
            }
          }
        }
      }

      // 1B. Carve duplicate legs off `body`
      if (bodyIdx >= 0) {
        const body = nextParts[bodyIdx];
        const skirt = skirtIdx >= 0 ? nextParts[skirtIdx] : null;
        const bw = body.image.width;
        const bh = body.image.height;
        const bd = body.image.data;
        const box = Math.round(body.x);
        const boy = Math.round(body.y);

        // Per-column bottom opaque Y of `skirt` in body's local X coords
        const skirtBotCol = skirt ? new Int32Array(bw).fill(-1) : null;
        if (skirt && skirtBotCol) {
          const sw = skirt.image.width;
          const sh = skirt.image.height;
          const sd = skirt.image.data;
          const sox = Math.round(skirt.x);
          const soy = Math.round(skirt.y);
          for (let lx = 0; lx < bw; lx++) {
            const sx = box + lx - sox;
            if (sx < 0 || sx >= sw) continue;
            for (let sy = sh - 1; sy >= 0; sy--) {
              if (sd[(sy * sw + sx) * 4 + 3] >= 120) {
                skirtBotCol[lx] = soy + sy;
                break;
              }
            }
          }
        }

        const waistCutY = skirt ? Math.round(skirt.y + skirt.image.height * 0.42) : Math.round(boy + bh * 0.55);
        const carve = new Uint8Array(bw * bh);
        let overlapCount = 0;

        for (let y = 0; y < bh; y++) {
          const gy = boy + y;
          if (gy < waistCutY) continue;
          const fy = gy - legField.y0;
          if (fy < 0 || fy >= legField.h) continue;
          const bRow = y * bw;
          const fRow = fy * legField.w;
          for (let x = 0; x < bw; x++) {
            const bo = (bRow + x) * 4;
            if (bd[bo + 3] < 24) continue;
            const gx = box + x;
            const fx = gx - legField.x0;
            if (fx < 0 || fx >= legField.w) continue;
            const fi = fRow + fx;
            if (!legField.mask[fi]) continue;

            const belowSkirtHem = skirtBotCol !== null && skirtBotCol[x] >= 0 && gy >= skirtBotCol[x] - 8;
            const legDiff =
              (Math.abs(bd[bo] - legField.rgb[fi * 3]) +
                Math.abs(bd[bo + 1] - legField.rgb[fi * 3 + 1]) +
                Math.abs(bd[bo + 2] - legField.rgb[fi * 3 + 2])) /
              3;
            const medDiff =
              (Math.abs(bd[bo] - legField.medR) + Math.abs(bd[bo + 1] - legField.medG) + Math.abs(bd[bo + 2] - legField.medB)) / 3;
            const matchesLeg = Math.min(legDiff, medDiff) <= (skirt ? 58 : 46);
            if (belowSkirtHem || matchesLeg) {
              carve[bRow + x] = 1;
              overlapCount++;
            }
          }
        }

        if (overlapCount >= Math.max(64, Math.round(legField.area * 0.08))) {
          const outImg = createImage(bw, bh);
          outImg.data.set(bd);
          for (let i = 0; i < bw * bh; i++) {
            if (carve[i]) outImg.data[i * 4 + 3] = 0;
          }
          const trimmed = trimTransparent(outImg);
          if (trimmed) {
            padAlphaEdges(trimmed.image, 4, 16);
            if (nextParts === parts) nextParts = [...parts];
            nextParts[bodyIdx] = {
              ...body,
              image: trimmed.image,
              x: box + trimmed.dx,
              y: boy + trimmed.dy,
            };
            carvedIds.push(body.id);
          }
        }
      }
    }
  }

  // 2. Carve outer-protruding duplicate hanging hands left on `body` or `skirt` when dedicated arm/hand layers exist
  const targetIndices = [bodyIdx, skirtIdx].filter((i) => i >= 0);
  for (const side of ['l', 'r'] as const) {
    const handPart = nextParts.find((p) => p.id.toLowerCase() === `arm_${side}_hand`);
    const wholeArm = !handPart ? nextParts.find((p) => p.id.toLowerCase() === `arm_${side}`) : undefined;
    const distalLimbs: { part: Part; yStartLocal?: number }[] = handPart
      ? [{ part: handPart }]
      : wholeArm
        ? [{ part: wholeArm, yStartLocal: Math.floor(wholeArm.image.height * 0.65) }]
        : [];
    if (distalLimbs.length === 0) continue;

    const handField = buildLimbField(distalLimbs, 14);
    if (!handField) continue;

    for (const tIdx of targetIndices) {
      const target = nextParts[tIdx];
      const clothRgb = medianClothRgb(target, 0.6);
      if (!clothRgb) continue;
      const clothVsHand =
        (Math.abs(clothRgb[0] - handField.medR) + Math.abs(clothRgb[1] - handField.medG) + Math.abs(clothRgb[2] - handField.medB)) / 3;
      if (clothVsHand < 42) continue;

      const tw = target.image.width;
      const th = target.image.height;
      const td = target.image.data;
      const tox = Math.round(target.x);
      const toy = Math.round(target.y);
      const centerX = tox + tw / 2;

      // Only look on the outer side of the torso so a front-crossing hand resting on the hip/chest is never touched
      const cand = new Uint8Array(tw * th);
      let candCount = 0;
      let totalOpaque = 0;
      for (let y = 0; y < th; y++) {
        const gy = toy + y;
        const fy = gy - handField.y0;
        const row = y * tw;
        for (let x = 0; x < tw; x++) {
          const to = (row + x) * 4;
          if (td[to + 3] < 24) continue;
          totalOpaque++;
          if (fy < 0 || fy >= handField.h) continue;
          const gx = tox + x;
          const onOuterSide = side === 'r' ? gx >= centerX + tw * 0.16 : gx <= centerX - tw * 0.16;
          if (!onOuterSide) continue;
          const fx = gx - handField.x0;
          if (fx < 0 || fx >= handField.w) continue;
          const fi = fy * handField.w + fx;
          if (!handField.mask[fi]) continue;
          const tr = td[to];
          const tg = td[to + 1];
          const tb = td[to + 2];
          const handDiff =
            (Math.abs(tr - handField.rgb[fi * 3]) +
              Math.abs(tg - handField.rgb[fi * 3 + 1]) +
              Math.abs(tb - handField.rgb[fi * 3 + 2])) /
            3;
          const medDiff =
            (Math.abs(tr - handField.medR) + Math.abs(tg - handField.medG) + Math.abs(tb - handField.medB)) / 3;
          const clothDiff = (Math.abs(tr - clothRgb[0]) + Math.abs(tg - clothRgb[1]) + Math.abs(tb - clothRgb[2])) / 3;
          if (Math.min(handDiff, medDiff) <= 56 && clothDiff >= 42) {
            cand[row + x] = 1;
            candCount++;
          }
        }
      }

      if (candCount < 24 || candCount > totalOpaque * 0.18) continue;

      // Keep only outer-protruding blobs connected to target's transparent exterior boundary (never punch an interior hole)
      const carve = new Uint8Array(tw * th);
      const stack = new Int32Array(tw * th);
      let sp = 0;
      for (let y = 0; y < th; y++) {
        const row = y * tw;
        for (let x = 0; x < tw; x++) {
          const idx = row + x;
          if (!cand[idx]) continue;
          const touchesExterior =
            x === 0 ||
            x === tw - 1 ||
            y === 0 ||
            y === th - 1 ||
            td[(idx - 1) * 4 + 3] < 24 ||
            td[(idx + 1) * 4 + 3] < 24 ||
            td[(idx - tw) * 4 + 3] < 24 ||
            td[(idx + tw) * 4 + 3] < 24;
          if (touchesExterior && !carve[idx]) {
            carve[idx] = 1;
            stack[sp++] = idx;
          }
        }
      }
      while (sp > 0) {
        const p = stack[--sp];
        const x = p % tw;
        const y = (p / tw) | 0;
        if (x > 0 && cand[p - 1] && !carve[p - 1]) { carve[p - 1] = 1; stack[sp++] = p - 1; }
        if (x < tw - 1 && cand[p + 1] && !carve[p + 1]) { carve[p + 1] = 1; stack[sp++] = p + 1; }
        if (y > 0 && cand[p - tw] && !carve[p - tw]) { carve[p - tw] = 1; stack[sp++] = p - tw; }
        if (y < th - 1 && cand[p + tw] && !carve[p + tw]) { carve[p + tw] = 1; stack[sp++] = p + tw; }
      }
      let carvedPx = 0;
      for (let i = 0; i < tw * th; i++) {
        if (carve[i]) carvedPx++;
      }
      if (carvedPx < 24) continue;

      const outImg = createImage(tw, th);
      outImg.data.set(td);
      for (let i = 0; i < tw * th; i++) {
        if (carve[i]) outImg.data[i * 4 + 3] = 0;
      }
      const trimmed = trimTransparent(outImg);
      if (trimmed) {
        padAlphaEdges(trimmed.image, 4, 16);
        if (nextParts === parts) nextParts = [...parts];
        nextParts[tIdx] = {
          ...target,
          image: trimmed.image,
          x: tox + trimmed.dx,
          y: toy + trimmed.dy,
        };
        if (!carvedIds.includes(target.id)) carvedIds.push(target.id);
      }
    }
  }

  // 3. Carve outer-protruding duplicate shoulder caps / off-shoulder sleeves left on `body` when a front arm
  // (`arm_{l,r}_upper` or `arm_{l,r}` with `z > body.z`) already owns the outer shoulder & sleeve.
  // Uses each row's own medial arm edge minus a generous tucked underlap so curved puff sleeves never carve
  // outside the sleeve silhouette or strip away chest-arm overlap.
  if (bodyIdx >= 0) {
    const underlap = Math.max(10, Math.min(24, Math.round(layout.face.w * 0.1)));
    for (const side of ['l', 'r'] as const) {
      const body = nextParts[bodyIdx];
      const upperArm =
        nextParts.find((p) => p.id.toLowerCase() === `arm_${side}_upper`) ??
        nextParts.find((p) => p.id.toLowerCase() === `arm_${side}`);
      if (!upperArm || upperArm.z <= body.z) continue;

      const isWholeArm = upperArm.id.toLowerCase() === `arm_${side}`;
      const uH = upperArm.image.height;
      const uW = upperArm.image.width;
      const uD = upperArm.image.data;
      const uOx = Math.round(upperArm.x);
      const uOy = Math.round(upperArm.y);
      const upperSpanRows = isWholeArm ? Math.max(16, Math.ceil(uH * 0.45)) : uH;

      // Measure per-row medial (inner) edge of `upperArm` so curved/sloped shoulders keep full underlap everywhere
      const rowMedialX = new Int32Array(upperSpanRows).fill(-1);
      let validRows = 0;
      for (let y = 0; y < upperSpanRows; y++) {
        const row = y * uW;
        if (side === 'l') {
          for (let x = uW - 1; x >= 0; x--) {
            if (uD[(row + x) * 4 + 3] >= 140) {
              rowMedialX[y] = uOx + x;
              validRows++;
              break;
            }
          }
        } else {
          for (let x = 0; x < uW; x++) {
            if (uD[(row + x) * 4 + 3] >= 140) {
              rowMedialX[y] = uOx + x;
              validRows++;
              break;
            }
          }
        }
      }
      if (validRows < 10) continue;

      // Keep dilation strictly smaller than `underlap` so carving can never reach outside the arm's medial edge
      const shoulderField = buildLimbField([{ part: upperArm }], 4);
      if (!shoulderField) continue;

      const bw = body.image.width;
      const bh = body.image.height;
      const bd = body.image.data;
      const box = Math.round(body.x);
      const boy = Math.round(body.y);
      const upperMaxGy = uOy + upperSpanRows - 1;

      const cand = new Uint8Array(bw * bh);
      let candCount = 0;
      let totalBodyOpaque = 0;
      for (let y = 0; y < bh; y++) {
        const gy = boy + y;
        const armY = gy - uOy;
        const fy = gy - shoulderField.y0;
        const row = y * bw;
        const medialHere = armY >= 0 && armY < upperSpanRows ? rowMedialX[armY] : -1;
        for (let x = 0; x < bw; x++) {
          const bo = (row + x) * 4;
          if (bd[bo + 3] < 24) continue;
          totalBodyOpaque++;
          if (gy > upperMaxGy || medialHere < 0 || fy < 0 || fy >= shoulderField.h) continue;
          const gx = box + x;
          // Strictly lateral to THIS row's medial shoulder edge minus tucked underlap (never opens a seam crack)
          const isLateralOverhang = side === 'l' ? gx < medialHere - underlap : gx > medialHere + underlap;
          if (!isLateralOverhang) continue;
          const fx = gx - shoulderField.x0;
          if (fx < 0 || fx >= shoulderField.w) continue;
          const fi = fy * shoulderField.w + fx;
          if (!shoulderField.mask[fi]) continue;
          const armDiff =
            (Math.abs(bd[bo] - shoulderField.rgb[fi * 3]) +
              Math.abs(bd[bo + 1] - shoulderField.rgb[fi * 3 + 1]) +
              Math.abs(bd[bo + 2] - shoulderField.rgb[fi * 3 + 2])) /
            3;
          if (armDiff <= 54) {
            cand[row + x] = 1;
            candCount++;
          }
        }
      }

      if (candCount < 32 || candCount > totalBodyOpaque * 0.28) continue;

      // Flood-fill only from `body`'s outer lateral boundary so interior torso pixels can never be hollowed
      const carve = new Uint8Array(bw * bh);
      const stack = new Int32Array(bw * bh);
      let sp = 0;
      for (let y = 0; y < bh; y++) {
        const row = y * bw;
        for (let x = 0; x < bw; x++) {
          const idx = row + x;
          if (!cand[idx]) continue;
          const touchesOuter =
            x === 0 ||
            x === bw - 1 ||
            y === 0 ||
            y === bh - 1 ||
            bd[(idx - 1) * 4 + 3] < 24 ||
            bd[(idx + 1) * 4 + 3] < 24 ||
            bd[(idx - bw) * 4 + 3] < 24 ||
            bd[(idx + bw) * 4 + 3] < 24;
          if (touchesOuter && !carve[idx]) {
            carve[idx] = 1;
            stack[sp++] = idx;
          }
        }
      }
      while (sp > 0) {
        const p = stack[--sp];
        const x = p % bw;
        const y = (p / bw) | 0;
        if (x > 0 && cand[p - 1] && !carve[p - 1]) { carve[p - 1] = 1; stack[sp++] = p - 1; }
        if (x < bw - 1 && cand[p + 1] && !carve[p + 1]) { carve[p + 1] = 1; stack[sp++] = p + 1; }
        if (y > 0 && cand[p - bw] && !carve[p - bw]) { carve[p - bw] = 1; stack[sp++] = p - bw; }
        if (y < bh - 1 && cand[p + bw] && !carve[p + bw]) { carve[p + bw] = 1; stack[sp++] = p + bw; }
      }
      let carvedPx = 0;
      for (let i = 0; i < bw * bh; i++) {
        if (carve[i]) carvedPx++;
      }
      if (carvedPx < 32) continue;

      const outImg = createImage(bw, bh);
      outImg.data.set(bd);
      for (let i = 0; i < bw * bh; i++) {
        if (carve[i]) outImg.data[i * 4 + 3] = 0;
      }
      const trimmed = trimTransparent(outImg);
      if (trimmed) {
        padAlphaEdges(trimmed.image, 4, 16);
        if (nextParts === parts) nextParts = [...parts];
        nextParts[bodyIdx] = {
          ...body,
          image: trimmed.image,
          x: box + trimmed.dx,
          y: boy + trimmed.dy,
        };
        if (!carvedIds.includes(body.id)) carvedIds.push(body.id);
      }
    }
  }

  return { parts: nextParts, carvedIds };
}

const CLOSED_EYE_VARIANT_RE = /^eye_[lr]_(?:closed|smile)$/i;
const CLOSED_MOUTH_VARIANT_RE = /^mouth_smile$/i;
const STARRY_EYE_VARIANT_RE = /^eye_[lr]_starry$/i;
const MOUTH_VARIANT_HARMONIZE_RE = /^mouth_(?:open|a|i|o|pout|lip_open)$/i;
const RESIDUAL_BODY_ACC_RE = /^acc_(?:soft|hard)_body_res\d+$/i;
const LIMB_PART_RE = /^(?:arm_[lr](?:_(?:upper|forearm|hand))?|leg_[lr](?:_(?:thigh|calf|foot))?)$/i;

function isBareSkinRgb(r: number, g: number, b: number): boolean {
  const maxC = Math.max(r, g, b);
  const minC = Math.min(r, g, b);
  // Exclude pure neutral white fur / highlights / paper
  if (minC >= 235 && maxC - minC <= 12) return false;
  const luma = 0.299 * r + 0.587 * g + 0.114 * b;
  const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
  return luma >= 145 && sat <= 0.42 && r >= g - 8 && r >= b - 12;
}

/**
 * Harmonizes AI-generated facial expression variants (`eye_*_closed`, `eye_*_smile`, `eye_*_starry`, and
 * `mouth_a/i/o/open/smile`) against the exact local skin colour of `face` directly underneath:
 * - On `closed` / `smile` eyes, strips warm peachy eyelid skin rectangles away from the dark lash strokes
 *   while colour-matching the soft 1–4px halo hugging the lashes to the underlying `face` skin tone.
 * - On `starry` eyes and open mouth variants, harmonizes any warm outer skin margin pixels to the underlying
 *   `face` skin tone so cool porcelain characters never show mismatched orange/warm rims during expressions.
 */
export function harmonizeFaceVariantsToFace(parts: Part[]): { parts: Part[]; harmonizedIds: string[] } {
  const face = parts.find((p) => p.id === 'face' || p.id === 'face_base');
  if (!face) return { parts, harmonizedIds: [] };

  const fw = face.image.width;
  const fh = face.image.height;
  const fd = face.image.data;
  const fox = Math.round(face.x);
  const foy = Math.round(face.y);

  // Estimate median face skin RGB from the central facial region
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  const fx0 = Math.floor(fw * 0.2);
  const fx1 = Math.ceil(fw * 0.8);
  const fy0 = Math.floor(fh * 0.25);
  const fy1 = Math.ceil(fh * 0.82);
  const fStep = Math.max(1, Math.floor(Math.sqrt(((fx1 - fx0) * (fy1 - fy0)) / 900)));
  for (let y = fy0; y < fy1; y += fStep) {
    const row = y * fw;
    for (let x = fx0; x < fx1; x += fStep) {
      const o = (row + x) * 4;
      if (fd[o + 3] < 200) continue;
      rs.push(fd[o]);
      gs.push(fd[o + 1]);
      bs.push(fd[o + 2]);
    }
  }
  if (rs.length < 16) return { parts, harmonizedIds: [] };
  rs.sort((a, b) => a - b);
  gs.sort((a, b) => a - b);
  bs.sort((a, b) => a - b);
  const mid = rs.length >> 1;
  const faceMedR = rs[mid];
  const faceMedG = gs[mid];
  const faceMedB = bs[mid];
  const faceMedLuma = 0.299 * faceMedR + 0.587 * faceMedG + 0.114 * faceMedB;

  const sampleFace = (gx: number, gy: number): [number, number, number, boolean] => {
    const fx = gx - fox;
    const fy = gy - foy;
    if (fx >= 0 && fx < fw && fy >= 0 && fy < fh) {
      const fo = (fy * fw + fx) * 4;
      if (fd[fo + 3] >= 160) return [fd[fo], fd[fo + 1], fd[fo + 2], true];
    }
    return [faceMedR, faceMedG, faceMedB, false];
  };

  let nextParts = parts;
  const harmonizedIds: string[] = [];

  for (let pIdx = 0; pIdx < parts.length; pIdx++) {
    const part = parts[pIdx];
    const isClosedEye = CLOSED_EYE_VARIANT_RE.test(part.id);
    const isClosedMouth = !isClosedEye && CLOSED_MOUTH_VARIANT_RE.test(part.id);
    const isStarryEye = !isClosedEye && !isClosedMouth && STARRY_EYE_VARIANT_RE.test(part.id);
    const isMouthVar = !isClosedEye && !isClosedMouth && !isStarryEye && MOUTH_VARIANT_HARMONIZE_RE.test(part.id);
    if (!isClosedEye && !isClosedMouth && !isStarryEye && !isMouthVar) continue;

    const { width: w, height: h, data: sd } = part.image;
    const ox = Math.round(part.x);
    const oy = Math.round(part.y);
    const total = w * h;

    if (isClosedMouth) {
      // Closed smile line (`mouth_smile`): detect opaque rectangular chin/cheek skin sticker painted around the lips
      // by sampling the variant's own outer border colour, then keep only the lip strokes + soft 3px halo.
      const brs: number[] = [];
      const bgs: number[] = [];
      const bbs: number[] = [];
      let borderTotal = 0;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (x > 1 && x < w - 2 && y > 1 && y < h - 2) continue;
          borderTotal++;
          const o = (y * w + x) * 4;
          if (sd[o + 3] < 40) continue;
          brs.push(sd[o]);
          bgs.push(sd[o + 1]);
          bbs.push(sd[o + 2]);
        }
      }
      // Only strip when an opaque skin-like sticker fills a meaningful share of the outer border
      if (brs.length < Math.max(12, Math.round(borderTotal * 0.25))) continue;
      brs.sort((a, b) => a - b);
      bgs.sort((a, b) => a - b);
      bbs.sort((a, b) => a - b);
      const bMid = brs.length >> 1;
      const bgR = brs[bMid];
      const bgG = bgs[bMid];
      const bgB = bbs[bMid];
      const bgLuma = 0.299 * bgR + 0.587 * bgG + 0.114 * bgB;
      const bgMax = Math.max(bgR, bgG, bgB);
      const bgMin = Math.min(bgR, bgG, bgB);
      const bgSat = bgMax > 0 ? (bgMax - bgMin) / bgMax : 0;
      if (bgLuma < 140 || bgSat > 0.45) continue;

      const dist = new Uint8Array(total);
      dist.fill(255);
      const queue = new Int32Array(total);
      let qh = 0;
      let qt = 0;
      let lipCoreCount = 0;
      let opaqueCount = 0;

      for (let y = 0; y < h; y++) {
        const row = y * w;
        for (let x = 0; x < w; x++) {
          const idx = row + x;
          const o = idx * 4;
          const a = sd[o + 3];
          if (a < 20) continue;
          opaqueCount++;
          const r = sd[o];
          const g = sd[o + 1];
          const b = sd[o + 2];
          const luma = 0.299 * r + 0.587 * g + 0.114 * b;
          const bgDiff = Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB);
          const lipTint = r - g - (bgR - bgG);
          const isLip = a >= 40 && (luma < bgLuma - 14 || bgDiff >= 32 || lipTint >= 12);
          if (isLip) {
            dist[idx] = 0;
            queue[qt++] = idx;
            lipCoreCount++;
          }
        }
      }

      if (lipCoreCount < 10 || opaqueCount < 24) continue;

      while (qh < qt) {
        const cur = queue[qh++];
        const d = dist[cur];
        if (d >= 4) continue;
        const x = cur % w;
        const y = (cur / w) | 0;
        const nd = d + 1;
        if (x > 0 && dist[cur - 1] > nd) { dist[cur - 1] = nd; queue[qt++] = cur - 1; }
        if (x < w - 1 && dist[cur + 1] > nd) { dist[cur + 1] = nd; queue[qt++] = cur + 1; }
        if (y > 0 && dist[cur - w] > nd) { dist[cur - w] = nd; queue[qt++] = cur - w; }
        if (y < h - 1 && dist[cur + w] > nd) { dist[cur + w] = nd; queue[qt++] = cur + w; }
      }

      const outImg = createImage(w, h);
      outImg.data.set(sd);
      const od = outImg.data;
      let changed = 0;

      for (let y = 0; y < h; y++) {
        const gy = oy + y;
        const row = y * w;
        for (let x = 0; x < w; x++) {
          const idx = row + x;
          const o = idx * 4;
          const a = od[o + 3];
          if (a === 0 || dist[idx] === 0) continue;
          const [fr, fg, fb, onFace] = sampleFace(ox + x, gy);
          if (!onFace) continue;
          const d = dist[idx];
          if (d > 3) {
            od[o + 3] = 0;
            changed++;
          } else {
            const alphaScale = d === 1 ? 0.72 : d === 2 ? 0.36 : 0.12;
            const fLuma = 0.299 * fr + 0.587 * fg + 0.114 * fb;
            const luma = 0.299 * od[o] + 0.587 * od[o + 1] + 0.114 * od[o + 2];
            const shadeRatio = Math.min(1.02, luma / Math.max(1, fLuma));
            od[o] = Math.round(od[o] * 0.25 + Math.min(255, fr * shadeRatio) * 0.75);
            od[o + 1] = Math.round(od[o + 1] * 0.25 + Math.min(255, fg * shadeRatio) * 0.75);
            od[o + 2] = Math.round(od[o + 2] * 0.25 + Math.min(255, fb * shadeRatio) * 0.75);
            od[o + 3] = Math.round(a * alphaScale);
            changed++;
          }
        }
      }

      if (changed > 0) {
        const trimmed = trimTransparent(outImg);
        if (trimmed) {
          padAlphaEdges(trimmed.image, 4, 16);
          if (nextParts === parts) nextParts = [...parts];
          nextParts[pIdx] = {
            ...part,
            image: trimmed.image,
            x: ox + trimmed.dx,
            y: oy + trimmed.dy,
          };
          harmonizedIds.push(part.id);
        }
      }
      continue;
    }

    if (isClosedEye) {
      // 1. Identify dark lash / crease strokes vs painted warm eyelid skin patches
      const dist = new Uint8Array(total);
      dist.fill(255);
      const queue = new Int32Array(total);
      let qh = 0;
      let qt = 0;
      let lashCoreCount = 0;
      let opaqueCount = 0;

      for (let y = 0; y < h; y++) {
        const gy = oy + y;
        const row = y * w;
        for (let x = 0; x < w; x++) {
          const idx = row + x;
          const o = idx * 4;
          const a = sd[o + 3];
          if (a < 20) continue;
          opaqueCount++;
          const [fr, fg, fb] = sampleFace(ox + x, gy);
          const fLuma = 0.299 * fr + 0.587 * fg + 0.114 * fb;
          const r = sd[o];
          const g = sd[o + 1];
          const b = sd[o + 2];
          const luma = 0.299 * r + 0.587 * g + 0.114 * b;
          const isLash = a >= 40 && (luma < fLuma - 34 || luma < faceMedLuma - 38 || Math.max(r, g, b) < 150);
          if (isLash) {
            dist[idx] = 0;
            queue[qt++] = idx;
            lashCoreCount++;
          }
        }
      }

      // Guard: only strip eyelid skin blocks when real dark lash strokes exist (never erase white/pastel lashes)
      if (lashCoreCount < 12 || opaqueCount < 24) continue;

      // 2. Bounded BFS up to 5px from dark lash strokes
      while (qh < qt) {
        const cur = queue[qh++];
        const d = dist[cur];
        if (d >= 5) continue;
        const x = cur % w;
        const y = (cur / w) | 0;
        const nd = d + 1;
        if (x > 0 && dist[cur - 1] > nd) { dist[cur - 1] = nd; queue[qt++] = cur - 1; }
        if (x < w - 1 && dist[cur + 1] > nd) { dist[cur + 1] = nd; queue[qt++] = cur + 1; }
        if (y > 0 && dist[cur - w] > nd) { dist[cur - w] = nd; queue[qt++] = cur - w; }
        if (y < h - 1 && dist[cur + w] > nd) { dist[cur + w] = nd; queue[qt++] = cur + w; }
      }

      const outImg = createImage(w, h);
      outImg.data.set(sd);
      const od = outImg.data;
      let changed = 0;

      for (let y = 0; y < h; y++) {
        const gy = oy + y;
        const row = y * w;
        for (let x = 0; x < w; x++) {
          const idx = row + x;
          const o = idx * 4;
          const a = od[o + 3];
          if (a === 0) continue;
          const d = dist[idx];
          if (d === 0) continue; // Keep crisp lash core pixels untouched

          const [fr, fg, fb, onFace] = sampleFace(ox + x, gy);
          if (!onFace) continue;
          const fLuma = 0.299 * fr + 0.587 * fg + 0.114 * fb;
          const r = od[o];
          const g = od[o + 1];
          const b = od[o + 2];
          const luma = 0.299 * r + 0.587 * g + 0.114 * b;
          const maxC = Math.max(r, g, b);
          const minC = Math.min(r, g, b);
          const sat = maxC > 0 ? (maxC - minC) / maxC : 0;

          if (luma >= fLuma - 34 && sat <= 0.58) {
            // Bright / warm eyelid skin patch painted around the closed lash
            if (d > 4) {
              od[o + 3] = 0;
              changed++;
            } else {
              const alphaScale = d === 1 ? 0.78 : d === 2 ? 0.45 : d === 3 ? 0.18 : 0.06;
              const shadeRatio = Math.min(1.02, luma / Math.max(1, fLuma));
              const tr = Math.min(255, Math.round(fr * shadeRatio));
              const tg = Math.min(255, Math.round(fg * shadeRatio));
              const tb = Math.min(255, Math.round(fb * shadeRatio));
              od[o] = Math.round(r * 0.25 + tr * 0.75);
              od[o + 1] = Math.round(g * 0.25 + tg * 0.75);
              od[o + 2] = Math.round(b * 0.25 + tb * 0.75);
              od[o + 3] = Math.round(a * alphaScale);
              changed++;
            }
          } else if (luma >= fLuma - 56 && sat <= 0.55) {
            // Soft warm eyelid shading right next to lash: shift colour temperature toward local face skin
            const shadeRatio = Math.min(1, luma / Math.max(1, fLuma));
            const tr = Math.round(fr * shadeRatio);
            const tg = Math.round(fg * shadeRatio);
            const tb = Math.round(fb * shadeRatio);
            od[o] = Math.round(r * 0.4 + tr * 0.6);
            od[o + 1] = Math.round(g * 0.4 + tg * 0.6);
            od[o + 2] = Math.round(b * 0.4 + tb * 0.6);
            if (d > 4) od[o + 3] = Math.round(a * 0.35);
            changed++;
          }
        }
      }

      if (changed > 0) {
        const trimmed = trimTransparent(outImg);
        if (trimmed) {
          padAlphaEdges(trimmed.image, 4, 16);
          if (nextParts === parts) nextParts = [...parts];
          nextParts[pIdx] = {
            ...part,
            image: trimmed.image,
            x: ox + trimmed.dx,
            y: oy + trimmed.dy,
          };
          harmonizedIds.push(part.id);
        }
      }
      continue;
    }

    // Starry eyes & mouth variants: harmonize outer skin-rim pixels (within 4px of exterior transparent edge)
    // to the exact underlying face skin tone so no warm/peach collar appears around the feature.
    const edgeDist = new Uint8Array(total);
    edgeDist.fill(255);
    const queue = new Int32Array(total);
    let qh = 0;
    let qt = 0;
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const idx = row + x;
        if (sd[idx * 4 + 3] < 24) continue;
        const onBoundary =
          x === 0 ||
          x === w - 1 ||
          y === 0 ||
          y === h - 1 ||
          sd[(idx - 1) * 4 + 3] < 24 ||
          sd[(idx + 1) * 4 + 3] < 24 ||
          sd[(idx - w) * 4 + 3] < 24 ||
          sd[(idx + w) * 4 + 3] < 24;
        if (onBoundary) {
          edgeDist[idx] = 0;
          queue[qt++] = idx;
        }
      }
    }
    while (qh < qt) {
      const cur = queue[qh++];
      const d = edgeDist[cur];
      if (d >= 4) continue;
      const x = cur % w;
      const y = (cur / w) | 0;
      const nd = d + 1;
      if (x > 0 && sd[(cur - 1) * 4 + 3] >= 24 && edgeDist[cur - 1] > nd) { edgeDist[cur - 1] = nd; queue[qt++] = cur - 1; }
      if (x < w - 1 && sd[(cur + 1) * 4 + 3] >= 24 && edgeDist[cur + 1] > nd) { edgeDist[cur + 1] = nd; queue[qt++] = cur + 1; }
      if (y > 0 && sd[(cur - w) * 4 + 3] >= 24 && edgeDist[cur - w] > nd) { edgeDist[cur - w] = nd; queue[qt++] = cur - w; }
      if (y < h - 1 && sd[(cur + w) * 4 + 3] >= 24 && edgeDist[cur + w] > nd) { edgeDist[cur + w] = nd; queue[qt++] = cur + w; }
    }

    const outImg = createImage(w, h);
    outImg.data.set(sd);
    const od = outImg.data;
    let changed = 0;

    for (let y = 0; y < h; y++) {
      const gy = oy + y;
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const idx = row + x;
        const d = edgeDist[idx];
        if (d > 4) continue;
        const o = idx * 4;
        const a = od[o + 3];
        if (a < 24) continue;
        const [fr, fg, fb, onFace] = sampleFace(ox + x, gy);
        if (!onFace) continue;

        const r = od[o];
        const g = od[o + 1];
        const b = od[o + 2];
        const maxC = Math.max(r, g, b);
        const minC = Math.min(r, g, b);
        const luma = 0.299 * r + 0.587 * g + 0.114 * b;
        const fLuma = 0.299 * fr + 0.587 * fg + 0.114 * fb;
        const sat = maxC > 0 ? (maxC - minC) / maxC : 0;

        // Protect white sclera/teeth, dark lashes/lip lines, vivid crimson mouth interior, and vivid iris pixels
        if (minC >= 230 && maxC - minC <= 18) continue;
        if (luma < fLuma - 42) continue;
        if (isMouthVar && r - g > 38 && luma < 185) continue;
        if (isStarryEye && sat > 0.36) continue;

        // Only harmonize skin-like rim pixels whose colour meaningfully differs from local face skin
        const toneDiff = (Math.abs(r - fr) + Math.abs(g - fg) + Math.abs(b - fb)) / 3;
        if (sat <= 0.44 && toneDiff >= 10) {
          const mix = d <= 1 ? 0.78 : d === 2 ? 0.58 : d === 3 ? 0.38 : 0.2;
          const shadeRatio = Math.min(1.04, luma / Math.max(1, fLuma));
          const tr = Math.min(255, Math.round(fr * shadeRatio));
          const tg = Math.min(255, Math.round(fg * shadeRatio));
          const tb = Math.min(255, Math.round(fb * shadeRatio));
          od[o] = Math.round(r * (1 - mix) + tr * mix);
          od[o + 1] = Math.round(g * (1 - mix) + tg * mix);
          od[o + 2] = Math.round(b * (1 - mix) + tb * mix);
          if (d === 0 && luma >= fLuma - 18) od[o + 3] = Math.round(a * 0.55);
          changed++;
        }
      }
    }

    if (changed > 0) {
      padAlphaEdges(outImg, 4, 16);
      if (nextParts === parts) nextParts = [...parts];
      nextParts[pIdx] = { ...part, image: outImg };
      harmonizedIds.push(part.id);
    }
  }

  return { parts: nextParts, harmonizedIds };
}

/**
 * Drops bogus residual body accessories (`acc_soft_body_res*` / `acc_hard_body_res*`) that actually captured a
 * duplicate hand/cuff overlapping `arm_*` or a bare thigh-skin shard overlapping `leg_*`, while keeping genuine
 * ornamental brooches, bows, and charms intact.
 */
export function pruneBogusResidualLimbAccessories(parts: Part[]): { parts: Part[]; removedIds: string[] } {
  const candidates = parts.filter((p) => RESIDUAL_BODY_ACC_RE.test(p.id));
  if (candidates.length === 0) return { parts, removedIds: [] };

  const limbs = parts.filter((p) => LIMB_PART_RE.test(p.id));
  const removeSet = new Set<string>();

  for (const acc of candidates) {
    const aw = acc.image.width;
    const ah = acc.image.height;
    const ad = acc.image.data;
    const aox = Math.round(acc.x);
    const aoy = Math.round(acc.y);
    const pad = 10;

    // Build local dilated limb coverage mask aligned to `acc`'s bounding box
    const limbCov = new Uint8Array(aw * ah);
    for (const limb of limbs) {
      const lw = limb.image.width;
      const lh = limb.image.height;
      const ld = limb.image.data;
      const lox = Math.round(limb.x);
      const loy = Math.round(limb.y);
      const gx0 = Math.max(aox - pad, lox);
      const gy0 = Math.max(aoy - pad, loy);
      const gx1 = Math.min(aox + aw + pad, lox + lw);
      const gy1 = Math.min(aoy + ah + pad, loy + lh);
      if (gx1 <= gx0 || gy1 <= gy0) continue;

      const step = 2;
      for (let gy = gy0; gy < gy1; gy += step) {
        const lRow = (gy - loy) * lw;
        for (let gx = gx0; gx < gx1; gx += step) {
          if (ld[(lRow + (gx - lox)) * 4 + 3] < 48) continue;
          const ax0 = Math.max(0, gx - aox - pad);
          const ay0 = Math.max(0, gy - aoy - pad);
          const ax1 = Math.min(aw - 1, gx - aox + pad);
          const ay1 = Math.min(ah - 1, gy - aoy + pad);
          for (let ay = ay0; ay <= ay1; ay++) {
            const aRow = ay * aw;
            for (let ax = ax0; ax <= ax1; ax++) limbCov[aRow + ax] = 1;
          }
        }
      }
    }

    let opaque = 0;
    let skinPx = 0;
    let limbOverlapPx = 0;
    for (let y = 0; y < ah; y++) {
      const row = y * aw;
      for (let x = 0; x < aw; x++) {
        const o = (row + x) * 4;
        if (ad[o + 3] < 48) continue;
        opaque++;
        if (limbCov[row + x]) limbOverlapPx++;
        if (isBareSkinRgb(ad[o], ad[o + 1], ad[o + 2])) skinPx++;
      }
    }
    if (opaque === 0) {
      removeSet.add(acc.id);
      continue;
    }
    const skinRatio = skinPx / opaque;
    const limbOverlapRatio = limbOverlapPx / opaque;
    if (limbOverlapRatio >= 0.22 || skinRatio >= 0.42) {
      removeSet.add(acc.id);
    }
  }

  if (removeSet.size === 0) return { parts, removedIds: [] };
  return {
    parts: parts.filter((p) => !removeSet.has(p.id)),
    removedIds: [...removeSet],
  };
}

const TORSO_SKIRT_OCCLUDABLE_RE =
  /^(?:body|body_inner|jacket_torso|skirt(?:_(?:waist|[lcr]))?|leg_[lr](?:_(?:thigh|calf|foot))?|chest_bow|waist_ornament|face|face_base)$/i;
const FRONT_OVERLAY_BOUND_RE = /^(?:waist_ornament|front_hair(?:_[lcr])?|hair_side_[lr](?:_low)?|hair_tip_[lr](?:_low)?|headwear)$/i;

/**
 * Post-subdivision Z-order verification for articulated arm segments (`arm_{l,r}_hand`, `arm_{l,r}_forearm`):
 * even when an arm's upper shoulder sits behind the torso/collar (`arm_*_upper.z < body.z`), if the forearm or
 * hand visibly occludes `body` / `skirt*` / `face` in the original `source` illustration (e.g. hand on hip or
 * raised hand), promote that distal segment cleanly above the occluded layers while staying below any layer
 * (such as `waist_ornament` or draping hair) that still occludes the hand.
 */
export function promoteOccludingArmSegments(parts: Part[], source: RawImage): { parts: Part[]; promotedIds: string[] } {
  let nextParts = parts;
  const promotedIds: string[] = [];

  for (const side of ['l', 'r'] as const) {
    for (const segName of ['forearm', 'hand'] as const) {
      const segId = `arm_${side}_${segName}`;
      const idx = nextParts.findIndex((p) => p.id.toLowerCase() === segId);
      if (idx < 0) continue;
      const seg = nextParts[idx];

      let maxOccludedZ = seg.z;
      let minOccludingZ = Infinity;

      for (const other of nextParts) {
        if (other === seg || other.z <= seg.z || isDynamicVariantId(other.id)) continue;
        if (other.blendMode && other.blendMode !== 'normal') continue;
        if (other.clippingId) continue;
        const canOccludeOther = TORSO_SKIRT_OCCLUDABLE_RE.test(other.id);
        const canBoundSeg = FRONT_OVERLAY_BOUND_RE.test(other.id);
        if (!canOccludeOther && !canBoundSeg) continue;

        const { informative, aWins, aWinErrSum } = compareLayerOverlap(seg, other, source, 180, 18, 10);
        if (informative === 0) continue;
        const winRate = aWins / informative;
        const avgWinErr = aWinErrSum / Math.max(1, aWins);

        if (canOccludeOther && informative >= 24 && winRate >= 0.62 && avgWinErr < 40) {
          if (other.z > maxOccludedZ) maxOccludedZ = other.z;
        } else if (canBoundSeg && informative >= 16 && winRate <= 0.38) {
          if (other.z < minOccludingZ) minOccludingZ = other.z;
        }
      }

      if (maxOccludedZ > seg.z) {
        const targetZ =
          minOccludingZ > maxOccludedZ + 0.04
            ? Number(Math.min(maxOccludedZ + 0.25, (maxOccludedZ + minOccludingZ) / 2).toFixed(2))
            : Number((maxOccludedZ + 0.25).toFixed(2));
        if (targetZ > seg.z) {
          if (nextParts === parts) nextParts = [...parts];
          nextParts[idx] = { ...seg, z: targetZ };
          promotedIds.push(seg.id);
        }
      }
    }

    // Keep hand slightly above its own forearm if both were promoted
    const faIdx = nextParts.findIndex((p) => p.id.toLowerCase() === `arm_${side}_forearm`);
    const hdIdx = nextParts.findIndex((p) => p.id.toLowerCase() === `arm_${side}_hand`);
    if (faIdx >= 0 && hdIdx >= 0 && nextParts[hdIdx].z <= nextParts[faIdx].z) {
      if (nextParts === parts) nextParts = [...parts];
      nextParts[hdIdx] = { ...nextParts[hdIdx], z: Number((nextParts[faIdx].z + 0.04).toFixed(2)) };
      if (!promotedIds.includes(nextParts[hdIdx].id)) promotedIds.push(nextParts[hdIdx].id);
    }
  }

  return { parts: nextParts, promotedIds };
}

/**
 * Recovers front-resting (hand-on-hip / akimbo) hands that were mistakenly tucked behind `body` / `skirt*`
 * in previously saved works: when `arm_{l,r}_hand` (or `arm_{l,r}`) sits behind a torso/skirt layer whose
 * contrasting cloth interior it substantially overlaps while bending inward from the forearm, lifts the hand
 * (and overlapping forearm) back cleanly above the torso/skirt layers.
 */
export function restoreTuckedFrontHands(parts: Part[]): { parts: Part[]; restoredIds: string[] } {
  const torsoSkirt = parts.filter((p) => /^(?:body|body_inner|jacket_torso|skirt(?:_(?:waist|[lcr]))?)$/i.test(p.id));
  if (torsoSkirt.length === 0) return { parts, restoredIds: [] };

  const centroidX = (p: Part): number | null => {
    const { width: w, height: h, data } = p.image;
    let sum = 0;
    let cnt = 0;
    for (let y = 0; y < h; y += 2) {
      const row = y * w;
      for (let x = 0; x < w; x += 2) {
        if (data[(row + x) * 4 + 3] >= 120) {
          sum += p.x + x;
          cnt++;
        }
      }
    }
    return cnt > 0 ? sum / cnt : null;
  };

  let nextParts = parts;
  const restoredIds: string[] = [];

  for (const side of ['l', 'r'] as const) {
    const hdIdx = nextParts.findIndex((p) => p.id.toLowerCase() === `arm_${side}_hand`);
    const faIdx = nextParts.findIndex((p) => p.id.toLowerCase() === `arm_${side}_forearm`);
    const wholeIdx = hdIdx < 0 ? nextParts.findIndex((p) => p.id.toLowerCase() === `arm_${side}`) : -1;
    const targetIdx = hdIdx >= 0 ? hdIdx : wholeIdx;
    if (targetIdx < 0) continue;

    const hand = nextParts[targetIdx];
    const forearm = faIdx >= 0 ? nextParts[faIdx] : null;
    const higherTorso = torsoSkirt.filter((t) => t.z > hand.z);
    if (higherTorso.length === 0) continue;

    const hw = hand.image.width;
    const hh = hand.image.height;
    const hd = hand.image.data;
    const hox = Math.round(hand.x);
    const hoy = Math.round(hand.y);

    let handOpaque = 0;
    let overlapPx = 0;
    let skinOnClothPx = 0;
    let maxOverlappedZ = hand.z;

    for (let y = 0; y < hh; y++) {
      const gy = hoy + y;
      const row = y * hw;
      for (let x = 0; x < hw; x++) {
        const ho = (row + x) * 4;
        if (hd[ho + 3] < 140) continue;
        handOpaque++;
        const gx = hox + x;
        const hr = hd[ho];
        const hg = hd[ho + 1];
        const hb = hd[ho + 2];
        const handIsSkin = isBareSkinRgb(hr, hg, hb);

        for (const tp of higherTorso) {
          const tx = gx - Math.round(tp.x);
          const ty = gy - Math.round(tp.y);
          const tw = tp.image.width;
          const th = tp.image.height;
          if (tx < 3 || tx >= tw - 3 || ty < 3 || ty >= th - 3) continue;
          const to = (ty * tw + tx) * 4;
          if (tp.image.data[to + 3] < 180) continue;
          overlapPx++;
          if (tp.z > maxOverlappedZ) maxOverlappedZ = tp.z;
          if (handIsSkin) {
            const diff =
              (Math.abs(hr - tp.image.data[to]) +
                Math.abs(hg - tp.image.data[to + 1]) +
                Math.abs(hb - tp.image.data[to + 2])) /
              3;
            if (diff >= 45) skinOnClothPx++;
          }
          break;
        }
      }
    }

    if (handOpaque < 24 || overlapPx < 24 || overlapPx / handOpaque < 0.05) continue;

    let isAkimboInward = false;
    if (forearm) {
      const hCx = centroidX(hand);
      const fCx = centroidX(forearm);
      if (hCx !== null && fCx !== null) {
        isAkimboInward = side === 'l' ? hCx > fCx + 8 : hCx < fCx - 8;
      }
    }
    const hasSkinCrossingCloth = skinOnClothPx >= 24 && skinOnClothPx / handOpaque >= 0.06;
    if (!isAkimboInward && !hasSkinCrossingCloth) continue;

    // Respect waist_ornament / front_hair sitting above maxOverlappedZ
    let upperBoundZ = Infinity;
    for (const p of nextParts) {
      if (p.z > maxOverlappedZ + 0.04 && FRONT_OVERLAY_BOUND_RE.test(p.id)) {
        if (p.z < upperBoundZ) upperBoundZ = p.z;
      }
    }
    const targetZ =
      upperBoundZ < Infinity
        ? Number(Math.min(maxOverlappedZ + 0.25, (maxOverlappedZ + upperBoundZ) / 2).toFixed(2))
        : Number((maxOverlappedZ + 0.25).toFixed(2));

    if (targetZ > hand.z) {
      if (nextParts === parts) nextParts = [...parts];
      nextParts[targetIdx] = { ...hand, z: targetZ };
      restoredIds.push(hand.id);
      if (faIdx >= 0 && nextParts[faIdx].z < maxOverlappedZ) {
        nextParts[faIdx] = { ...nextParts[faIdx], z: Number((targetZ - 0.04).toFixed(2)) };
        restoredIds.push(nextParts[faIdx].id);
      }
    }
  }

  return { parts: nextParts, restoredIds };
}

/**
 * Heals any 1–5px arched dark skirt-hem outline or AI inpaint crease baked across `leg_l*` / `leg_r*`
 * right along `skirt*`'s bottom contour `hemY(gx)`. Strictly guards sock/stocking borders (only heals
 * when clean skin/cloth 7–11px above and below the hem band closely match in colour) and keeps the
 * leg's outer silhouette untouched.
 */
export function healSkirtHemCreaseOnLegs(parts: Part[]): { parts: Part[]; healedIds: string[] } {
  const skirts = parts.filter((p) => /^skirt(?:_(?:waist|[lcr]))?$/i.test(p.id));
  if (skirts.length === 0) return { parts, healedIds: [] };

  let nextParts = parts;
  const healedIds: string[] = [];

  for (let idx = 0; idx < parts.length; idx++) {
    const leg = parts[idx];
    if (!/^leg_[lr](?:_thigh)?$/i.test(leg.id)) continue;
    const lw = leg.image.width;
    const lh = leg.image.height;
    const ld = leg.image.data;
    const lox = Math.round(leg.x);
    const loy = Math.round(leg.y);
    if (lw < 16 || lh < 24) continue;

    // Compute skirt bottom opaque Y (`hemY`) in global coords for each column of `leg`
    const hemY = new Int32Array(lw).fill(-1);
    let hemCols = 0;
    for (let lx = 0; lx < lw; lx++) {
      const gx = lox + lx;
      let maxGy = -1;
      for (const sk of skirts) {
        const sx = gx - Math.round(sk.x);
        if (sx < 0 || sx >= sk.image.width) continue;
        const sh = sk.image.height;
        const sw = sk.image.width;
        const sd = sk.image.data;
        const soy = Math.round(sk.y);
        for (let sy = sh - 1; sy >= 0; sy--) {
          if (sd[(sy * sw + sx) * 4 + 3] >= 128) {
            const gy = soy + sy;
            if (gy > maxGy) maxGy = gy;
            break;
          }
        }
      }
      if (maxGy >= loy + 10 && maxGy <= loy + lh - 11) {
        hemY[lx] = maxGy - loy;
        hemCols++;
      }
    }
    if (hemCols < 8) continue;

    const outImg = createImage(lw, lh);
    outImg.data.set(ld);
    const od = outImg.data;
    let healedPx = 0;

    // Require interior columns (>= 4px inside left/right opaque leg edge) so outer leg outlines stay crisp
    const bandHalf = 6;
    const sampleSpan = 4;

    for (let lx = 4; lx < lw - 4; lx++) {
      const hy = hemY[lx];
      if (hy < bandHalf + sampleSpan || hy >= lh - bandHalf - sampleSpan) continue;
      // Ensure left/right neighbors at `hy` are solidly opaque inside the leg
      if (
        ld[(hy * lw + (lx - 4)) * 4 + 3] < 200 ||
        ld[(hy * lw + (lx + 4)) * 4 + 3] < 200
      ) {
        continue;
      }

      // Sample clean skin 7..10px above and below the hem band
      let upR = 0, upG = 0, upB = 0, upN = 0;
      let dnR = 0, dnG = 0, dnB = 0, dnN = 0;
      for (let d = bandHalf + 1; d <= bandHalf + sampleSpan; d++) {
        const uo = ((hy - d) * lw + lx) * 4;
        if (ld[uo + 3] >= 200) {
          upR += ld[uo]; upG += ld[uo + 1]; upB += ld[uo + 2]; upN++;
        }
        const doff = ((hy + d) * lw + lx) * 4;
        if (ld[doff + 3] >= 200) {
          dnR += ld[doff]; dnG += ld[doff + 1]; dnB += ld[doff + 2]; dnN++;
        }
      }
      if (upN < 2 || dnN < 2) continue;
      upR /= upN; upG /= upN; upB /= upN;
      dnR /= dnN; dnG /= dnN; dnB /= dnN;

      // Guard: skip if above & below differ strongly (e.g. bare thigh meeting a dark stocking right at the hem)
      const upDnDiff = (Math.abs(upR - dnR) + Math.abs(upG - dnG) + Math.abs(upB - dnB)) / 3;
      if (upDnDiff > 30) continue;

      for (let dy = -bandHalf; dy <= bandHalf; dy++) {
        const ly = hy + dy;
        const o = (ly * lw + lx) * 4;
        if (ld[o + 3] < 180) continue;
        const t = (dy + bandHalf + 1) / (2 * bandHalf + 2);
        const ir = upR * (1 - t) + dnR * t;
        const ig = upG * (1 - t) + dnG * t;
        const ib = upB * (1 - t) + dnB * t;
        const iLuma = 0.299 * ir + 0.587 * ig + 0.114 * ib;
        const pLuma = 0.299 * ld[o] + 0.587 * ld[o + 1] + 0.114 * ld[o + 2];
        const diff = (Math.abs(ld[o] - ir) + Math.abs(ld[o + 1] - ig) + Math.abs(ld[o + 2] - ib)) / 3;
        // Heal dark arched hem outline / shadow crease contrasting against smooth interpolated thigh skin
        if (iLuma - pLuma >= 7 || diff >= 12) {
          const edgeFade = 1 - Math.abs(dy) / (bandHalf + 2);
          const blend = Math.min(1, 0.72 + 0.28 * edgeFade);
          od[o] = Math.round(ld[o] * (1 - blend) + ir * blend);
          od[o + 1] = Math.round(ld[o + 1] * (1 - blend) + ig * blend);
          od[o + 2] = Math.round(ld[o + 2] * (1 - blend) + ib * blend);
          healedPx++;
        }
      }
    }

    if (healedPx >= 16) {
      if (nextParts === parts) nextParts = [...parts];
      nextParts[idx] = { ...leg, image: outImg };
      healedIds.push(leg.id);
    }
  }

  return { parts: nextParts, healedIds };
}

export interface LegExtendResult {
  parts: Part[];
  extendedIds: string[];
}

/**
 * Extends the upper thigh / stocking edge of `leg_l` / `leg_r` (or `leg_{l,r}_thigh`) smoothly upward
 * behind any overlying `skirt*` layer when the AI splitter cut the leg flush along the skirt hem.
 *
 * Strictly confined inside `skirt*`'s opaque interior (2px horizontal inset so zero pixels leak past
 * the skirt silhouette at rest), preserving 100% lossless rest-pose appearance while preventing leg/skirt
 * cracks during Live2D body sway, leg swing, and skirt physics.
 */
export function extendLegUnderSkirt(parts: Part[], layout: Layout): LegExtendResult {
  const skirts = parts.filter((p) => /^skirt(?:_(?:waist|[lcr]))?$/i.test(p.id));
  if (skirts.length === 0) return { extendedIds: [], parts };

  const inSkirtInterior = (gx: number, gy: number, minZ: number): boolean => {
    for (const sk of skirts) {
      if (sk.z <= minZ) continue;
      const sw = sk.image.width;
      const sh = sk.image.height;
      const sd = sk.image.data;
      const sx = gx - Math.round(sk.x);
      const sy = gy - Math.round(sk.y);
      if (sx < 2 || sx >= sw - 2 || sy < 1 || sy >= sh) continue;
      if (sd[(sy * sw + sx) * 4 + 3] < 200) continue;
      if (
        sd[(sy * sw + (sx - 2)) * 4 + 3] >= 170 &&
        sd[(sy * sw + (sx + 2)) * 4 + 3] >= 170 &&
        sd[((sy - 1) * sw + sx) * 4 + 3] >= 170
      ) {
        return true;
      }
    }
    return false;
  };

  let nextParts = parts;
  const extendedIds: string[] = [];

  for (let idx = 0; idx < parts.length; idx++) {
    const leg = parts[idx];
    if (!/^leg_[lr](?:_thigh)?$/i.test(leg.id)) continue;
    const lw = leg.image.width;
    const lh = leg.image.height;
    const ld = leg.image.data;
    const lox = Math.round(leg.x);
    const loy = Math.round(leg.y);
    if (lw < 8 || lh < 16) continue;

    // Require at least one skirt sitting above this leg
    if (!skirts.some((sk) => sk.z > leg.z)) continue;

    const extHeight = Math.max(14, Math.min(44, Math.round(Math.max(layout.face.h * 0.22, lh * 0.14))));
    const scanMaxY = Math.min(lh - 1, Math.max(12, Math.round(lh * 0.35)));
    const colTopY = new Int32Array(lw).fill(-1);
    const colEntryDy = new Int32Array(lw).fill(-1);
    const colR = new Uint8Array(lw);
    const colG = new Uint8Array(lw);
    const colB = new Uint8Array(lw);
    let minWriteY = loy;
    let activeCols = 0;

    for (let lx = 0; lx < lw; lx++) {
      let topLocal = -1;
      for (let ly = 0; ly <= scanMaxY; ly++) {
        if (ld[(ly * lw + lx) * 4 + 3] >= 180) {
          topLocal = ly;
          break;
        }
      }
      if (topLocal < 0) continue;
      const gx = lox + lx;
      const topGlobalY = loy + topLocal;
      let entryDy = -1;
      for (let probe = 0; probe <= 14; probe++) {
        if (inSkirtInterior(gx, topGlobalY - probe, leg.z)) {
          entryDy = probe;
          break;
        }
      }
      if (entryDy < 0) continue;

      // Sample clean upper leg / stocking RGB 1..5px below top edge
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let cnt = 0;
      for (let dy = 1; dy <= 5; dy++) {
        const sy = topLocal + dy;
        if (sy >= lh) break;
        const o = (sy * lw + lx) * 4;
        if (ld[o + 3] >= 200) {
          sr += ld[o];
          sg += ld[o + 1];
          sb += ld[o + 2];
          cnt++;
        }
      }
      if (cnt === 0) {
        const o = (topLocal * lw + lx) * 4;
        sr = ld[o];
        sg = ld[o + 1];
        sb = ld[o + 2];
        cnt = 1;
      }
      colTopY[lx] = topGlobalY;
      colEntryDy[lx] = entryDy;
      colR[lx] = Math.round(sr / cnt);
      colG[lx] = Math.round(sg / cnt);
      colB[lx] = Math.round(sb / cnt);
      activeCols++;

      const startDy = entryDy <= 4 ? 1 : entryDy;
      for (let dy = startDy; dy <= entryDy + extHeight; dy++) {
        const gy = topGlobalY - dy;
        if (dy > entryDy && !inSkirtInterior(gx, gy, leg.z)) break;
        if (gy < minWriteY) minWriteY = gy;
      }
    }

    if (activeCols < 4) continue;

    const padTop = Math.max(0, loy - minWriteY);
    const newH = lh + padTop;
    const newY = loy - padTop;
    const outImg = createImage(lw, newH);
    for (let y = 0; y < lh; y++) {
      outImg.data.set(ld.subarray(y * lw * 4, (y + 1) * lw * 4), (y + padTop) * lw * 4);
    }

    const od = outImg.data;
    let written = 0;
    for (let lx = 0; lx < lw; lx++) {
      const topGlobalY = colTopY[lx];
      const entryDy = colEntryDy[lx];
      if (topGlobalY < 0 || entryDy < 0) continue;
      const gx = lox + lx;
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let cnt = 0;
      for (let j = Math.max(0, lx - 2); j <= Math.min(lw - 1, lx + 2); j++) {
        if (colTopY[j] < 0) continue;
        sr += colR[j];
        sg += colG[j];
        sb += colB[j];
        cnt++;
      }
      const baseR = sr / Math.max(1, cnt);
      const baseG = sg / Math.max(1, cnt);
      const baseB = sb / Math.max(1, cnt);

      const startDy = entryDy <= 4 ? 1 : entryDy;
      for (let dy = startDy; dy <= entryDy + extHeight; dy++) {
        const gy = topGlobalY - dy;
        if (dy > entryDy && !inSkirtInterior(gx, gy, leg.z)) break;
        const ny = gy - newY;
        if (ny < 0 || ny >= newH) break;
        const o = (ny * lw + lx) * 4;
        if (od[o + 3] >= 240) continue;
        const insideDy = Math.max(0, dy - entryDy);
        const t = insideDy / extHeight;
        const fade = insideDy > extHeight - 4 ? Math.max(0, (extHeight - insideDy + 1) / 5) : 1;
        const shade = 1 - 0.08 * t;
        const alpha = Math.round(255 * fade);
        if (alpha <= od[o + 3]) continue;
        od[o] = Math.round(baseR * shade);
        od[o + 1] = Math.round(baseG * shade);
        od[o + 2] = Math.round(baseB * shade);
        od[o + 3] = alpha;
        written++;
      }
    }

    if (written >= 16) {
      padAlphaEdges(outImg, 4, 16);
      if (nextParts === parts) nextParts = [...parts];
      nextParts[idx] = {
        ...leg,
        image: outImg,
        y: newY,
      };
      extendedIds.push(leg.id);
    }
  }

  return { extendedIds, parts: nextParts };
}

export interface ShoulderCapExtendOptions {
  foreground?: SourceForegroundMask | null;
  source?: RawImage | null;
}

export interface ShoulderCapExtendResult {
  parts: Part[];
  extendedIds: string[];
}

export interface ArmChestSeamRow {
  armInnerX: number;
  armR: number;
  armG: number;
  armB: number;
  armWidth: number;
  bodyOuterX: number;
  bodyR: number;
  bodyG: number;
  bodyB: number;
  gy: number;
  kind: 'bridge' | 'underlap';
  ly: number;
  signedGap: number;
  torsoPartId?: string;
}

export interface ArmChestSeamAnalysis {
  bridgeRows: number;
  contactRows: number;
  extWidth: number;
  maxGapProbe: number;
  minSafeRowOverlap: number;
  rows: ArmChestSeamRow[];
  thinOverlapRows: number;
  totalOverlapPx: number;
}

function sampleInteriorEdgeRgb(
  img: RawImage,
  edgeLocalX: number,
  ly: number,
  stepDir: 1 | -1,
  outlinePad = 2,
): [number, number, number] | null {
  const { width: w, height: h, data } = img;
  if (ly < 0 || ly >= h) return null;
  const row = ly * w;
  let br = 0;
  let bg = 0;
  let bb = 0;
  let bCnt = 0;
  let ar = 0;
  let ag = 0;
  let ab = 0;
  let aCnt = 0;
  const maxStep = outlinePad + 8;
  // Step past dark anime lineart outlines (scaled by resolution) so contrasting white/dark garments are distinguished accurately
  for (let s = 0; s <= maxStep; s++) {
    const lx = edgeLocalX + stepDir * s;
    if (lx < 0 || lx >= w) break;
    const o = (row + lx) * 4;
    if (data[o + 3] < 180) continue;
    const r = data[o];
    const g = data[o + 1];
    const b = data[o + 2];
    if (s <= outlinePad + 4) {
      ar += r;
      ag += g;
      ab += b;
      aCnt++;
    }
    if (s >= outlinePad) {
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      if (luma >= 55) {
        br += r;
        bg += g;
        bb += b;
        bCnt++;
      }
    }
  }
  if (bCnt > 0) return [Math.round(br / bCnt), Math.round(bg / bCnt), Math.round(bb / bCnt)];
  if (aCnt > 0) return [Math.round(ar / aCnt), Math.round(ag / aCnt), Math.round(ab / aCnt)];
  return null;
}

/**
 * Analyses per-row arm-chest seam contact, open split slits, and thin-overlap rows along the upper-arm
 * junction against torso layers (`body` / `body_inner` / `jacket_torso` / `collar`).
 * Shared by `extendShoulderCapUnderTorso` and `evaluateProductionQA` so detection and healing never drift.
 */
export function analyzeArmChestSeam(
  arm: Part,
  side: 'l' | 'r',
  parts: readonly Part[],
  layout: Layout,
  opts: ShoulderCapExtendOptions = {},
): ArmChestSeamAnalysis {
  const faceW = Math.max(24, layout.face.w);
  const aw = arm.image.width;
  const ah = arm.image.height;
  const ad = arm.image.data;
  const aox = Math.round(arm.x);
  const aoy = Math.round(arm.y);

  const maxGapProbe = Math.max(14, Math.min(44, Math.round(faceW * 0.16)));
  const noSourceMaxGap = Math.max(16, Math.min(36, Math.round(faceW * 0.14)));
  const hairlineGap = Math.max(6, Math.min(10, Math.round(faceW * 0.03)));
  const extWidth = Math.max(14, Math.min(48, Math.round(Math.max(faceW * 0.2, aw * 0.26))));
  const minSafeRowOverlap = Math.max(8, Math.min(20, Math.round(faceW * 0.08)));
  const outlinePad = Math.max(2, Math.min(10, Math.round(faceW * 0.015)));

  const empty: ArmChestSeamAnalysis = {
    bridgeRows: 0,
    contactRows: 0,
    extWidth,
    maxGapProbe,
    minSafeRowOverlap,
    rows: [],
    thinOverlapRows: 0,
    totalOverlapPx: 0,
  };

  if (aw < 8 || ah < 16) return empty;

  const torsos = parts.filter((p) => /^(?:body|body_inner|jacket_torso|collar)$/i.test(p.id) && p.id !== arm.id);
  if (torsos.length === 0) return empty;
  const primaryBody = parts.find((p) => /^(?:body|body_inner|jacket_torso)$/i.test(p.id)) ?? torsos[0];
  const frontHairs = parts.filter(
    (p) =>
      p.z > primaryBody.z &&
      /^(?:front_hair(?:_[lcr])?|hair_bangs|hair_side_[lr](?:_low)?|hair_tip_[lr](?:_low)?)$/i.test(p.id),
  );
  const coveringGarments = parts.filter(
    (p) =>
      p.id !== arm.id &&
      !torsos.includes(p) &&
      !isDynamicVariantId(p.id) &&
      p.z > primaryBody.z &&
      /^(?:skirt(?:_(?:waist|[lcr]))?|chest_bow|waist_ornament|acc_)/i.test(p.id),
  );
  const backHairs = parts.filter((p) => /^back_hair/i.test(p.id));

  const isSubdivided = /^arm_[lr]_upper$/i.test(arm.id);
  const upperEnd = isSubdivided ? ah - 1 : Math.min(ah - 1, Math.round(ah * 0.58));
  const inwardDir: 1 | -1 = side === 'l' ? 1 : -1;

  const src = opts.source ?? null;
  const fg = opts.foreground ?? null;
  const fgScaleX = fg && src ? fg.width / Math.max(1, src.width) : 1;
  const fgScaleY = fg && src ? fg.height / Math.max(1, src.height) : 1;
  const isSourceFg = (gx: number, gy: number): boolean => {
    if (!src || gx < 0 || gx >= src.width || gy < 0 || gy >= src.height) return false;
    if (src.data[(gy * src.width + gx) * 4 + 3] < 180) return false;
    if (!fg) return true;
    const fx = Math.min(fg.width - 1, Math.max(0, Math.floor(gx * fgScaleX)));
    const fy = Math.min(fg.height - 1, Math.max(0, Math.floor(gy * fgScaleY)));
    return fg.data[fy * fg.width + fx] > 0;
  };

  const hasLayerAt = (list: readonly Part[], gx: number, gy: number, minAlpha = 100): boolean => {
    for (const p of list) {
      const lx = gx - Math.round(p.x);
      const ly = gy - Math.round(p.y);
      if (lx < 0 || lx >= p.image.width || ly < 0 || ly >= p.image.height) continue;
      if (p.image.data[(ly * p.image.width + lx) * 4 + 3] >= minAlpha) return true;
    }
    return false;
  };

  const sampleBackHairAt = (gx: number, gy: number): [number, number, number, number] | null => {
    for (const bh of backHairs) {
      const lx = gx - Math.round(bh.x);
      const ly = gy - Math.round(bh.y);
      if (lx < 0 || lx >= bh.image.width || ly < 0 || ly >= bh.image.height) continue;
      const o = (ly * bh.image.width + lx) * 4;
      if (bh.image.data[o + 3] >= 96) {
        return [bh.image.data[o], bh.image.data[o + 1], bh.image.data[o + 2], bh.image.data[o + 3]];
      }
    }
    return null;
  };

  interface RawGapCandidate {
    armB: number;
    armG: number;
    armInnerX: number;
    armR: number;
    armWidth: number;
    bodyB: number;
    bodyG: number;
    bodyOuterX: number;
    bodyR: number;
    coveredByGarment: boolean;
    frontHairFrac: number;
    gy: number;
    interiorDiff: number;
    ly: number;
    signedGap: number;
    sourceBridge: boolean;
    torsoPartId: string;
  }

  const rows: ArmChestSeamRow[] = [];
  const rawGaps: RawGapCandidate[] = [];
  const rowGapByLy = new Int32Array(upperEnd + 1).fill(-9999);
  let bridgeRows = 0;
  let thinOverlapRows = 0;
  let contactRows = 0;
  let totalOverlapPx = 0;

  for (let ly = 0; ly <= upperEnd; ly++) {
    const row = ly * aw;
    let armMinLocal = aw;
    let armMaxLocal = -1;
    for (let lx = 0; lx < aw; lx++) {
      if (ad[(row + lx) * 4 + 3] >= 140) {
        if (lx < armMinLocal) armMinLocal = lx;
        if (lx > armMaxLocal) armMaxLocal = lx;
      }
    }
    if (armMaxLocal < armMinLocal) continue;
    const armInnerLocal = side === 'l' ? armMaxLocal : armMinLocal;
    const armInnerX = aox + armInnerLocal;
    const armWidth = armMaxLocal - armMinLocal + 1;
    const gy = aoy + ly;

    // Find torso outer boundary facing this arm on global row `gy`
    let torsoOuterX = side === 'l' ? 1e9 : -1e9;
    let torsoPart: Part | null = null;
    for (const tp of torsos) {
      const toy = Math.round(tp.y);
      const ty = gy - toy;
      if (ty < 0 || ty >= tp.image.height) continue;
      const tw = tp.image.width;
      const td = tp.image.data;
      const tox = Math.round(tp.x);
      const tRow = ty * tw;
      if (side === 'l') {
        for (let tx = 0; tx < tw; tx++) {
          if (td[(tRow + tx) * 4 + 3] >= 140) {
            const gx = tox + tx;
            if (gx < torsoOuterX) {
              torsoOuterX = gx;
              torsoPart = tp;
            }
            break;
          }
        }
      } else {
        for (let tx = tw - 1; tx >= 0; tx--) {
          if (td[(tRow + tx) * 4 + 3] >= 140) {
            const gx = tox + tx;
            if (gx > torsoOuterX) {
              torsoOuterX = gx;
              torsoPart = tp;
            }
            break;
          }
        }
      }
    }
    if (!torsoPart) continue;

    const signedGap = inwardDir * (torsoOuterX - armInnerX);
    rowGapByLy[ly] = signedGap;
    if (signedGap <= 0) {
      const ov = -signedGap + 1;
      contactRows++;
      totalOverlapPx += ov;
      if (ov < minSafeRowOverlap) {
        const armRgb = sampleInteriorEdgeRgb(arm.image, armInnerLocal, ly, -inwardDir as 1 | -1, outlinePad);
        const bodyRgb = sampleInteriorEdgeRgb(
          torsoPart.image,
          torsoOuterX - Math.round(torsoPart.x),
          gy - Math.round(torsoPart.y),
          inwardDir,
          outlinePad,
        );
        if (armRgb && bodyRgb) {
          rows.push({
            armB: armRgb[2],
            armG: armRgb[1],
            armInnerX,
            armR: armRgb[0],
            armWidth,
            bodyB: bodyRgb[2],
            bodyG: bodyRgb[1],
            bodyOuterX: torsoOuterX,
            bodyR: bodyRgb[0],
            gy,
            kind: 'underlap',
            ly,
            signedGap,
            torsoPartId: torsoPart.id,
          });
          thinOverlapRows++;
        }
      }
      continue;
    }

    if (signedGap > maxGapProbe) continue;

    const armRgb = sampleInteriorEdgeRgb(arm.image, armInnerLocal, ly, -inwardDir as 1 | -1, outlinePad);
    const bodyRgb = sampleInteriorEdgeRgb(
      torsoPart.image,
      torsoOuterX - Math.round(torsoPart.x),
      gy - Math.round(torsoPart.y),
      inwardDir,
      outlinePad,
    );
    if (!armRgb || !bodyRgb) continue;

    const gapLen = Math.max(1, signedGap - 1);
    let frontHairPx = 0;
    let garmentCoverPx = 0;
    let sourceValidPx = 0;
    const seamR = (armRgb[0] + bodyRgb[0]) * 0.5;
    const seamG = (armRgb[1] + bodyRgb[1]) * 0.5;
    const seamB = (armRgb[2] + bodyRgb[2]) * 0.5;

    for (let step = 1; step < signedGap; step++) {
      const gx = armInnerX + inwardDir * step;
      const inFrontHair = hasLayerAt(frontHairs, gx, gy, 100);
      if (inFrontHair) frontHairPx++;
      if (hasLayerAt(coveringGarments, gx, gy, 120)) garmentCoverPx++;
      if (src && isSourceFg(gx, gy)) {
        if (inFrontHair) {
          sourceValidPx++;
        } else {
          const so = (gy * src.width + gx) * 4;
          const sr = src.data[so];
          const sg = src.data[so + 1];
          const sb = src.data[so + 2];
          const bh = sampleBackHairAt(gx, gy);
          if (!bh) {
            sourceValidPx++;
          } else {
            const diffBack = (Math.abs(sr - bh[0]) + Math.abs(sg - bh[1]) + Math.abs(sb - bh[2])) / 3;
            const diffSeam = (Math.abs(sr - seamR) + Math.abs(sg - seamG) + Math.abs(sb - seamB)) / 3;
            if (diffBack >= 22 || diffSeam <= 52) sourceValidPx++;
          }
        }
      }
    }

    const interiorDiff =
      (Math.abs(armRgb[0] - bodyRgb[0]) +
        Math.abs(armRgb[1] - bodyRgb[1]) +
        Math.abs(armRgb[2] - bodyRgb[2])) /
      3;

    rawGaps.push({
      armB: armRgb[2],
      armG: armRgb[1],
      armInnerX,
      armR: armRgb[0],
      armWidth,
      bodyB: bodyRgb[2],
      bodyG: bodyRgb[1],
      bodyOuterX: torsoOuterX,
      bodyR: bodyRgb[0],
      coveredByGarment: garmentCoverPx / gapLen >= 0.7,
      frontHairFrac: frontHairPx / gapLen,
      gy,
      interiorDiff,
      ly,
      signedGap,
      sourceBridge: src ? sourceValidPx / gapLen >= 0.6 : false,
      torsoPartId: torsoPart.id,
    });
  }

  // Classify raw gap rows into confirmed bridge rows while rejecting open V-armpits / contrasting armpit pockets
  if (src) {
    for (const g of rawGaps) {
      if (g.coveredByGarment || !g.sourceBridge) continue;
      rows.push({
        armB: g.armB,
        armG: g.armG,
        armInnerX: g.armInnerX,
        armR: g.armR,
        armWidth: g.armWidth,
        bodyB: g.bodyB,
        bodyG: g.bodyG,
        bodyOuterX: g.bodyOuterX,
        bodyR: g.bodyR,
        gy: g.gy,
        kind: 'bridge',
        ly: g.ly,
        signedGap: g.signedGap,
        torsoPartId: g.torsoPartId,
      });
      bridgeRows++;
    }
  } else if (rawGaps.length > 0) {
    // When the entire shoulder is detached/barely touching (not an already-attached shoulder with an open lower
    // contrasting armpit pocket), allow bridging the closest shoulder contact band even across contrasting colors
    // (e.g. bare shoulder skin next to a dark top or dark sleeve next to a white bodice).
    const isDetachedShoulder = contactRows < 4 && totalOverlapPx < 36;
    let minDetachedGap = Infinity;
    if (isDetachedShoulder) {
      for (const g of rawGaps) {
        if (!g.coveredByGarment && g.signedGap <= noSourceMaxGap && g.signedGap < minDetachedGap) {
          minDetachedGap = g.signedGap;
        }
      }
    }

    // Group contiguous gap rows into vertical runs so narrow top tips of a wide open V-armpit are never misclassified
    let i = 0;
    while (i < rawGaps.length) {
      let j = i;
      while (j + 1 < rawGaps.length && rawGaps[j + 1].ly <= rawGaps[j].ly + 3) j++;
      const run = rawGaps.slice(i, j + 1);
      const runStartLy = run[0].ly;
      const runEndLy = run[run.length - 1].ly;
      let runMaxGap = 0;
      for (const g of run) if (g.signedGap > runMaxGap) runMaxGap = g.signedGap;

      // Check whether the gap widens beyond `noSourceMaxGap` right below this run (signature of a diverging open armpit V)
      let opensIntoWideVoid = false;
      for (let ly = runEndLy + 1; ly <= Math.min(upperEnd, runEndLy + 8); ly++) {
        if (rowGapByLy[ly] > noSourceMaxGap) {
          opensIntoWideVoid = true;
          break;
        }
      }
      // Count healthy overlapping rows strictly above this run
      let overlapAbove = 0;
      for (let ly = 0; ly < runStartLy; ly++) {
        if (rowGapByLy[ly] !== -9999 && rowGapByLy[ly] <= 0) overlapAbove++;
      }

      const isTightHairlineRun = runMaxGap <= hairlineGap && !opensIntoWideVoid;
      const isDivergingLowerArmpit =
        opensIntoWideVoid && overlapAbove >= Math.max(24, Math.round(upperEnd * 0.28)) && runStartLy >= Math.round(upperEnd * 0.35);

      for (const g of run) {
        if (g.coveredByGarment || g.signedGap > noSourceMaxGap) continue;
        const isDetachedShoulderBand =
          isDetachedShoulder && !isDivergingLowerArmpit && g.signedGap <= Math.min(noSourceMaxGap, minDetachedGap + 6);
        const shouldBridge =
          g.frontHairFrac >= 0.3 ||
          isTightHairlineRun ||
          isDetachedShoulderBand ||
          (!isDivergingLowerArmpit && g.interiorDiff <= 45);
        if (shouldBridge) {
          rows.push({
            armB: g.armB,
            armG: g.armG,
            armInnerX: g.armInnerX,
            armR: g.armR,
            armWidth: g.armWidth,
            bodyB: g.bodyB,
            bodyG: g.bodyG,
            bodyOuterX: g.bodyOuterX,
            bodyR: g.bodyR,
            gy: g.gy,
            kind: 'bridge',
            ly: g.ly,
            signedGap: g.signedGap,
            torsoPartId: g.torsoPartId,
          });
          bridgeRows++;
        }
      }
      i = j + 1;
    }
  }

  rows.sort((a, b) => a.ly - b.ly);

  return {
    bridgeRows,
    contactRows,
    extWidth,
    maxGapProbe,
    minSafeRowOverlap,
    rows,
    thinOverlapRows,
    totalOverlapPx,
  };
}

/**
 * Heals arm-chest shoulder seams for both rear-tucked arms (`arm.z < body.z`) and foreground sleeves/arms
 * (`arm.z >= body.z`), sealing split slits along the chest and ensuring generous hidden underlap behind the
 * higher-Z layer so breathing and arm swing never expose `back_hair` or transparent voids.
 *
 * - When `arm.z < primaryBody.z`: bridges any confirmed seam slit continuously into `arm` and extends `arm`
 *   inward strictly inside the torso's opaque interior (2px inset).
 * - When `arm.z >= primaryBody.z`: preserves `arm`'s foreground Z-order over the chest, bridges any confirmed
 *   seam slit continuously into `primaryBody`, and extends `primaryBody` outward strictly behind `arm`'s
 *   opaque interior (2px inset), so rest-pose occlusion stays lossless and akimbo/3/4 sleeves never crack.
 * - When `opts.source` is provided, exposed gap pixels are restored directly from the crisp original artwork.
 */
export function extendShoulderCapUnderTorso(
  parts: Part[],
  layout: Layout,
  opts: ShoulderCapExtendOptions = {},
): ShoulderCapExtendResult {
  const primaryBodyIdx = parts.findIndex((p) => /^(?:body|body_inner|jacket_torso)$/i.test(p.id));
  const fallbackTorsoIdx = primaryBodyIdx >= 0 ? primaryBodyIdx : parts.findIndex((p) => /^collar$/i.test(p.id));
  if (fallbackTorsoIdx < 0) return { extendedIds: [], parts };

  const inPartInterior = (part: Part, gx: number, gy: number, inset = 2): boolean => {
    const w = part.image.width;
    const h = part.image.height;
    const d = part.image.data;
    const lx = gx - Math.round(part.x);
    const ly = gy - Math.round(part.y);
    if (lx < inset || lx >= w - inset || ly < inset || ly >= h - inset) return false;
    if (d[(ly * w + lx) * 4 + 3] < (inset === 0 ? 140 : 200)) return false;
    if (inset <= 0) return true;
    return (
      d[(ly * w + (lx - inset)) * 4 + 3] >= 170 &&
      d[(ly * w + (lx + inset)) * 4 + 3] >= 170 &&
      d[((ly - inset) * w + lx) * 4 + 3] >= 170 &&
      d[((ly + inset) * w + lx) * 4 + 3] >= 170
    );
  };

  let nextParts = parts;
  const extendedIds: string[] = [];
  const src = opts.source ?? null;

  for (const side of ['l', 'r'] as const) {
    const armIdx = nextParts.findIndex(
      (p) => p.id.toLowerCase() === `arm_${side}_upper` || p.id.toLowerCase() === `arm_${side}`,
    );
    if (armIdx < 0) continue;
    const arm = nextParts[armIdx];
    const primaryBody = nextParts[fallbackTorsoIdx];
    const aw = arm.image.width;
    const ah = arm.image.height;
    if (aw < 8 || ah < 16) continue;

    const analysis = analyzeArmChestSeam(arm, side, nextParts, layout, opts);
    if (analysis.rows.length === 0) continue;

    // Skip already-healthy seams: require either real bridgeable gap rows OR substantial thin-overlap exposure
    const needsBridge = analysis.bridgeRows >= 2;
    const minHealthyGlobalOverlap = Math.max(24, Math.min(Math.round(aw * ah * 0.015), 80));
    const severelyThinOverlap = analysis.thinOverlapRows >= 1 && analysis.totalOverlapPx < 36;
    const needsUnderlap =
      severelyThinOverlap ||
      (analysis.thinOverlapRows >= 4 &&
        (analysis.totalOverlapPx < minHealthyGlobalOverlap ||
          analysis.thinOverlapRows >= Math.max(12, Math.round((analysis.contactRows + analysis.bridgeRows) * 0.35))));
    if (!needsBridge && !needsUnderlap) continue;

    const activeRows = needsBridge
      ? analysis.rows
      : analysis.rows.filter((r) => r.kind === 'underlap');
    if (activeRows.length < (severelyThinOverlap ? 1 : 2)) continue;

    const inwardDir: 1 | -1 = side === 'l' ? 1 : -1;
    const frontHairs = nextParts.filter(
      (p) =>
        p.z > primaryBody.z &&
        /^(?:front_hair(?:_[lcr])?|hair_bangs|hair_side_[lr](?:_low)?|hair_tip_[lr](?:_low)?)$/i.test(p.id),
    );
    const hasFrontHairAt = (gx: number, gy: number): boolean => {
      for (const fh of frontHairs) {
        const lx = gx - Math.round(fh.x);
        const ly = gy - Math.round(fh.y);
        if (lx < 0 || lx >= fh.image.width || ly < 0 || ly >= fh.image.height) continue;
        if (fh.image.data[(ly * fh.image.width + lx) * 4 + 3] >= 100) return true;
      }
      return false;
    };

    const rowMap = new Map<number, ArmChestSeamRow>();
    for (const r of activeRows) rowMap.set(r.gy, r);

    const smoothRgb = (gy: number, useArm: boolean): [number, number, number] => {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let cnt = 0;
      for (let dy = -2; dy <= 2; dy++) {
        const rr = rowMap.get(gy + dy);
        if (!rr) continue;
        sr += useArm ? rr.armR : rr.bodyR;
        sg += useArm ? rr.armG : rr.bodyG;
        sb += useArm ? rr.armB : rr.bodyB;
        cnt++;
      }
      return [sr / Math.max(1, cnt), sg / Math.max(1, cnt), sb / Math.max(1, cnt)];
    };

    if (arm.z < primaryBody.z) {
      // Rear-tucked arm: bridge gap & extend `arm` inward strictly inside torsos' opaque interior
      const torsos = nextParts.filter((p) => /^(?:body|body_inner|jacket_torso|collar)$/i.test(p.id) && p.id !== arm.id);
      const inAnyTorso = (gx: number, gy: number, inset = 2): boolean =>
        torsos.some((tp) => inPartInterior(tp, gx, gy, inset));

      const aox = Math.round(arm.x);
      const aoy = Math.round(arm.y);
      let minWriteX = aox;
      let maxWriteX = aox + aw - 1;

      for (const r of activeRows) {
        const gapSteps = Math.max(0, r.signedGap);
        for (let step = 1; step <= gapSteps + analysis.extWidth; step++) {
          const gx = r.armInnerX + inwardDir * step;
          if (step > gapSteps && !inAnyTorso(gx, r.gy, step <= gapSteps + 2 ? 0 : 2)) break;
          if (gx < minWriteX) minWriteX = gx;
          if (gx > maxWriteX) maxWriteX = gx;
        }
      }

      const padLeft = Math.max(0, aox - minWriteX);
      const padRight = Math.max(0, maxWriteX - (aox + aw - 1));
      const newW = aw + padLeft + padRight;
      const newX = aox - padLeft;
      const outImg = createImage(newW, ah);
      for (let y = 0; y < ah; y++) {
        outImg.data.set(arm.image.data.subarray(y * aw * 4, (y + 1) * aw * 4), (y * newW + padLeft) * 4);
      }
      const od = outImg.data;
      let written = 0;

      for (const r of activeRows) {
        const ly = r.gy - aoy;
        if (ly < 0 || ly >= ah) continue;
        const [aR, aG, aB] = smoothRgb(r.gy, true);
        const [bR, bG, bB] = smoothRgb(r.gy, false);
        const gapSteps = Math.max(0, r.signedGap);

        for (let step = 0; step <= gapSteps + analysis.extWidth; step++) {
          const gx = r.armInnerX + inwardDir * step;
          if (step > gapSteps && !inAnyTorso(gx, r.gy, step <= gapSteps + 2 ? 0 : 2)) break;
          const nx = gx - newX;
          if (nx < 0 || nx >= newW) break;
          const o = (ly * newW + nx) * 4;
          if (od[o + 3] >= 240) continue;

          if (step <= gapSteps) {
            if (src && gx >= 0 && gx < src.width && r.gy >= 0 && r.gy < src.height && !hasFrontHairAt(gx, r.gy) && src.data[(r.gy * src.width + gx) * 4 + 3] >= 200) {
              const so = (r.gy * src.width + gx) * 4;
              od[o] = src.data[so];
              od[o + 1] = src.data[so + 1];
              od[o + 2] = src.data[so + 2];
              od[o + 3] = 255;
            } else {
              const mix = gapSteps > 0 ? step / gapSteps : 0;
              od[o] = Math.round(aR * (1 - mix) + bR * mix);
              od[o + 1] = Math.round(aG * (1 - mix) + bG * mix);
              od[o + 2] = Math.round(aB * (1 - mix) + bB * mix);
              od[o + 3] = 255;
            }
            written++;
          } else {
            const insideStep = step - gapSteps;
            const t = insideStep / Math.max(1, analysis.extWidth);
            const fade = insideStep > analysis.extWidth - 4 ? Math.max(0, (analysis.extWidth - insideStep + 1) / 5) : 1;
            const shade = 1 - 0.1 * t;
            const alpha = Math.round(255 * fade);
            if (alpha <= od[o + 3]) continue;
            od[o] = Math.round(aR * shade);
            od[o + 1] = Math.round(aG * shade);
            od[o + 2] = Math.round(aB * shade);
            od[o + 3] = alpha;
            written++;
          }
        }
      }

      const minWritten = severelyThinOverlap ? Math.min(16, Math.max(4, activeRows.length * 4)) : 16;
      if (written >= minWritten) {
        padAlphaEdges(outImg, 4, 16);
        if (nextParts === parts) nextParts = [...parts];
        const preservedPivot = arm.pivot ?? {
          x: side === 'l' ? aox + aw * 0.92 : aox + aw * 0.08,
          y: aoy + ah * 0.08,
        };
        nextParts[armIdx] = {
          ...arm,
          image: outImg,
          pivot: preservedPivot,
          x: newX,
        };
        if (!extendedIds.includes(arm.id)) extendedIds.push(arm.id);
      }
    } else {
      // Foreground sleeve/arm (`arm.z >= primaryBody.z`): bridge gap & extend each facing torso layer
      // (body / jacket_torso / collar whose z <= arm.z) outward strictly behind `arm`
      const outwardDir: 1 | -1 = -inwardDir as 1 | -1;
      const rowsByTorso = new Map<number, ArmChestSeamRow[]>();
      for (const r of activeRows) {
        let targetIdx = fallbackTorsoIdx;
        if (r.torsoPartId) {
          const idx = nextParts.findIndex((p) => p.id === r.torsoPartId);
          if (idx >= 0 && nextParts[idx].z <= arm.z) targetIdx = idx;
        }
        const list = rowsByTorso.get(targetIdx);
        if (list) list.push(r);
        else rowsByTorso.set(targetIdx, [r]);
      }

      const minWritten = severelyThinOverlap ? Math.min(16, Math.max(4, activeRows.length * 4)) : 16;
      for (const [torsoIdx, targetRows] of rowsByTorso) {
        const torsoPart = nextParts[torsoIdx];
        const bw = torsoPart.image.width;
        const bh = torsoPart.image.height;
        const box = Math.round(torsoPart.x);
        const boy = Math.round(torsoPart.y);

        let minWriteX = box;
        let maxWriteX = box + bw - 1;
        for (const r of targetRows) {
          const by = r.gy - boy;
          if (by < 0 || by >= bh) continue;
          const gapSteps = Math.max(0, r.signedGap);
          const maxUnder = Math.min(analysis.extWidth, Math.max(10, Math.round(r.armWidth * 0.48)));
          for (let step = 1; step <= gapSteps + maxUnder; step++) {
            const gx = r.bodyOuterX + outwardDir * step;
            if (step > gapSteps && !inPartInterior(arm, gx, r.gy, step <= gapSteps + 2 ? 0 : 2)) break;
            if (gx < minWriteX) minWriteX = gx;
            if (gx > maxWriteX) maxWriteX = gx;
          }
        }

        const padLeft = Math.max(0, box - minWriteX);
        const padRight = Math.max(0, maxWriteX - (box + bw - 1));
        const newW = bw + padLeft + padRight;
        const newX = box - padLeft;
        const outImg = createImage(newW, bh);
        for (let y = 0; y < bh; y++) {
          outImg.data.set(torsoPart.image.data.subarray(y * bw * 4, (y + 1) * bw * 4), (y * newW + padLeft) * 4);
        }
        const od = outImg.data;
        let written = 0;

        for (const r of targetRows) {
          const by = r.gy - boy;
          if (by < 0 || by >= bh) continue;
          const [aR, aG, aB] = smoothRgb(r.gy, true);
          const [bR, bG, bB] = smoothRgb(r.gy, false);
          const gapSteps = Math.max(0, r.signedGap);
          const maxUnder = Math.min(analysis.extWidth, Math.max(10, Math.round(r.armWidth * 0.48)));

          for (let step = 0; step <= gapSteps + maxUnder; step++) {
            const gx = r.bodyOuterX + outwardDir * step;
            if (step > gapSteps && !inPartInterior(arm, gx, r.gy, step <= gapSteps + 2 ? 0 : 2)) break;
            const nx = gx - newX;
            if (nx < 0 || nx >= newW) break;
            const o = (by * newW + nx) * 4;
            if (od[o + 3] >= 240) continue;

            if (step <= gapSteps) {
              if (src && gx >= 0 && gx < src.width && r.gy >= 0 && r.gy < src.height && !hasFrontHairAt(gx, r.gy) && src.data[(r.gy * src.width + gx) * 4 + 3] >= 200) {
                const so = (r.gy * src.width + gx) * 4;
                od[o] = src.data[so];
                od[o + 1] = src.data[so + 1];
                od[o + 2] = src.data[so + 2];
                od[o + 3] = 255;
              } else {
                const mix = gapSteps > 0 ? step / gapSteps : 0;
                od[o] = Math.round(bR * (1 - mix) + aR * mix);
                od[o + 1] = Math.round(bG * (1 - mix) + aG * mix);
                od[o + 2] = Math.round(bB * (1 - mix) + aB * mix);
                od[o + 3] = 255;
              }
              written++;
            } else {
              const insideStep = step - gapSteps;
              const t = insideStep / Math.max(1, maxUnder);
              const fade = insideStep > maxUnder - 4 ? Math.max(0, (maxUnder - insideStep + 1) / 5) : 1;
              const shade = 1 - 0.1 * t;
              const alpha = Math.round(255 * fade);
              if (alpha <= od[o + 3]) continue;
              od[o] = Math.round(bR * shade);
              od[o + 1] = Math.round(bG * shade);
              od[o + 2] = Math.round(bB * shade);
              od[o + 3] = alpha;
              written++;
            }
          }
        }

        if (written >= minWritten) {
          padAlphaEdges(outImg, 4, 16);
          if (nextParts === parts) nextParts = [...parts];
          nextParts[torsoIdx] = {
            ...torsoPart,
            image: outImg,
            x: newX,
          };
          if (!extendedIds.includes(torsoPart.id)) extendedIds.push(torsoPart.id);
        }
      }
    }
  }

  return { extendedIds, parts: nextParts };
}

/**
 * Anchors misplaced bounding-box-corner shoulder pivots (for example on raised arms whose fingertips sit
 * higher and further inward than the shoulder) onto the true arm ↔ upper-torso contact centroid before Stage 2
 * arm subdivision and Live2D rigging.
 */
export function anchorArmShoulderPivots(parts: Part[], layout: Layout): { parts: Part[]; anchoredIds: string[] } {
  const torsos = parts.filter((p) => /^(?:body|body_inner|jacket_torso|collar)$/i.test(p.id));
  const primaryBody = parts.find((p) => /^(?:body|body_inner|jacket_torso)$/i.test(p.id)) ?? torsos[0];
  if (!primaryBody) return { anchoredIds: [], parts };

  const bodyTop = Math.round(primaryBody.y);
  const upperTorsoMaxY = bodyTop + Math.max(Math.round(layout.face.h * 1.15), Math.round(primaryBody.image.height * 0.42));
  const nearTol = Math.max(14, Math.round(layout.face.w * 0.09));

  const isNearUpperTorso = (px: number, py: number): boolean => {
    if (py < bodyTop - nearTol || py > upperTorsoMaxY + nearTol) return false;
    for (const tp of torsos) {
      const ox = Math.round(tp.x);
      const oy = Math.round(tp.y);
      const tw = tp.image.width;
      const th = tp.image.height;
      const x0 = Math.max(0, Math.floor(px - nearTol) - ox);
      const x1 = Math.min(tw - 1, Math.ceil(px + nearTol) - ox);
      const y0 = Math.max(0, Math.floor(py - nearTol) - oy);
      const y1 = Math.min(th - 1, Math.ceil(py + nearTol) - oy);
      if (x1 < x0 || y1 < y0) continue;
      for (let y = y0; y <= y1; y += 2) {
        const row = y * tw;
        for (let x = x0; x <= x1; x += 2) {
          if (tp.image.data[(row + x) * 4 + 3] >= 120) return true;
        }
      }
    }
    return false;
  };

  let nextParts = parts;
  const anchoredIds: string[] = [];

  for (const side of ['l', 'r'] as const) {
    const idx = nextParts.findIndex((p) => p.id.toLowerCase() === `arm_${side}` || p.id.toLowerCase() === `arm_${side}_upper`);
    if (idx < 0) continue;
    const arm = nextParts[idx];
    if (arm.pivot && isNearUpperTorso(arm.pivot.x, arm.pivot.y)) continue;

    const aox = Math.round(arm.x);
    const aoy = Math.round(arm.y);
    const aw = arm.image.width;
    const ah = arm.image.height;
    const ad = arm.image.data;
    const step = Math.max(1, Math.floor(Math.max(aw, ah) / 140));

    let ovSumX = 0;
    let ovSumY = 0;
    let ovCnt = 0;
    for (const tp of torsos) {
      const tox = Math.round(tp.x);
      const toy = Math.round(tp.y);
      const tw = tp.image.width;
      const th = tp.image.height;
      const td = tp.image.data;
      const ix0 = Math.max(aox, tox);
      const ix1 = Math.min(aox + aw, tox + tw);
      const iy0 = Math.max(aoy, toy);
      const iy1 = Math.min(aoy + ah, toy + th, upperTorsoMaxY);
      if (ix1 <= ix0 || iy1 <= iy0) continue;
      for (let gy = iy0; gy < iy1; gy += step) {
        const aRow = (gy - aoy) * aw;
        const tRow = (gy - toy) * tw;
        for (let gx = ix0; gx < ix1; gx += step) {
          if (ad[(aRow + (gx - aox)) * 4 + 3] < 120) continue;
          if (td[(tRow + (gx - tox)) * 4 + 3] < 120) continue;
          ovSumX += gx;
          ovSumY += gy;
          ovCnt++;
        }
      }
    }

    if (ovCnt > 0) {
      const nextPivot = {
        x: Math.round((ovSumX / ovCnt) * 10) / 10,
        y: Math.round((ovSumY / ovCnt) * 10) / 10,
      };
      if (nextParts === parts) nextParts = [...parts];
      nextParts[idx] = { ...arm, pivot: nextPivot };
      anchoredIds.push(arm.id);
    }
  }

  return { anchoredIds, parts: nextParts };
}

export interface IrisContainmentFallbackResult {
  parts: Part[];
  healedSides: ('l' | 'r')[];
}

/**
 * Source-independent fallback healer for `eye_iris_uncontained`: when an iris sits outside or only partially
 * overlaps its companion sclera, snaps/expands the sclera backing gently behind the iris (using the sclera's
 * sampled eyeball tone) so gaze animation never exposes missing sclera or disconnects the pupil.
 */
export function ensureEyeIrisContainedFallback(parts: Part[]): IrisContainmentFallbackResult {
  let nextParts = parts;
  const healedSides: ('l' | 'r')[] = [];

  for (const side of ['l', 'r'] as const) {
    const irisIdx = nextParts.findIndex((p) => p.id === `eye_${side}_iris`);
    const scleraIdx = nextParts.findIndex((p) => p.id === `eye_${side}_sclera`);
    if (irisIdx < 0 || scleraIdx < 0) continue;

    const iris = nextParts[irisIdx];
    const sclera = nextParts[scleraIdx];
    const iw = iris.image.width;
    const ih = iris.image.height;
    const idata = iris.image.data;
    const iox = Math.round(iris.x);
    const ioy = Math.round(iris.y);

    const sw = sclera.image.width;
    const sh = sclera.image.height;
    const sdata = sclera.image.data;
    const sox = Math.round(sclera.x);
    const soy = Math.round(sclera.y);

    // Measure current iris containment inside sclera
    let irisPx = 0;
    let insidePx = 0;
    let irisSumX = 0;
    let irisSumY = 0;
    for (let y = 0; y < ih; y++) {
      const row = y * iw;
      const gy = ioy + y;
      for (let x = 0; x < iw; x++) {
        if (idata[(row + x) * 4 + 3] < 96) continue;
        irisPx++;
        const gx = iox + x;
        irisSumX += gx;
        irisSumY += gy;
        const sx = gx - sox;
        const sy = gy - soy;
        if (sx >= 0 && sx < sw && sy >= 0 && sy < sh && sdata[(sy * sw + sx) * 4 + 3] >= 96) {
          insidePx++;
        }
      }
    }
    if (irisPx === 0 || insidePx / irisPx >= 0.55) continue;

    // Sample average sclera eyeball color
    let sr = 0;
    let sg = 0;
    let sb = 0;
    let scnt = 0;
    let scleraSumX = 0;
    let scleraSumY = 0;
    for (let y = 0; y < sh; y++) {
      const row = y * sw;
      for (let x = 0; x < sw; x++) {
        const o = (row + x) * 4;
        if (sdata[o + 3] < 160) continue;
        sr += sdata[o];
        sg += sdata[o + 1];
        sb += sdata[o + 2];
        scleraSumX += sox + x;
        scleraSumY += soy + y;
        scnt++;
      }
    }
    if (scnt === 0) continue;
    const fillR = Math.round(sr / scnt);
    const fillG = Math.round(sg / scnt);
    const fillB = Math.round(sb / scnt);

    // If sclera drifted completely off the iris (centroid far away and near-zero overlap), translate sclera onto iris
    const irisCx = irisSumX / irisPx;
    const irisCy = irisSumY / irisPx;
    const scleraCx = scleraSumX / scnt;
    const scleraCy = scleraSumY / scnt;
    if (insidePx / irisPx < 0.15 && Math.hypot(irisCx - scleraCx, irisCy - scleraCy) > Math.max(iw, ih) * 0.45) {
      if (nextParts === parts) nextParts = [...parts];
      nextParts[scleraIdx] = {
        ...sclera,
        x: Math.round(sclera.x + (irisCx - scleraCx)),
        y: Math.round(sclera.y + (irisCy - scleraCy)),
      };
      healedSides.push(side);
      continue;
    }

    // Otherwise expand sclera canvas behind the iris opaque footprint (inset slightly so zero white leaks outside)
    const x0 = Math.min(sox, iox);
    const y0 = Math.min(soy, ioy);
    const x1 = Math.max(sox + sw, iox + iw);
    const y1 = Math.max(soy + sh, ioy + ih);
    const nw = x1 - x0;
    const nh = y1 - y0;
    const outImg = createImage(nw, nh);
    const dxS = sox - x0;
    const dyS = soy - y0;
    for (let y = 0; y < sh; y++) {
      outImg.data.set(sdata.subarray(y * sw * 4, (y + 1) * sw * 4), ((y + dyS) * nw + dxS) * 4);
    }
    const od = outImg.data;
    let added = 0;
    for (let y = 0; y < ih; y++) {
      const row = y * iw;
      const dy = ioy + y - y0;
      for (let x = 0; x < iw; x++) {
        const ia = idata[(row + x) * 4 + 3];
        if (ia < 120) continue;
        const dx = iox + x - x0;
        const o = (dy * nw + dx) * 4;
        if (od[o + 3] >= 220) continue;
        od[o] = fillR;
        od[o + 1] = fillG;
        od[o + 2] = fillB;
        od[o + 3] = Math.max(od[o + 3], ia);
        added++;
      }
    }
    if (added > 0) {
      padAlphaEdges(outImg, 4, 16);
      if (nextParts === parts) nextParts = [...parts];
      nextParts[scleraIdx] = {
        ...sclera,
        image: outImg,
        x: x0,
        y: y0,
      };
      healedSides.push(side);
    }
  }

  return { healedSides, parts: nextParts };
}

export type ClosedEyeRepairReason = 'empty' | 'open_ring' | 'sclera_fill';

export interface ClosedEyeSanitizeResult {
  parts: Part[];
  reasons: Record<string, ClosedEyeRepairReason>;
  repairedIds: string[];
}

/**
 * Validates and repairs corrupted `eye_{l,r}_closed` expression variants.
 *
 * When an image model receives an open-eyed reference crop for `eyes_closed`, it can leave the
 * open upper & lower eyelashes in place and simply erase the iris — producing creepy blank white
 * eyeballs or hollow open eye rings during `sleep` (晚安) and `cry` (大哭) expressions, or output
 * an empty layer that hides the eyes completely.
 *
 * Works in the character's rest-pose eye-line coordinate frame (`headRoll`) so tilted heads are
 * analysed and repaired accurately, while leaving healthy closed-eye arcs (including those with a
 * faint eyelid crease above the main lash) untouched.
 */
export function sanitizeClosedEyeVariants(parts: Part[]): ClosedEyeSanitizeResult {
  const closedIndices: { idx: number; side: 'l' | 'r' }[] = [];
  for (let i = 0; i < parts.length; i++) {
    const m = /^eye_([lr])_closed$/i.exec(parts[i].id);
    if (m) closedIndices.push({ idx: i, side: m[1].toLowerCase() as 'l' | 'r' });
  }
  if (closedIndices.length === 0) return { parts, reasons: {}, repairedIds: [] };

  const byId = new Map(parts.map((p) => [p.id.toLowerCase(), p]));

  // Estimate face median luminance so lash / sclera thresholds adapt to skin tone
  let faceMedLuma = 225;
  const facePart = byId.get('face') ?? byId.get('face_base');
  if (facePart && facePart.image.width >= 8 && facePart.image.height >= 8) {
    const { width: fw, height: fh, data: fd } = facePart.image;
    const fx0 = Math.floor(fw * 0.2);
    const fx1 = Math.ceil(fw * 0.8);
    const fy0 = Math.floor(fh * 0.25);
    const fy1 = Math.ceil(fh * 0.82);
    const step = Math.max(1, Math.floor(Math.sqrt(((fx1 - fx0) * (fy1 - fy0)) / 600)));
    const lumas: number[] = [];
    for (let y = fy0; y < fy1; y += step) {
      const row = y * fw;
      for (let x = fx0; x < fx1; x += step) {
        const o = (row + x) * 4;
        if (fd[o + 3] < 200) continue;
        lumas.push(0.299 * fd[o] + 0.587 * fd[o + 1] + 0.114 * fd[o + 2]);
      }
    }
    if (lumas.length >= 16) {
      lumas.sort((a, b) => a - b);
      faceMedLuma = lumas[lumas.length >> 1];
    }
  }

  // Compute rest-pose head roll from open-eye centers (L -> R) so tilted characters work cleanly
  const openCenterOf = (side: 'l' | 'r'): { x: number; y: number } | null => {
    const peers = [
      byId.get(`eye_${side}_sclera`),
      byId.get(`eye_${side}_lashes_upper`),
      byId.get(`eye_${side}_lashes`),
      byId.get(`eye_${side}_lashes_lower`),
      byId.get(`eye_${side}_iris`),
      byId.get(`eye_${side}`),
    ].filter((p): p is Part => !!p);
    if (peers.length === 0) return null;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const p of peers) {
      x0 = Math.min(x0, p.x);
      y0 = Math.min(y0, p.y);
      x1 = Math.max(x1, p.x + p.image.width);
      y1 = Math.max(y1, p.y + p.image.height);
    }
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  };
  const centerL = openCenterOf('l');
  const centerR = openCenterOf('r');
  let headRoll = 0;
  if (centerL && centerR && centerR.x - centerL.x > 1) {
    const a = Math.atan2(centerR.y - centerL.y, centerR.x - centerL.x);
    if (Math.abs(a) >= 0.008) headRoll = Math.max(-Math.PI / 4, Math.min(Math.PI / 4, a));
  }
  const cosR = Math.cos(headRoll);
  const sinR = Math.sin(headRoll);

  let nextParts = parts;
  const repairedIds: string[] = [];
  const reasons: Record<string, ClosedEyeRepairReason> = {};
  const dropIndices = new Set<number>();

  for (const { idx: closedIdx, side } of closedIndices) {
    const closedPart = parts[closedIdx];
    const sclera = byId.get(`eye_${side}_sclera`) ?? null;
    const upperLash = byId.get(`eye_${side}_lashes_upper`) ?? null;
    const allLash = byId.get(`eye_${side}_lashes`) ?? null;
    const lowerLash = byId.get(`eye_${side}_lashes_lower`) ?? null;
    const wholeEye = byId.get(`eye_${side}`) ?? null;
    const iris = byId.get(`eye_${side}_iris`) ?? null;
    const openPeers = [sclera, upperLash, allLash, lowerLash, wholeEye, iris].filter((p): p is Part => !!p);
    if (openPeers.length === 0) continue;

    // Anchor local (u, v) frame on open-eye bounding center
    let ox0 = Infinity;
    let oy0 = Infinity;
    let ox1 = -Infinity;
    let oy1 = -Infinity;
    for (const p of openPeers) {
      ox0 = Math.min(ox0, p.x);
      oy0 = Math.min(oy0, p.y);
      ox1 = Math.max(ox1, p.x + p.image.width);
      oy1 = Math.max(oy1, p.y + p.image.height);
    }
    const cx = (ox0 + ox1) / 2;
    const cy = (oy0 + oy1) / 2;
    const toU = (gx: number, gy: number) => (gx - cx) * cosR + (gy - cy) * sinR;
    const toV = (gx: number, gy: number) => -(gx - cx) * sinR + (gy - cy) * cosR;

    // Measure tight opaque local bounds of the open eye (and sclera specifically when present)
    let openMinU = Infinity;
    let openMaxU = -Infinity;
    let openMinV = Infinity;
    let openMaxV = -Infinity;
    const measureBounds = (p: Part) => {
      const { width: pw, height: ph, data: pd } = p.image;
      const step = Math.max(1, Math.floor(Math.max(pw, ph) / 96));
      let minU = Infinity;
      let maxU = -Infinity;
      let minV = Infinity;
      let maxV = -Infinity;
      for (let y = 0; y < ph; y += step) {
        const gy = p.y + y;
        const row = y * pw;
        for (let x = 0; x < pw; x += step) {
          if (pd[(row + x) * 4 + 3] < 32) continue;
          const gx = p.x + x;
          const u = toU(gx, gy);
          const v = toV(gx, gy);
          if (u < minU) minU = u;
          if (u > maxU) maxU = u;
          if (v < minV) minV = v;
          if (v > maxV) maxV = v;
        }
      }
      return { maxU, maxV, minU, minV };
    };
    for (const p of openPeers) {
      const b = measureBounds(p);
      if (b.minU < openMinU) openMinU = b.minU;
      if (b.maxU > openMaxU) openMaxU = b.maxU;
      if (b.minV < openMinV) openMinV = b.minV;
      if (b.maxV > openMaxV) openMaxV = b.maxV;
    }
    const openW = openMaxU - openMinU;
    const openH = openMaxV - openMinV;
    if (!Number.isFinite(openW) || !Number.isFinite(openH) || openW < 8 || openH < 6) continue;
    const openMidV = (openMinV + openMaxV) / 2;

    const sclBounds = sclera ? measureBounds(sclera) : { maxU: openMaxU, maxV: openMaxV, minU: openMinU, minV: openMinV };
    const sclW = Math.max(1, sclBounds.maxU - sclBounds.minU);
    const sclH = Math.max(1, sclBounds.maxV - sclBounds.minV);
    const sclMidU = (sclBounds.minU + sclBounds.maxU) / 2;
    const sclMidV = (sclBounds.minV + sclBounds.maxV) / 2;

    const darkLumaCut = faceMedLuma - 34;
    const brightLumaCut = Math.max(198, faceMedLuma - 12);
    const isDarkPx = (r: number, g: number, b: number, a: number): boolean => {
      if (a < 64) return false;
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      return luma < darkLumaCut || Math.max(r, g, b) < 145;
    };
    const isBrightWhitePx = (r: number, g: number, b: number, a: number): boolean => {
      if (a < 96) return false;
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
      return luma >= brightLumaCut && sat <= 0.24;
    };

    const { width: cw, height: ch, data: cd } = closedPart.image;
    const cox = Math.round(closedPart.x);
    const coy = Math.round(closedPart.y);

    // Column profile along central 70% of the open eye width
    const colStartU = openMinU + openW * 0.15;
    const colSpanU = Math.max(1, openW * 0.7);
    const nCols = Math.max(12, Math.min(48, Math.round(colSpanU)));
    const upperCount = new Int32Array(nCols);
    const centerCount = new Int32Array(nCols);
    const lowerCount = new Int32Array(nCols);
    const upperMaxV = new Float32Array(nCols).fill(-Infinity);
    const lowerMinV = new Float32Array(nCols).fill(Infinity);
    const upperMinLuma = new Float32Array(nCols).fill(255);
    const lowerMinLuma = new Float32Array(nCols).fill(255);

    let darkCount = 0;
    let darkMinU = Infinity;
    let darkMaxU = -Infinity;

    for (let y = 0; y < ch; y++) {
      const gy = coy + y;
      const row = y * cw;
      for (let x = 0; x < cw; x++) {
        const o = (row + x) * 4;
        const a = cd[o + 3];
        if (a < 64) continue;
        const r = cd[o];
        const g = cd[o + 1];
        const b = cd[o + 2];
        if (!isDarkPx(r, g, b, a)) continue;
        const gx = cox + x;
        const u = toU(gx, gy);
        const v = toV(gx, gy);
        darkCount++;
        if (u < darkMinU) darkMinU = u;
        if (u > darkMaxU) darkMaxU = u;

        const cf = ((u - colStartU) / colSpanU) * nCols;
        const col = Math.floor(cf);
        if (col < 0 || col >= nCols) continue;
        const luma = 0.299 * r + 0.587 * g + 0.114 * b;
        if (v <= openMidV - openH * 0.1) {
          upperCount[col]++;
          if (v > upperMaxV[col]) upperMaxV[col] = v;
          if (luma < upperMinLuma[col]) upperMinLuma[col] = luma;
        } else if (v >= openMidV + openH * 0.15) {
          lowerCount[col]++;
          if (v < lowerMinV[col]) lowerMinV[col] = v;
          if (luma < lowerMinLuma[col]) lowerMinLuma[col] = luma;
        } else {
          centerCount[col]++;
        }
      }
    }

    // Check 1: Bright white sclera fill inside the open eye's inner aperture
    let scleraInnerTotal = 0;
    let closedBrightInSclera = 0;
    let closedDarkInCenter = 0;
    if (sclera) {
      const { width: sw, height: sh, data: sd } = sclera.image;
      const sox = Math.round(sclera.x);
      const soy = Math.round(sclera.y);
      const sStep = Math.max(1, Math.floor(Math.max(sw, sh) / 64));
      for (let y = 0; y < sh; y += sStep) {
        const gy = soy + y;
        const sRow = y * sw;
        for (let x = 0; x < sw; x += sStep) {
          if (sd[(sRow + x) * 4 + 3] < 128) continue;
          const gx = sox + x;
          const u = toU(gx, gy);
          const v = toV(gx, gy);
          if (Math.abs(u - sclMidU) > sclW * 0.42 || Math.abs(v - sclMidV) > sclH * 0.38) continue;
          scleraInnerTotal++;
          const lx = gx - cox;
          const ly = gy - coy;
          if (lx < 0 || lx >= cw || ly < 0 || ly >= ch) continue;
          const co = (ly * cw + lx) * 4;
          const ca = cd[co + 3];
          if (ca < 64) continue;
          const cr = cd[co];
          const cg = cd[co + 1];
          const cb = cd[co + 2];
          if (isDarkPx(cr, cg, cb, ca)) {
            if (Math.abs(v - sclMidV) <= sclH * 0.24) closedDarkInCenter++;
          } else if (isBrightWhitePx(cr, cg, cb, ca)) {
            closedBrightInSclera++;
          }
        }
      }
    }

    // Check 2: Hollow open-eye ring (substantial dark upper lash + lower lash straddling an empty/white center)
    let openRingCols = 0;
    for (let c = 0; c < nCols; c++) {
      if (upperCount[c] <= 0 || lowerCount[c] <= 0 || centerCount[c] > 0) continue;
      const gap = lowerMinV[c] - upperMaxV[c];
      if (gap < openH * 0.34) continue;
      if (upperMaxV[c] > openMidV - openH * 0.08 || lowerMinV[c] < openMidV + openH * 0.16) continue;
      // Distinguish open upper+lower lashes from a faint thin eyelid crease above a thick centered main lash
      if (upperCount[c] < Math.max(1, lowerCount[c] * 0.45)) continue;
      if (upperMinLuma[c] > lowerMinLuma[c] + 45) continue;
      openRingCols++;
    }

    let reason: ClosedEyeRepairReason | null = null;
    if (darkCount < 12 || darkMaxU - darkMinU < openW * 0.36) {
      reason = 'empty';
    } else if (
      scleraInnerTotal >= 20 &&
      closedBrightInSclera / scleraInnerTotal >= 0.28 &&
      closedDarkInCenter / scleraInnerTotal < 0.18
    ) {
      reason = 'sclera_fill';
    } else if (openRingCols / nCols >= 0.28) {
      reason = 'open_ring';
    }

    if (!reason) continue;

    // Repair: synthesize a clean downward-curved closed lash arc directly from the character's own upper eyelash
    const lashSource = upperLash ?? allLash ?? closedPart;
    const filterUpperOnly = lashSource === allLash || lashSource === closedPart;
    const filterDarkOnly = lashSource === closedPart;
    const { width: lw, height: lh, data: ld } = lashSource.image;
    const lox = Math.round(lashSource.x);
    const loy = Math.round(lashSource.y);

    // Measure source upper-lash local (u, v) profile in 1px u-bins
    let srcMinU = Infinity;
    let srcMaxU = -Infinity;
    let srcMinV = Infinity;
    let srcMaxV = -Infinity;
    let srcValidPx = 0;
    const maxAllowedV = lashSource === closedPart ? openMidV : openMidV + openH * 0.18;

    for (let y = 0; y < lh; y++) {
      const gy = loy + y;
      const row = y * lw;
      for (let x = 0; x < lw; x++) {
        const o = (row + x) * 4;
        const a = ld[o + 3];
        if (a < 24) continue;
        if (filterDarkOnly && !isDarkPx(ld[o], ld[o + 1], ld[o + 2], a)) continue;
        const gx = lox + x;
        const v = toV(gx, gy);
        if (filterUpperOnly && v > maxAllowedV) continue;
        const u = toU(gx, gy);
        if (u < srcMinU) srcMinU = u;
        if (u > srcMaxU) srcMaxU = u;
        if (v < srcMinV) srcMinV = v;
        if (v > srcMaxV) srcMaxV = v;
        srcValidPx++;
      }
    }

    if (srcValidPx < 10 || srcMaxU - srcMinU < 4) {
      // No usable lash source to synthesize from: drop broken closed-eye variant so eyeOpen squash takes over
      dropIndices.add(closedIdx);
      repairedIds.push(closedPart.id);
      reasons[closedPart.id] = reason;
      continue;
    }

    const u0Bin = Math.floor(srcMinU);
    const uBins = Math.max(1, Math.ceil(srcMaxU) - u0Bin + 1);
    const sumV = new Float64Array(uBins);
    const sumW = new Float64Array(uBins);
    for (let y = 0; y < lh; y++) {
      const gy = loy + y;
      const row = y * lw;
      for (let x = 0; x < lw; x++) {
        const o = (row + x) * 4;
        const a = ld[o + 3];
        if (a < 24) continue;
        if (filterDarkOnly && !isDarkPx(ld[o], ld[o + 1], ld[o + 2], a)) continue;
        const gx = lox + x;
        const v = toV(gx, gy);
        if (filterUpperOnly && v > maxAllowedV) continue;
        const u = toU(gx, gy);
        const bi = Math.max(0, Math.min(uBins - 1, Math.round(u - u0Bin)));
        const luma = 0.299 * ld[o] + 0.587 * ld[o + 1] + 0.114 * ld[o + 2];
        const w = (a / 255) * (1.2 - 0.7 * (luma / 255));
        sumV[bi] += v * w;
        sumW[bi] += w;
      }
    }

    // Fill sparse bins by linear interpolation & box-smooth centerline
    const rawCenter = new Float32Array(uBins);
    let lastValid = -1;
    for (let i = 0; i < uBins; i++) {
      if (sumW[i] > 0) {
        const cur = sumV[i] / sumW[i];
        rawCenter[i] = cur;
        if (lastValid >= 0 && i > lastValid + 1) {
          const prev = rawCenter[lastValid];
          const span = i - lastValid;
          for (let j = lastValid + 1; j < i; j++) {
            rawCenter[j] = prev + ((cur - prev) * (j - lastValid)) / span;
          }
        } else if (lastValid < 0) {
          for (let j = 0; j < i; j++) rawCenter[j] = cur;
        }
        lastValid = i;
      }
    }
    if (lastValid >= 0 && lastValid < uBins - 1) {
      for (let j = lastValid + 1; j < uBins; j++) rawCenter[j] = rawCenter[lastValid];
    }

    const smoothR = Math.max(2, Math.min(10, Math.round(openW * 0.04)));
    const centerV = new Float32Array(uBins);
    for (let i = 0; i < uBins; i++) {
      let acc = 0;
      let cnt = 0;
      const lo = Math.max(0, i - smoothR);
      const hi = Math.min(uBins - 1, i + smoothR);
      for (let j = lo; j <= hi; j++) {
        acc += rawCenter[j];
        cnt++;
      }
      centerV[i] = cnt > 0 ? acc / cnt : openMidV;
    }

    // Measure median stroke thickness across the central 60% of the lash so vertical outer-corner
    // eye-rim walls don't hang down like spikes once the upper lid closes into a curved arc.
    const colMinV = new Float32Array(uBins).fill(Infinity);
    const colMaxV = new Float32Array(uBins).fill(-Infinity);
    for (let y = 0; y < lh; y++) {
      const gy = loy + y;
      const row = y * lw;
      for (let x = 0; x < lw; x++) {
        const o = (row + x) * 4;
        const a = ld[o + 3];
        if (a < 48) continue;
        if (filterDarkOnly && !isDarkPx(ld[o], ld[o + 1], ld[o + 2], a)) continue;
        const gx = lox + x;
        const v = toV(gx, gy);
        if (filterUpperOnly && v > maxAllowedV) continue;
        const u = toU(gx, gy);
        const bi = Math.max(0, Math.min(uBins - 1, Math.round(u - u0Bin)));
        if (v < colMinV[bi]) colMinV[bi] = v;
        if (v > colMaxV[bi]) colMaxV[bi] = v;
      }
    }
    const centralThicknesses: number[] = [];
    const cLo = Math.floor(uBins * 0.2);
    const cHi = Math.ceil(uBins * 0.8);
    for (let i = cLo; i < cHi; i++) {
      if (colMaxV[i] > colMinV[i]) centralThicknesses.push(colMaxV[i] - colMinV[i]);
    }
    centralThicknesses.sort((a, b) => a - b);
    const medianStrokeH = centralThicknesses.length > 0 ? centralThicknesses[centralThicknesses.length >> 1] : openH * 0.2;

    // Target relaxed closed-eye lash arc (`‿` / gentle downward curve sitting at lower-middle eye line)
    const uMid = (srcMinU + srcMaxU) / 2;
    const uHalf = Math.max(4, (srcMaxU - srcMinU) / 2);
    const targetBaseV = openMidV + openH * 0.04;
    const sag = Math.max(2, Math.min(openH * 0.16, openW * 0.085));
    const maxHalfThick = Math.max(6, Math.min(openH * 0.34, medianStrokeH * 0.95 + 4));

    const destMinU = srcMinU - 4;
    const destMaxU = srcMaxU + 4;
    const destMinV = targetBaseV - maxHalfThick;
    const destMaxV = targetBaseV + sag + maxHalfThick;

    // Project destination local rectangle corners back to global canvas space
    const corners: [number, number][] = [
      [destMinU, destMinV],
      [destMaxU, destMinV],
      [destMinU, destMaxV],
      [destMaxU, destMaxV],
    ];
    let outMinX = Infinity;
    let outMinY = Infinity;
    let outMaxX = -Infinity;
    let outMaxY = -Infinity;
    for (const [u, v] of corners) {
      const gx = cx + u * cosR - v * sinR;
      const gy = cy + u * sinR + v * cosR;
      if (gx < outMinX) outMinX = gx;
      if (gx > outMaxX) outMaxX = gx;
      if (gy < outMinY) outMinY = gy;
      if (gy > outMaxY) outMaxY = gy;
    }
    const outX = Math.floor(outMinX) - 2;
    const outY = Math.floor(outMinY) - 2;
    const outW = Math.max(1, Math.ceil(outMaxX) - outX + 2);
    const outH = Math.max(1, Math.ceil(outMaxY) - outY + 2);
    const outImg = createImage(outW, outH);
    const od = outImg.data;

    const sampleLash = (fx: number, fy: number, outRgba: [number, number, number, number]): void => {
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const tx = fx - x0;
      const ty = fy - y0;
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let dy = 0; dy <= 1; dy++) {
        const sy = y0 + dy;
        if (sy < 0 || sy >= lh) continue;
        const wy = dy === 0 ? 1 - ty : ty;
        const sRow = sy * lw;
        for (let dx = 0; dx <= 1; dx++) {
          const sx = x0 + dx;
          if (sx < 0 || sx >= lw) continue;
          const o = (sRow + sx) * 4;
          const pa = ld[o + 3];
          if (pa === 0) continue;
          if (filterDarkOnly && !isDarkPx(ld[o], ld[o + 1], ld[o + 2], pa)) continue;
          if (filterUpperOnly && toV(lox + sx, loy + sy) > maxAllowedV) continue;
          const w = (dx === 0 ? 1 - tx : tx) * wy;
          const aw = w * (pa / 255);
          r += ld[o] * aw;
          g += ld[o + 1] * aw;
          b += ld[o + 2] * aw;
          a += aw;
        }
      }
      if (a > 1e-4) {
        outRgba[0] = Math.round(r / a);
        outRgba[1] = Math.round(g / a);
        outRgba[2] = Math.round(b / a);
        outRgba[3] = Math.min(255, Math.round(a * 255));
      } else {
        outRgba[3] = 0;
      }
    };

    const pxRgba: [number, number, number, number] = [0, 0, 0, 0];
    for (let y = 0; y < outH; y++) {
      const gy = outY + y;
      const dRow = y * outW;
      for (let x = 0; x < outW; x++) {
        const gx = outX + x;
        const u = toU(gx, gy);
        if (u < srcMinU - 2 || u > srcMaxU + 2) continue;
        const v = toV(gx, gy);
        const t = Math.max(-1, Math.min(1, (u - uMid) / uHalf));
        const destCenter = targetBaseV + (1 - t * t) * sag;
        const dvDest = v - destCenter;
        if (Math.abs(dvDest) > maxHalfThick) continue;
        const bi = Math.max(0, Math.min(uBins - 1, Math.round(u - u0Bin)));
        // Taper stroke height smoothly near eye corners where open lashes wrap vertically down the eye rim
        const localThick = colMaxV[bi] > colMinV[bi] ? colMaxV[bi] - colMinV[bi] : medianStrokeH;
        const cornerSquash = localThick > medianStrokeH * 1.15 ? Math.max(0.32, (medianStrokeH * 1.05) / localThick) : 1;
        const thickScale = 0.82 * (1 - 0.28 * t * t) * cornerSquash;
        const srcV = centerV[bi] + dvDest / thickScale;
        const srcGx = cx + u * cosR - srcV * sinR;
        const srcGy = cy + u * sinR + srcV * cosR;
        sampleLash(srcGx - lox, srcGy - loy, pxRgba);
        if (pxRgba[3] < 8) continue;
        const o = (dRow + x) * 4;
        od[o] = pxRgba[0];
        od[o + 1] = pxRgba[1];
        od[o + 2] = pxRgba[2];
        od[o + 3] = pxRgba[3];
      }
    }

    const trimmed = trimTransparent(outImg);
    if (trimmed) {
      padAlphaEdges(trimmed.image, 4, 16);
      if (nextParts === parts) nextParts = [...parts];
      nextParts[closedIdx] = {
        ...closedPart,
        image: trimmed.image,
        x: outX + trimmed.dx,
        y: outY + trimmed.dy,
      };
    } else {
      dropIndices.add(closedIdx);
    }
    repairedIds.push(closedPart.id);
    reasons[closedPart.id] = reason;
  }

  if (dropIndices.size > 0) {
    nextParts = nextParts.filter((_, i) => !dropIndices.has(i));
  }

  return { parts: nextParts, reasons, repairedIds };
}

const REAR_BODY_GARMENT_RE =
  /(?:^|[^a-z])(?:back[_\s-]?skirt|skirt[_\s-]?back|rear[_\s-]?skirt|inner[_\s-]?skirt|under[_\s-]?skirt|petticoat|dress[_\s-]?train|skirt[_\s-]?train|coat[_\s-]?tail|coattail|wings?)(?:$|[^a-z])|backskirt|skirtback|rearskirt|innerskirt|underskirt|petticoat|dresstrain|skirttrain|coattail|后裙|内裙|衬裙|裙尾|后摆|燕尾|翅膀/i;

/** Returns true when a layer id or display label explicitly describes a rear lower-body/back garment (back skirt, petticoat, train, coat-tail, wings). */
export function isRearBodyGarmentLabel(text: string): boolean {
  return REAR_BODY_GARMENT_RE.test(text);
}

export interface SeparateBackSkirtResult {
  parts: Part[];
  addedBackSkirt: boolean;
  /** IDs of parts whose pixels or z-order were modified (including newly added `skirt_back`). */
  touchedIds: string[];
}

/**
 * Separates rear-skirt / inner-petticoat / rear coat-tail fabric hanging behind or between exposed legs
 * off front `skirt` / `skirt_{l,c,r}` layers onto a dedicated `skirt_back` layer positioned strictly behind
 * `leg_l*` / `leg_r*` (`z < minLegZ`), and ensures any existing `skirt_back` or rear-garment body accessory
 * stays behind the legs so Live2D skirt sway never swings back-skirt fabric in front of the thighs.
 *
 * Works both with `source` (fresh Nano Banana / See-through splits, catching continuous back-skirt fill painted
 * across visible legs) and without `source` (reopening saved models, using leg-emergence cutout geometry).
 * Plain short front-only skirts with no significant drop below leg emergence are left untouched.
 */
export function separateBackSkirt(
  parts: Part[],
  _layout?: Layout,
  opts: { source?: RawImage | null } = {},
): SeparateBackSkirtResult {
  const legParts = parts.filter((p) => /^leg_[lr](?:_(?:thigh|calf|foot))?$/i.test(p.id));
  if (legParts.length === 0) return { addedBackSkirt: false, parts, touchedIds: [] };

  const minLegZ = Math.min(...legParts.map((p) => p.z));
  const rearFloorZ = parts.reduce(
    (m, p) => (/^(?:back_hair(?:_low(?:_[lcr])?)?|tail)$/i.test(p.id) && p.z < minLegZ ? Math.max(m, p.z) : m),
    -Infinity,
  );
  const backSkirtZ =
    rearFloorZ > -Infinity
      ? Number(Math.max(rearFloorZ + 0.05, Math.min(minLegZ - 0.15, (rearFloorZ + minLegZ) / 2)).toFixed(2))
      : Number((minLegZ - 0.4).toFixed(2));

  let nextParts = parts;
  const touchedIds: string[] = [];
  const ensureMutable = () => {
    if (nextParts === parts) nextParts = [...parts];
  };

  // 1. Always enforce rear Z-order on an existing `skirt_back` or explicitly rear-named body accessory
  let hasSkirtBack = false;
  for (let i = 0; i < nextParts.length; i++) {
    const p = nextParts[i];
    const isExplicitBackSkirt = /^skirt_back$/i.test(p.id);
    if (isExplicitBackSkirt) hasSkirtBack = true;
    const isExplicitRearAcc =
      /^acc_soft_body_/i.test(p.id) &&
      (isRearBodyGarmentLabel(p.id) || (p.name ? isRearBodyGarmentLabel(p.name) : false) || (p.nameZh ? isRearBodyGarmentLabel(p.nameZh) : false));
    if ((isExplicitBackSkirt || isExplicitRearAcc) && p.z >= minLegZ) {
      ensureMutable();
      nextParts[i] = { ...p, z: backSkirtZ };
      touchedIds.push(p.id);
    }
  }

  // 2. Locate front skirt part(s) sitting above the legs (never slice `skirt_waist`)
  const skirtIndices: number[] = [];
  for (let i = 0; i < nextParts.length; i++) {
    const p = nextParts[i];
    if (/^skirt(?:_[lcr])?$/i.test(p.id) && p.z > minLegZ) {
      skirtIndices.push(i);
    }
  }
  if (hasSkirtBack || skirtIndices.length === 0) {
    return { addedBackSkirt: false, parts: nextParts, touchedIds };
  }

  skirtIndices.sort((a, b) => nextParts[a].z - nextParts[b].z);
  const skirtParts = skirtIndices.map((i) => nextParts[i]);

  // 3. Build tight union bounding box over skirts (extending downward by at most 64px for leg-emergence run confirmation)
  let skirtX0 = Infinity;
  let skirtY0 = Infinity;
  let skirtX1 = -Infinity;
  let skirtY1 = -Infinity;
  for (const p of skirtParts) {
    skirtX0 = Math.min(skirtX0, Math.floor(p.x));
    skirtY0 = Math.min(skirtY0, Math.floor(p.y));
    skirtX1 = Math.max(skirtX1, Math.ceil(p.x + p.image.width));
    skirtY1 = Math.max(skirtY1, Math.ceil(p.y + p.image.height));
  }
  let legMinY = Infinity;
  let legMaxY = -Infinity;
  for (const p of legParts) {
    legMinY = Math.min(legMinY, Math.floor(p.y));
    legMaxY = Math.max(legMaxY, Math.ceil(p.y + p.image.height));
  }
  const bx0 = skirtX0;
  const bx1 = skirtX1;
  const by0 = Math.min(skirtY0, legMinY);
  const by1 = Math.min(legMaxY, skirtY1 + 64);
  const skirtLocalY1 = skirtY1 - by0;
  const bw = bx1 - bx0;
  const bh = by1 - by0;
  if (bw < 16 || bh < 24 || bw * bh > 16_000_000) {
    return { addedBackSkirt: false, parts: nextParts, touchedIds };
  }

  const total = bw * bh;
  const source = opts.source ?? null;
  const legLMask = new Uint8Array(total);
  const legRMask = new Uint8Array(total);
  const legRGB = source ? new Uint8Array(total * 3) : null;
  const skirtAlpha = new Uint8Array(total);
  const skirtRGB = source ? new Uint8Array(total * 3) : null;

  let legLTop = bh;
  let legLBot = -1;
  let legLMinX = bw;
  let legLMaxX = -1;
  let legRTop = bh;
  let legRBot = -1;
  let legRMinX = bw;
  let legRMaxX = -1;
  const rowLMax = new Int32Array(bh).fill(-1);
  const rowRMin = new Int32Array(bh).fill(bw);
  for (const lp of legParts) {
    const isL = /^leg_l/i.test(lp.id);
    const targetMask = isL ? legLMask : legRMask;
    const ox = Math.round(lp.x) - bx0;
    const oy = Math.round(lp.y) - by0;
    const { width: lw, height: lh, data: ld } = lp.image;
    const yStart = Math.max(0, -oy);
    const yEnd = Math.min(lh, bh - oy);
    const xStart = Math.max(0, -ox);
    const xEnd = Math.min(lw, bw - ox);
    for (let y = yStart; y < yEnd; y++) {
      const ly = oy + y;
      const lRow = y * lw;
      const bRow = ly * bw;
      for (let x = xStart; x < xEnd; x++) {
        const o = (lRow + x) * 4;
        if (ld[o + 3] < 128) continue;
        const lx = ox + x;
        const bi = bRow + lx;
        targetMask[bi] = 1;
        if (isL) {
          if (ly < legLTop) legLTop = ly;
          if (ly > legLBot) legLBot = ly;
          if (lx < legLMinX) legLMinX = lx;
          if (lx > legLMaxX) legLMaxX = lx;
          if (lx > rowLMax[ly]) rowLMax[ly] = lx;
        } else {
          if (ly < legRTop) legRTop = ly;
          if (ly > legRBot) legRBot = ly;
          if (lx < legRMinX) legRMinX = lx;
          if (lx > legRMaxX) legRMaxX = lx;
          if (lx < rowRMin[ly]) rowRMin[ly] = lx;
        }
        if (legRGB) {
          const o3 = bi * 3;
          legRGB[o3] = ld[o];
          legRGB[o3 + 1] = ld[o + 1];
          legRGB[o3 + 2] = ld[o + 2];
        }
      }
    }
  }

  let totalSkirtPx = 0;
  for (const sp of skirtParts) {
    const ox = Math.round(sp.x) - bx0;
    const oy = Math.round(sp.y) - by0;
    const { width: sw, height: sh, data: sd } = sp.image;
    for (let y = 0; y < sh; y++) {
      const ly = oy + y;
      if (ly < 0 || ly >= bh) continue;
      const sRow = y * sw;
      const bRow = ly * bw;
      for (let x = 0; x < sw; x++) {
        const o = (sRow + x) * 4;
        const a = sd[o + 3];
        if (a < 16) continue;
        const lx = ox + x;
        if (lx < 0 || lx >= bw) continue;
        const bi = bRow + lx;
        if (a >= 128 && skirtAlpha[bi] < 128) totalSkirtPx++;
        if (a > skirtAlpha[bi]) skirtAlpha[bi] = a;
        if (skirtRGB && a >= 128) {
          const o3 = bi * 3;
          skirtRGB[o3] = sd[o];
          skirtRGB[o3 + 1] = sd[o + 1];
          skirtRGB[o3 + 2] = sd[o + 2];
        }
      }
    }
  }
  if (totalSkirtPx < 200) {
    return { addedBackSkirt: false, parts: nextParts, touchedIds };
  }

  // 4. Mark exposed leg pixels (uncovered by skirt, or visibly beating skirt in `source`)
  const legExposed = new Uint8Array(total);
  const srcW = source?.width ?? 0;
  const srcH = source?.height ?? 0;
  const srcD = source?.data ?? null;

  const legAnyMinY = Math.min(legLTop, legRTop);
  const legAnyMaxY = Math.max(legLBot, legRBot);
  const legAnyMinX = Math.min(legLMinX, legRMinX);
  const legAnyMaxX = Math.max(legLMaxX, legRMaxX);
  if (legAnyMinY <= legAnyMaxY && legAnyMinX <= legAnyMaxX) {
    if (!srcD || !legRGB || !skirtRGB) {
      for (let ly = legAnyMinY; ly <= legAnyMaxY; ly++) {
        const row = ly * bw;
        for (let lx = legAnyMinX; lx <= legAnyMaxX; lx++) {
          const bi = row + lx;
          if ((legLMask[bi] || legRMask[bi]) && skirtAlpha[bi] < 96) {
            legExposed[bi] = 1;
          }
        }
      }
    } else {
      for (let ly = legAnyMinY; ly <= legAnyMaxY; ly++) {
        const row = ly * bw;
        const gy = by0 + ly;
        const gyOk = gy >= 0 && gy < srcH;
        const sRowOff = gy * srcW;
        for (let lx = legAnyMinX; lx <= legAnyMaxX; lx++) {
          const bi = row + lx;
          if (!legLMask[bi] && !legRMask[bi]) continue;
          if (skirtAlpha[bi] < 96) {
            legExposed[bi] = 1;
            continue;
          }
          if (!gyOk) continue;
          const gx = bx0 + lx;
          if (gx < 0 || gx >= srcW) continue;
          const so = (sRowOff + gx) * 4;
          if (srcD[so + 3] < 180) continue;
          const o3 = bi * 3;
          const lr = legRGB[o3];
          const lg = legRGB[o3 + 1];
          const lb = legRGB[o3 + 2];
          const kr = skirtRGB[o3];
          const kg = skirtRGB[o3 + 1];
          const kb = skirtRGB[o3 + 2];
          const abDiff = (Math.abs(lr - kr) + Math.abs(lg - kg) + Math.abs(lb - kb)) / 3;
          if (abDiff >= 20) {
            const errL = (Math.abs(lr - srcD[so]) + Math.abs(lg - srcD[so + 1]) + Math.abs(lb - srcD[so + 2])) / 3;
            const errS = (Math.abs(kr - srcD[so]) + Math.abs(kg - srcD[so + 1]) + Math.abs(kb - srcD[so + 2])) / 3;
            if (errL + 10 < errS) legExposed[bi] = 1;
          }
        }
      }
    }
  }

  // 5. Extract per-column leg emergence curve `emergeY` along each leg
  const medianOf = (arr: number[]): number => {
    if (arr.length === 0) return -1;
    const s = [...arr].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  };

  interface LegHemCurve {
    x0: number;
    x1: number;
    hem: Float32Array; // local Y in [0..bh], -1 if unset
    outerAnchor: number;
    innerAnchor: number;
    height: number;
  }

  const extractLegCurve = (mask: Uint8Array, topY: number, botY: number, minX: number, maxX: number, side: 'l' | 'r'): LegHemCurve | null => {
    const legH = botY - topY + 1;
    if (legH < 24 || maxX < minX) return null;
    const minRun = Math.max(10, Math.min(24, Math.round(legH * 0.08)));
    const minExpInRun = Math.ceil(minRun * 0.8);
    const raw = new Float32Array(bw).fill(-1);
    const ysBuf = new Int32Array(legH);
    const expBuf = new Uint8Array(legH);
    const pref = new Int32Array(legH + 1);
    let validCols = 0;
    let x0 = bw;
    let x1 = -1;

    for (let lx = minX; lx <= maxX; lx++) {
      let n = 0;
      for (let ly = topY, bi = topY * bw + lx; ly <= botY; ly++, bi += bw) {
        if (!mask[bi]) continue;
        ysBuf[n] = ly;
        expBuf[n] = legExposed[bi];
        n++;
      }
      if (n < minRun) continue;
      // Ignore distal shoe/boot-only columns whose top leg pixel starts completely below the skirt
      if (ysBuf[0] > skirtLocalY1 + 8) continue;

      // Prefix sum of exposed leg pixels in this column
      pref[0] = 0;
      for (let i = 0; i < n; i++) pref[i + 1] = pref[i] + expBuf[i];
      const totalExp = pref[n];
      if (totalExp < minExpInRun) continue;

      for (let i = 0; i <= n - minRun; i++) {
        // Start strictly on an actually exposed leg pixel, and require the exposed run to be spatially contiguous
        // (never bridge across a vertical gap between an upper-hip cover pixel and a lower boot/shoe cuff).
        if (!expBuf[i]) continue;
        if (ysBuf[i + minRun - 1] - ysBuf[i] > minRun * 2) continue;
        const runExp = pref[i + minRun] - pref[i];
        if (runExp >= minExpInRun) {
          const remExp = totalExp - pref[i];
          const remLen = n - i;
          if (remExp / remLen >= 0.45) {
            raw[lx] = ysBuf[i];
            validCols++;
            if (lx < x0) x0 = lx;
            if (lx > x1) x1 = lx;
            break;
          }
        }
      }
    }
    if (validCols < 6 || x1 < x0) return null;

    const legW = x1 - x0 + 1;
    const medR = Math.max(2, Math.min(6, Math.round(legW * 0.04)));
    const smoothed = new Float32Array(bw).fill(-1);
    const win: number[] = [];
    for (let lx = x0; lx <= x1; lx++) {
      win.length = 0;
      for (let dx = -medR; dx <= medR; dx++) {
        const nx = lx + dx;
        if (nx >= x0 && nx <= x1 && raw[nx] >= 0) win.push(raw[nx]);
      }
      if (win.length > 0) smoothed[lx] = medianOf(win);
    }

    // Fill any tiny internal missing columns linearly
    let lastX = -1;
    for (let lx = x0; lx <= x1; lx++) {
      if (smoothed[lx] >= 0) {
        if (lastX >= 0 && lx > lastX + 1) {
          const yA = smoothed[lastX];
          const yB = smoothed[lx];
          for (let ix = lastX + 1; ix < lx; ix++) {
            const t = (ix - lastX) / (lx - lastX);
            smoothed[ix] = yA + (yB - yA) * t;
          }
        }
        lastX = lx;
      }
    }

    // Preserve genuine downward front lace scallops over each leg column without letting outlier specks spike hemY
    const hem = new Float32Array(smoothed);
    for (let lx = x0; lx <= x1; lx++) {
      if (raw[lx] >= 0 && smoothed[lx] >= 0 && raw[lx] > smoothed[lx]) {
        hem[lx] = Math.min(smoothed[lx] + 16, raw[lx]);
      }
    }

    const edgeSpan = Math.max(3, Math.round(legW * 0.15));
    const leftEdgeVals: number[] = [];
    const rightEdgeVals: number[] = [];
    for (let lx = x0; lx < Math.min(x1 + 1, x0 + edgeSpan); lx++) {
      if (smoothed[lx] >= 0) leftEdgeVals.push(smoothed[lx]);
    }
    for (let lx = Math.max(x0, x1 - edgeSpan + 1); lx <= x1; lx++) {
      if (smoothed[lx] >= 0) rightEdgeVals.push(smoothed[lx]);
    }
    const leftAnc = medianOf(leftEdgeVals);
    const rightAnc = medianOf(rightEdgeVals);
    return {
      height: legH,
      hem,
      innerAnchor: side === 'l' ? rightAnc : leftAnc,
      outerAnchor: side === 'l' ? leftAnc : rightAnc,
      x0,
      x1,
    };
  };

  const curveL = extractLegCurve(legLMask, legLTop, legLBot, legLMinX, legLMaxX, 'l');
  const curveR = extractLegCurve(legRMask, legRTop, legRBot, legRMinX, legRMaxX, 'r');
  if (!curveL && !curveR) {
    return { addedBackSkirt: false, parts: nextParts, touchedIds };
  }

  // 6. Construct continuous full-width front hem curve `hemY[0..bw-1]` (in local bbox Y)
  const hemY = new Float32Array(bw);
  if (curveL && curveR && curveL.x1 < curveR.x0) {
    for (let lx = 0; lx < curveL.x0; lx++) hemY[lx] = curveL.outerAnchor;
    for (let lx = curveL.x0; lx <= curveL.x1; lx++) hemY[lx] = curveL.hem[lx];
    const gap = Math.max(1, curveR.x0 - curveL.x1);
    for (let lx = curveL.x1 + 1; lx < curveR.x0; lx++) {
      const t = (lx - curveL.x1) / gap;
      hemY[lx] = curveL.innerAnchor + (curveR.innerAnchor - curveL.innerAnchor) * t;
    }
    for (let lx = curveR.x0; lx <= curveR.x1; lx++) hemY[lx] = curveR.hem[lx];
    for (let lx = curveR.x1 + 1; lx < bw; lx++) hemY[lx] = curveR.outerAnchor;
  } else if (curveL && curveR) {
    // Overlapping/crossed legs: take per-column max (conservative lower hem) where both exist
    const xMin = Math.min(curveL.x0, curveR.x0);
    const xMax = Math.max(curveL.x1, curveR.x1);
    const leftAnc = curveL.x0 <= curveR.x0 ? curveL.outerAnchor : curveR.outerAnchor;
    const rightAnc = curveR.x1 >= curveL.x1 ? curveR.outerAnchor : curveL.outerAnchor;
    for (let lx = 0; lx < xMin; lx++) hemY[lx] = leftAnc;
    for (let lx = xMin; lx <= xMax; lx++) {
      const a = lx >= curveL.x0 && lx <= curveL.x1 ? curveL.hem[lx] : -1;
      const b = lx >= curveR.x0 && lx <= curveR.x1 ? curveR.hem[lx] : -1;
      hemY[lx] = a >= 0 && b >= 0 ? Math.max(a, b) : a >= 0 ? a : b >= 0 ? b : (leftAnc + rightAnc) / 2;
    }
    for (let lx = xMax + 1; lx < bw; lx++) hemY[lx] = rightAnc;
  } else {
    const c = (curveL ?? curveR)!;
    const leftAnc = curveL ? c.outerAnchor : c.innerAnchor;
    const rightAnc = curveL ? c.innerAnchor : c.outerAnchor;
    for (let lx = 0; lx < c.x0; lx++) hemY[lx] = leftAnc;
    for (let lx = c.x0; lx <= c.x1; lx++) hemY[lx] = c.hem[lx];
    for (let lx = c.x1 + 1; lx < bw; lx++) hemY[lx] = rightAnc;
  }

  // 7. Also demote any generically-named `acc_soft_body_*` hanging almost entirely below `hemY` behind/between legs
  for (let i = 0; i < nextParts.length; i++) {
    const p = nextParts[i];
    if (!/^acc_soft_body_/i.test(p.id) || p.z <= minLegZ) continue;
    const ox = Math.round(p.x) - bx0;
    const oy = Math.round(p.y) - by0;
    const { width: aw, height: ah, data: ad } = p.image;
    let opaque = 0;
    let belowHem = 0;
    let onExpLeg = 0;
    for (let y = 0; y < ah; y++) {
      const ly = oy + y;
      const row = y * aw;
      for (let x = 0; x < aw; x++) {
        if (ad[(row + x) * 4 + 3] < 128) continue;
        opaque++;
        const lx = ox + x;
        const clampedX = Math.max(0, Math.min(bw - 1, lx));
        if (ly >= hemY[clampedX]) belowHem++;
        if (lx >= 0 && lx < bw && ly >= 0 && ly < bh && legExposed[ly * bw + lx]) onExpLeg++;
      }
    }
    if (opaque >= 120 && belowHem / opaque >= 0.85 && onExpLeg / opaque < 0.12) {
      ensureMutable();
      nextParts[i] = { ...p, z: backSkirtZ };
      if (!touchedIds.includes(p.id)) touchedIds.push(p.id);
    }
  }

  // 8. Measure genuine back-skirt evidence below `hemY` using per-row inter-leg bounds
  // (works even when hips or shoes touch/overlap horizontally on other rows!)
  const refLegH = Math.max(curveL?.height ?? 0, curveR?.height ?? 0);

  const dropHist = new Int32Array(bh + 1);
  const betweenHist = new Int32Array(bh + 1);
  let backPxTotal = 0;
  let backPxBetween = 0;
  let backPxOnExposedLeg = 0;

  for (let ly = 0; ly < bh; ly++) {
    const row = ly * bw;
    const rL = rowLMax[ly];
    const rR = rowRMin[ly];
    const hasRowGap = rL >= 0 && rR < bw && rL < rR;
    for (let lx = 0; lx < bw; lx++) {
      const bi = row + lx;
      if (skirtAlpha[bi] < 128) continue;
      const drop = Math.floor(ly - hemY[lx]);
      if (drop <= 0) continue;
      const dClamped = Math.min(bh, drop);
      backPxTotal++;
      dropHist[dClamped]++;
      if (legExposed[bi]) backPxOnExposedLeg++;
      if (hasRowGap && lx > rL && lx < rR) {
        backPxBetween++;
        betweenHist[dClamped]++;
      }
    }
  }

  const percentileFromHist = (hist: Int32Array, count: number, q: number): number => {
    if (count <= 0) return 0;
    const target = Math.max(1, Math.ceil(count * q));
    let acc = 0;
    for (let d = 0; d < hist.length; d++) {
      acc += hist[d];
      if (acc >= target) return d;
    }
    return hist.length - 1;
  };

  const p95Drop = percentileFromHist(dropHist, backPxTotal, 0.95);
  const p95Between = percentileFromHist(betweenHist, backPxBetween, 0.95);
  const minDrop = Math.max(18, Math.round(refLegH * 0.045));
  const hasGenuineBackSkirt =
    (p95Drop >= minDrop && backPxTotal >= Math.max(240, Math.round(totalSkirtPx * 0.008))) ||
    (p95Between >= 18 && backPxBetween >= 180) ||
    (p95Drop >= 14 && backPxOnExposedLeg >= 220);

  if (!hasGenuineBackSkirt) {
    return { addedBackSkirt: false, parts: nextParts, touchedIds };
  }

  // 9. Split front skirt vs `skirt_back` with zero-gap upward underlap behind front skirt
  const underlap = Math.max(16, Math.min(32, Math.round(refLegH * 0.04)));
  const feather = Math.max(3, Math.min(8, Math.round(refLegH * 0.01)));
  const backCanvas = createImage(bw, bh);
  const bd = backCanvas.data;
  const dropFrontIndices = new Set<number>();
  const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

  for (const sIdx of skirtIndices) {
    const sp = nextParts[sIdx];
    const ox = Math.round(sp.x) - bx0;
    const oy = Math.round(sp.y) - by0;
    const { width: sw, height: sh, data: sd } = sp.image;
    const frontImg = createImage(sw, sh);
    const fd = frontImg.data;
    let partTouched = false;

    for (let y = 0; y < sh; y++) {
      const ly = oy + y;
      const sRow = y * sw;
      const bRow = ly * bw;
      for (let x = 0; x < sw; x++) {
        const so = (sRow + x) * 4;
        const a = sd[so + 3];
        if (a === 0) continue;
        const lx = ox + x;
        const bi = bRow + lx;
        const dy = ly - hemY[lx];
        const onExp = legExposed[bi] === 1;

        const backW = dy >= 0 ? 1 : dy > -underlap ? clamp01((dy + underlap) / underlap) : 0;
        const frontW = onExp && dy >= 0 ? 0 : dy <= 0 ? 1 : dy < feather ? 1 - dy / feather : 0;

        if (frontW > 0.004) {
          fd[so] = sd[so];
          fd[so + 1] = sd[so + 1];
          fd[so + 2] = sd[so + 2];
          fd[so + 3] = Math.round(a * frontW);
        }
        if (frontW < 0.999) partTouched = true;

        if (backW > 0.004) {
          const sa = (a * backW) / 255;
          const bo = bi * 4;
          const da = bd[bo + 3] / 255;
          const outA = sa + da * (1 - sa);
          if (outA > 0) {
            bd[bo] = Math.round((sd[so] * sa + bd[bo] * da * (1 - sa)) / outA);
            bd[bo + 1] = Math.round((sd[so + 1] * sa + bd[bo + 1] * da * (1 - sa)) / outA);
            bd[bo + 2] = Math.round((sd[so + 2] * sa + bd[bo + 2] * da * (1 - sa)) / outA);
            bd[bo + 3] = Math.min(255, Math.round(outA * 255));
          }
        }
      }
    }

    if (partTouched) {
      ensureMutable();
      const trimmedFront = trimTransparent(frontImg);
      if (trimmedFront) {
        padAlphaEdges(trimmedFront.image, 4, 16);
        nextParts[sIdx] = {
          ...sp,
          image: trimmedFront.image,
          x: sp.x + trimmedFront.dx,
          y: sp.y + trimmedFront.dy,
        };
      } else {
        dropFrontIndices.add(sIdx);
      }
      if (!touchedIds.includes(sp.id)) touchedIds.push(sp.id);
    }
  }

  // 10. Horizontal behind-leg underlap bleed on `skirt_back` strictly 2px inset inside opaque legs
  // so lateral sway behind legs never tears a dark gap along the thigh edge while keeping rest pose 100% identical.
  const legSafeInterior = new Uint8Array(total);
  for (let ly = 1; ly < bh - 1; ly++) {
    const row = ly * bw;
    for (let lx = 2; lx < bw - 2; lx++) {
      const bi = row + lx;
      const inL =
        legLMask[bi] &&
        legLMask[bi - 2] &&
        legLMask[bi + 2] &&
        legLMask[bi - bw] &&
        legLMask[bi + bw];
      const inR =
        legRMask[bi] &&
        legRMask[bi - 2] &&
        legRMask[bi + 2] &&
        legRMask[bi - bw] &&
        legRMask[bi + bw];
      if (inL || inR) legSafeInterior[bi] = 1;
    }
  }

  const bleedPx = Math.max(12, Math.min(28, Math.round(refLegH * 0.04)));
  const bleedBuf = new Uint8ClampedArray(bd);
  for (let ly = 0; ly < bh; ly++) {
    const row = ly * bw;
    // Left-to-right bleed into leg interior
    let dist = bleedPx + 1;
    let sr = 0;
    let sg = 0;
    let sb = 0;
    for (let lx = 0; lx < bw; lx++) {
      const bi = row + lx;
      const bo = bi * 4;
      if (bd[bo + 3] >= 180 && ly >= hemY[lx] - 2) {
        dist = 0;
        sr = bd[bo];
        sg = bd[bo + 1];
        sb = bd[bo + 2];
      } else if (dist < bleedPx && legSafeInterior[bi] && ly >= hemY[lx] - 2) {
        dist++;
        const targetA = Math.round(255 * (1 - dist / (bleedPx + 2)));
        if (targetA > bleedBuf[bo + 3]) {
          bleedBuf[bo] = sr;
          bleedBuf[bo + 1] = sg;
          bleedBuf[bo + 2] = sb;
          bleedBuf[bo + 3] = targetA;
        }
      } else {
        dist = bleedPx + 1;
      }
    }
    // Right-to-left bleed into leg interior
    dist = bleedPx + 1;
    for (let lx = bw - 1; lx >= 0; lx--) {
      const bi = row + lx;
      const bo = bi * 4;
      if (bd[bo + 3] >= 180 && ly >= hemY[lx] - 2) {
        dist = 0;
        sr = bd[bo];
        sg = bd[bo + 1];
        sb = bd[bo + 2];
      } else if (dist < bleedPx && legSafeInterior[bi] && ly >= hemY[lx] - 2) {
        dist++;
        const targetA = Math.round(255 * (1 - dist / (bleedPx + 2)));
        if (targetA > bleedBuf[bo + 3]) {
          bleedBuf[bo] = sr;
          bleedBuf[bo + 1] = sg;
          bleedBuf[bo + 2] = sb;
          bleedBuf[bo + 3] = targetA;
        }
      } else {
        dist = bleedPx + 1;
      }
    }
  }
  bd.set(bleedBuf);

  const trimmedBack = trimTransparent(backCanvas);
  if (!trimmedBack) {
    return { addedBackSkirt: false, parts: nextParts, touchedIds };
  }
  padAlphaEdges(trimmedBack.image, 4, 16);

  if (dropFrontIndices.size > 0) {
    nextParts = nextParts.filter((_, idx) => !dropFrontIndices.has(idx));
  }
  const hasSkirtWaist = nextParts.some((p) => /^skirt_waist$/i.test(p.id));
  const backPart: Part = {
    group: 'body',
    head: false,
    id: 'skirt_back',
    image: trimmedBack.image,
    name: 'Back Skirt',
    nameZh: '后裙',
    ...(hasSkirtWaist ? { parentId: 'skirt_waist' } : {}),
    pivot: {
      x: Math.round((skirtX0 + skirtX1) / 2),
      y: Math.max(skirtY0, by0 + trimmedBack.dy),
    },
    x: bx0 + trimmedBack.dx,
    y: by0 + trimmedBack.dy,
    z: backSkirtZ,
  };
  ensureMutable();
  nextParts.push(backPart);
  touchedIds.push('skirt_back');

  return { addedBackSkirt: true, parts: nextParts, touchedIds };
}
