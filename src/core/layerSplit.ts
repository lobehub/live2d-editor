import { createImage } from './image.ts';
import { depthOf, isHeadPart } from './rig.ts';
import { padAlphaEdges } from './splitRefine.ts';
import type { Part, RawImage } from './types.ts';
import { trimTransparent } from './zip.ts';

export type LocalSplitMode = 'auto' | 'island' | 'color';

export interface PointSplitOptions {
  /** Explicit id for the extracted child layer (auto-generated when omitted). */
  childId?: string;
  /** Existing part ids in the model so the auto-generated child id never collides. */
  existingIds?: Iterable<string>;
  /** Fill enclosed interior holes inside the selected region (default true). */
  fillEnclosedHoles?: boolean;
  /** Softly extend surrounding parent pixels underneath the carved region so physics sway leaves no slit (default true). */
  fillParentHole?: boolean;
  /** Maximum inward fill radius in pixels when `fillParentHole` is enabled (default 10). */
  fillRadius?: number;
  /** `'auto'` selects a disconnected island if one exists, else grows an edge-aware color region (default `'auto'`). */
  mode?: LocalSplitMode;
  /** Perceptual color distance tolerance for color-region mode (default 38, range 6..120). */
  tolerance?: number;
}

export interface LineSplitOptions {
  /** Explicit id for the extracted child layer (auto-generated when omitted). */
  childId?: string;
  /** Existing part ids in the model so the auto-generated child id never collides. */
  existingIds?: Iterable<string>;
  /** Asymmetric zero-gap feather width across the cut line in pixels (default 10). */
  feather?: number;
}

export interface SplitPreviewMask {
  width: number;
  height: number;
  /** 0..255 child selection weight in part-local pixel coordinates. */
  mask: Uint8Array;
  selectedPixels: number;
  totalOpaquePixels: number;
  strategy: 'island' | 'color' | 'line';
}

export interface LocalSplitResult {
  parent: Part;
  child: Part;
  strategy: 'island' | 'color' | 'line';
  selectedPixels: number;
}

const OPAQUE_ALPHA = 24;
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const smoothstep = (t: number): number => {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
};

/** Generates a collision-free id for a layer split off from `baseId`. */
export function nextSplitPartId(baseId: string, existingIds?: Iterable<string>): string {
  const used = new Set<string>(existingIds ? [...existingIds] : []);
  used.add(baseId);
  const stem = baseId.replace(/_sub_\d+$/, '');
  for (let n = 1; n < 1000; n++) {
    const candidate = `${stem}_sub_${n}`;
    if (!used.has(candidate)) return candidate;
  }
  return `${stem}_sub_${Date.now().toString(36)}`;
}

/** Finds the closest opaque pixel within `maxRadius` of `(cx, cy)` in part-local coordinates. */
function findNearestOpaque(img: RawImage, cx: number, cy: number, maxRadius = 6): [number, number] | null {
  const { width: w, height: h, data } = img;
  const x0 = clamp(Math.round(cx), 0, w - 1);
  const y0 = clamp(Math.round(cy), 0, h - 1);
  if (data[(y0 * w + x0) * 4 + 3] >= OPAQUE_ALPHA) return [x0, y0];

  let bestX = -1;
  let bestY = -1;
  let bestD2 = Infinity;
  const r = Math.max(1, Math.round(maxRadius));
  for (let dy = -r; dy <= r; dy++) {
    const py = y0 + dy;
    if (py < 0 || py >= h) continue;
    for (let dx = -r; dx <= r; dx++) {
      const px = x0 + dx;
      if (px < 0 || px >= w) continue;
      const d2 = dx * dx + dy * dy;
      if (d2 >= bestD2) continue;
      if (data[(py * w + px) * 4 + 3] >= OPAQUE_ALPHA) {
        bestD2 = d2;
        bestX = px;
        bestY = py;
      }
    }
  }
  return bestX >= 0 ? [bestX, bestY] : null;
}

/** Weighted RGB perceptual distance (roughly scaled to 0..255). */
function colorDist(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): number {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt((2 * dr * dr + 4 * dg * dg + 3 * db * db) / 9);
}

/** 8-connected component BFS from seed `(sx, sy)` across opaque pixels. */
function floodConnectedIsland(img: RawImage, sx: number, sy: number): { mask: Uint8Array; count: number } {
  const { width: w, height: h, data } = img;
  const mask = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;
  const start = sy * w + sx;
  mask[start] = 255;
  queue[tail++] = start;
  let count = 1;

  while (head < tail) {
    const idx = queue[head++];
    const x = idx % w;
    const y = (idx - x) / w;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = y + dy;
      if (ny < 0 || ny >= h) continue;
      const row = ny * w;
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = x + dx;
        if (nx < 0 || nx >= w) continue;
        const nIdx = row + nx;
        if (mask[nIdx]) continue;
        if (data[nIdx * 4 + 3] < OPAQUE_ALPHA) continue;
        mask[nIdx] = 255;
        queue[tail++] = nIdx;
        count++;
      }
    }
  }
  return { mask, count };
}

/** Edge-aware color-guided region grow from `(sx, sy)` with local gradient barrier. */
function floodColorRegion(
  img: RawImage,
  sx: number,
  sy: number,
  tolerance: number,
  fillEnclosedHoles: boolean,
): { mask: Uint8Array; count: number } {
  const { width: w, height: h, data } = img;
  const tol = clamp(tolerance, 6, 120);
  const stepTol = Math.max(8, tol * 0.72);
  const edgeBarrier = Math.max(24, tol * 1.15);

  // Average seed color in a 3x3 opaque neighborhood so clicking a single halftone pixel is stable
  let sr = 0;
  let sg = 0;
  let sb = 0;
  let sc = 0;
  for (let dy = -1; dy <= 1; dy++) {
    const py = sy + dy;
    if (py < 0 || py >= h) continue;
    for (let dx = -1; dx <= 1; dx++) {
      const px = sx + dx;
      if (px < 0 || px >= w) continue;
      const o = (py * w + px) * 4;
      if (data[o + 3] < OPAQUE_ALPHA) continue;
      sr += data[o];
      sg += data[o + 1];
      sb += data[o + 2];
      sc++;
    }
  }
  if (sc > 0) {
    sr /= sc;
    sg /= sc;
    sb /= sc;
  }

  // Precompute luminance gradient magnitude to stop across crisp anime outlines
  const lum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    lum[i] = 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
  }

  const mask = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;
  const start = sy * w + sx;
  mask[start] = 255;
  queue[tail++] = start;
  let count = 1;

  const dirs = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ];

  while (head < tail) {
    const idx = queue[head++];
    const x = idx % w;
    const y = (idx - x) / w;
    const oCur = idx * 4;
    const cr = data[oCur];
    const cg = data[oCur + 1];
    const cb = data[oCur + 2];

    for (let d = 0; d < 4; d++) {
      const nx = x + dirs[d][0];
      const ny = y + dirs[d][1];
      if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
      const nIdx = ny * w + nx;
      if (mask[nIdx]) continue;
      const oNext = nIdx * 4;
      if (data[oNext + 3] < OPAQUE_ALPHA) continue;

      const nr = data[oNext];
      const ng = data[oNext + 1];
      const nb = data[oNext + 2];

      const dSeed = colorDist(nr, ng, nb, sr, sg, sb);
      if (dSeed > tol) continue;

      const dStep = colorDist(nr, ng, nb, cr, cg, cb);
      if (dStep > stepTol) continue;

      // Check local luminance gradient barrier across strong lineart
      const lx0 = nx > 0 ? lum[nIdx - 1] : lum[nIdx];
      const lx1 = nx + 1 < w ? lum[nIdx + 1] : lum[nIdx];
      const ly0 = ny > 0 ? lum[nIdx - w] : lum[nIdx];
      const ly1 = ny + 1 < h ? lum[nIdx + w] : lum[nIdx];
      const grad = Math.hypot(lx1 - lx0, ly1 - ly0) * 0.5;
      if (grad > edgeBarrier && dSeed > tol * 0.55) continue;

      mask[nIdx] = 255;
      queue[tail++] = nIdx;
      count++;
    }
  }

  // Close enclosed opaque holes (e.g. specular dots or highlights trapped inside an ornament)
  if (fillEnclosedHoles && count > 16) {
    const outside = new Uint8Array(w * h);
    let qh = 0;
    let qt = 0;
    const seedOutside = (i: number) => {
      if (mask[i] || outside[i]) return;
      outside[i] = 1;
      queue[qt++] = i;
    };
    for (let x = 0; x < w; x++) {
      seedOutside(x);
      seedOutside((h - 1) * w + x);
    }
    for (let y = 1; y < h - 1; y++) {
      seedOutside(y * w);
      seedOutside(y * w + (w - 1));
    }
    // Transparent pixels outside the artwork also count as outside seed so holes open to alpha don't fill
    for (let i = 0; i < w * h; i++) {
      if (!mask[i] && data[i * 4 + 3] < OPAQUE_ALPHA) seedOutside(i);
    }
    while (qh < qt) {
      const idx = queue[qh++];
      const x = idx % w;
      const y = (idx - x) / w;
      if (x > 0) seedOutside(idx - 1);
      if (x + 1 < w) seedOutside(idx + 1);
      if (y > 0) seedOutside(idx - w);
      if (y + 1 < h) seedOutside(idx + w);
    }
    for (let i = 0; i < w * h; i++) {
      if (!mask[i] && !outside[i] && data[i * 4 + 3] >= OPAQUE_ALPHA) {
        mask[i] = 255;
        count++;
      }
    }
  }

  return { mask, count };
}

/**
 * Lightly feathers only the internal boundary between selected (`mask=255`) and unselected opaque pixels
 * (outer silhouette bordering transparency stays crisp).
 */
function featherInternalMaskEdge(img: RawImage, binaryMask: Uint8Array): Uint8Array {
  const { width: w, height: h, data } = img;
  const out = new Uint8Array(binaryMask);
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      if (data[idx * 4 + 3] < OPAQUE_ALPHA) continue;
      const cur = binaryMask[idx];
      let touchesOtherOpaque = false;
      let sum = 0;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const nrow = (y + dy) * w;
        for (let dx = -1; dx <= 1; dx++) {
          const ni = nrow + x + dx;
          if (data[ni * 4 + 3] < OPAQUE_ALPHA) continue;
          if (binaryMask[ni] !== cur) touchesOtherOpaque = true;
          sum += binaryMask[ni];
          n++;
        }
      }
      if (touchesOtherOpaque && n > 0) {
        out[idx] = Math.round(sum / n);
      }
    }
  }
  return out;
}

/**
 * Computes a preview selection mask for clicking `(localX, localY)` on `part`.
 * Returns `null` when no valid split region is found (transparent click or degenerate 0%/100% selection).
 */
export function computePointSplitMask(
  part: Part,
  localX: number,
  localY: number,
  opts: PointSplitOptions = {},
): SplitPreviewMask | null {
  const { width: w, height: h, data } = part.image;
  if (w < 2 || h < 2) return null;

  let totalOpaque = 0;
  for (let i = 0; i < w * h; i++) {
    if (data[i * 4 + 3] >= OPAQUE_ALPHA) totalOpaque++;
  }
  if (totalOpaque < 8) return null;

  const seed = findNearestOpaque(part.image, localX, localY, 6);
  if (!seed) return null;
  const [sx, sy] = seed;

  const mode = opts.mode ?? 'auto';
  const tolerance = opts.tolerance ?? 38;
  const fillEnclosedHoles = opts.fillEnclosedHoles !== false;

  let strategy: 'island' | 'color' = 'color';
  let result: { mask: Uint8Array; count: number } | null = null;

  if (mode === 'island' || mode === 'auto') {
    const island = floodConnectedIsland(part.image, sx, sy);
    if (island.count >= 4 && island.count < totalOpaque * 0.96) {
      result = island;
      strategy = 'island';
    } else if (mode === 'island') {
      return null;
    }
  }

  if (!result) {
    const grown = floodColorRegion(part.image, sx, sy, tolerance, fillEnclosedHoles);
    if (grown.count < 4 || grown.count > totalOpaque * 0.97) return null;
    result = grown;
    strategy = 'color';
  }

  const mask = strategy === 'color' ? featherInternalMaskEdge(part.image, result.mask) : result.mask;
  return {
    height: h,
    mask,
    selectedPixels: result.count,
    strategy,
    totalOpaquePixels: totalOpaque,
    width: w,
  };
}

/**
 * Inward multi-ring isotropic fill into carved pixels of `parentImg` so moving the separated child layer
 * during Live2D physics sway reveals smooth backing color instead of a transparent crack.
 */
function fillCarvedParentSeam(parentImg: RawImage, childMask: Uint8Array, radius: number): void {
  const r = clamp(Math.round(radius), 0, 24);
  if (r <= 0) return;
  const { width: w, height: h, data } = parentImg;
  const n = w * h;
  const filled = new Uint8Array(n);
  const propA = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (childMask[i] === 0 && data[i * 4 + 3] >= OPAQUE_ALPHA) {
      filled[i] = 1;
      propA[i] = data[i * 4 + 3];
    }
  }

  const nextR = new Uint8Array(n);
  const nextG = new Uint8Array(n);
  const nextB = new Uint8Array(n);
  const nextBaseA = new Uint8Array(n);
  const nextA = new Uint8Array(n);
  const nextFlag = new Uint8Array(n);
  const taperStart = Math.max(1, r - 3);

  for (let step = 1; step <= r; step++) {
    const atten = step <= taperStart ? 1 : 1 - smoothstep((step - taperStart) / Math.max(1, r - taperStart + 1));
    if (atten <= 0.02) break;
    let changed = false;
    nextFlag.fill(0);

    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const idx = row + x;
        if (filled[idx] || childMask[idx] === 0) continue;

        let sr = 0;
        let sg = 0;
        let sb = 0;
        let sa = 0;
        let cnt = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          const nrow = ny * w;
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = x + dx;
            if (nx < 0 || nx >= w) continue;
            const ni = nrow + nx;
            if (!filled[ni]) continue;
            const o = ni * 4;
            const a = propA[ni];
            if (a < OPAQUE_ALPHA) continue;
            sr += data[o];
            sg += data[o + 1];
            sb += data[o + 2];
            sa += a;
            cnt++;
          }
        }
        if (cnt === 0) continue;
        const meanA = Math.round(sa / cnt);
        nextR[idx] = Math.round(sr / cnt);
        nextG[idx] = Math.round(sg / cnt);
        nextB[idx] = Math.round(sb / cnt);
        nextBaseA[idx] = meanA;
        nextA[idx] = Math.round(meanA * atten);
        nextFlag[idx] = 1;
        changed = true;
      }
    }
    if (!changed) break;
    for (let i = 0; i < n; i++) {
      if (!nextFlag[i]) continue;
      const o = i * 4;
      const curA = data[o + 3];
      if (nextA[i] > curA) {
        data[o] = nextR[i];
        data[o + 1] = nextG[i];
        data[o + 2] = nextB[i];
        data[o + 3] = nextA[i];
      }
      propA[i] = nextBaseA[i];
      filled[i] = 1;
    }
  }
}

function buildSplitParts(
  part: Part,
  parentImg: RawImage,
  childImg: RawImage,
  childId: string,
  childPivot?: { x: number; y: number },
): { parent: Part; child: Part } | null {
  const trimmedParent = trimTransparent(parentImg);
  const trimmedChild = trimTransparent(childImg);
  if (!trimmedParent || !trimmedChild) return null;

  padAlphaEdges(trimmedParent.image);
  padAlphaEdges(trimmedChild.image);

  const head = part.head ?? isHeadPart(part.id);
  const depth = part.depth ?? depthOf(part.id);
  const baseName = part.name || part.id;
  const baseNameZh = part.nameZh || part.name || part.id;
  const suffixNum = /_sub_(\d+)$/.exec(childId)?.[1];
  const labelSuffix = suffixNum ? ` ${suffixNum}` : ' (2)';

  const parent: Part = {
    ...part,
    image: trimmedParent.image,
    x: part.x + trimmedParent.dx,
    y: part.y + trimmedParent.dy,
  };

  const child: Part = {
    ...(part.blendMode ? { blendMode: part.blendMode } : {}),
    ...(part.clippingId ? { clippingId: part.clippingId } : {}),
    depth,
    ...(part.group ? { group: part.group } : {}),
    head,
    id: childId,
    image: trimmedChild.image,
    name: `${baseName}${labelSuffix}`,
    nameZh: `${baseNameZh}${labelSuffix}`,
    parentId: part.parentId ?? part.id,
    ...(childPivot ? { pivot: childPivot } : part.pivot ? { pivot: { ...part.pivot } } : {}),
    x: part.x + trimmedChild.dx,
    y: part.y + trimmedChild.dy,
    z: Number((part.z + 0.05).toFixed(3)),
  };

  return { child, parent };
}

/**
 * Splits a layer into `{ parent, child }` by clicking a point `(localX, localY)` in part-local coordinates.
 * Automatically picks a disconnected island when available, or performs edge-aware color-guided region growing.
 * Optionally extends parent pixels underneath the carved seam so physics motion never exposes a transparent slit.
 */
export function splitPartAtPoint(
  part: Part,
  localX: number,
  localY: number,
  opts: PointSplitOptions = {},
): LocalSplitResult | null {
  const preview = computePointSplitMask(part, localX, localY, opts);
  if (!preview) return null;

  const { width: w, height: h, data } = part.image;
  const parentImg = createImage(w, h);
  const childImg = createImage(w, h);
  const pd = parentImg.data;
  const cd = childImg.data;
  const mask = preview.mask;
  const fillHole = opts.fillParentHole !== false;

  // Track child centroid / top attachment to give detached strands a sensible default pivot
  let sumX = 0;
  let minY = h;
  let cCnt = 0;

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      const o = i * 4;
      const a = data[o + 3];
      if (a === 0) continue;
      const m = mask[i];
      if (m > 0) {
        cd[o] = data[o];
        cd[o + 1] = data[o + 1];
        cd[o + 2] = data[o + 2];
        cd[o + 3] = Math.round((a * m) / 255);
        if (m >= 128 && a >= OPAQUE_ALPHA) {
          sumX += x;
          if (y < minY) minY = y;
          cCnt++;
        }
      }
      if (m < 255) {
        pd[o] = data[o];
        pd[o + 1] = data[o + 1];
        pd[o + 2] = data[o + 2];
        // Keep full backing under feathered boundary when hole-fill is enabled so static rest pose has 0 seam crack
        pd[o + 3] = fillHole ? a : Math.round((a * (255 - m)) / 255);
      }
    }
  }

  if (fillHole && preview.strategy === 'color') {
    fillCarvedParentSeam(parentImg, mask, opts.fillRadius ?? 14);
  }

  const childId = opts.childId ?? nextSplitPartId(part.id, opts.existingIds);
  const childPivot = cCnt > 0 ? { x: part.x + sumX / cCnt, y: part.y + minY } : undefined;
  const built = buildSplitParts(part, parentImg, childImg, childId, childPivot);
  if (!built) return null;

  return {
    child: built.child,
    parent: built.parent,
    selectedPixels: preview.selectedPixels,
    strategy: preview.strategy,
  };
}

/**
 * Computes a preview mask for bisecting `part` along the straight line from `p0` to `p1` (in part-local coordinates).
 * Always assigns the smaller opaque half to `child` so the main body keeps the original part id.
 */
export function computeLineSplitMask(
  part: Part,
  p0: { x: number; y: number },
  p1: { x: number; y: number },
  opts: LineSplitOptions = {},
): SplitPreviewMask | null {
  const { width: w, height: h, data } = part.image;
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const len = Math.hypot(dx, dy);
  if (len < 2 || w < 2 || h < 2) return null;

  let nx = -dy / len;
  let ny = dx / len;
  const feather = clamp(opts.feather ?? 10, 0, 48);
  const halfF = feather * 0.5;

  let posCount = 0;
  let negCount = 0;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      if (data[(row + x) * 4 + 3] < OPAQUE_ALPHA) continue;
      const d = (x - p0.x) * nx + (y - p0.y) * ny;
      if (d >= 0) posCount++;
      else negCount++;
    }
  }
  const totalOpaque = posCount + negCount;
  if (posCount < 4 || negCount < 4) return null;

  // Flip normal so the smaller piece becomes the extracted child and the larger piece remains parent
  if (posCount > negCount) {
    nx = -nx;
    ny = -ny;
    const tmp = posCount;
    posCount = negCount;
    negCount = tmp;
  }

  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const idx = row + x;
      if (data[idx * 4 + 3] === 0) continue;
      const d = (x - p0.x) * nx + (y - p0.y) * ny;
      const weight = feather <= 0.5 ? (d >= 0 ? 1 : 0) : smoothstep((d + halfF) / feather);
      mask[idx] = Math.round(weight * 255);
    }
  }

  return {
    height: h,
    mask,
    selectedPixels: posCount,
    strategy: 'line',
    totalOpaquePixels: totalOpaque,
    width: w,
  };
}

/**
 * Bisects `part` along a straight cut line `p0 -> p1` (in part-local coordinates) using asymmetric zero-gap
 * crossfade feathering so the static rest-pose composite remains 100% opaque across the seam.
 */
export function splitPartByLine(
  part: Part,
  p0: { x: number; y: number },
  p1: { x: number; y: number },
  opts: LineSplitOptions = {},
): LocalSplitResult | null {
  const { width: w, height: h, data } = part.image;
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const len = Math.hypot(dx, dy);
  if (len < 2 || w < 2 || h < 2) return null;

  let nx = -dy / len;
  let ny = dx / len;
  const feather = clamp(opts.feather ?? 10, 0, 48);
  const halfF = feather * 0.5;

  let posCount = 0;
  let negCount = 0;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      if (data[(row + x) * 4 + 3] < OPAQUE_ALPHA) continue;
      const d = (x - p0.x) * nx + (y - p0.y) * ny;
      if (d >= 0) posCount++;
      else negCount++;
    }
  }
  if (posCount < 4 || negCount < 4) return null;
  if (posCount > negCount) {
    nx = -nx;
    ny = -ny;
    posCount = negCount;
  }

  const parentImg = createImage(w, h);
  const childImg = createImage(w, h);
  const pd = parentImg.data;
  const cd = childImg.data;

  // Track opaque pixels lying on the cut line to anchor the child's swing pivot accurately on the seam
  let seamX = 0;
  let seamY = 0;
  let seamN = 0;

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const idx = row + x;
      const o = idx * 4;
      const a = data[o + 3];
      if (a === 0) continue;
      const d = (x - p0.x) * nx + (y - p0.y) * ny;

      if (a >= OPAQUE_ALPHA && Math.abs(d) <= 1.5) {
        seamX += x;
        seamY += y;
        seamN++;
      }

      const wChild = feather <= 0.5 ? (d >= 0 ? 1 : 0) : smoothstep((d + halfF) / feather);
      // Parent stays 100% solid behind the child's entire feathered skirt (d <= +halfF), then fades out
      const wParent =
        feather <= 0.5
          ? d < 0
            ? 1
            : 0
          : d <= halfF
            ? 1
            : 1 - smoothstep((d - halfF) / feather);

      if (wChild > 0.002) {
        cd[o] = data[o];
        cd[o + 1] = data[o + 1];
        cd[o + 2] = data[o + 2];
        cd[o + 3] = Math.round(a * wChild);
      }
      if (wParent > 0.002) {
        pd[o] = data[o];
        pd[o + 1] = data[o + 1];
        pd[o + 2] = data[o + 2];
        pd[o + 3] = Math.round(a * wParent);
      }
    }
  }

  const childId = opts.childId ?? nextSplitPartId(part.id, opts.existingIds);
  const childPivot =
    seamN > 0
      ? { x: part.x + seamX / seamN, y: part.y + seamY / seamN }
      : { x: part.x + (p0.x + p1.x) / 2, y: part.y + (p0.y + p1.y) / 2 };
  const built = buildSplitParts(part, parentImg, childImg, childId, childPivot);
  if (!built) return null;

  return {
    child: built.child,
    parent: built.parent,
    selectedPixels: posCount,
    strategy: 'line',
  };
}
