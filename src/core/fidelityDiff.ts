import { createImage } from './image.ts';
import { isDynamicVariantId, type CompositeQAReport } from './splitRefine.ts';
import type { BlendMode, Box, Part, RawImage } from './types.ts';

export interface DiffHotspot {
  box: Box;
  peakDelta: number;
  meanDelta: number;
  affectedPixels: number;
  partIds: string[];
}

export interface FidelityDiffOptions {
  /** Maximum side for the generated visual heatmap & composite preview (default 512; 0 = full resolution). */
  previewMaxSide?: number;
  /** Per-channel mean RGB/alpha delta threshold counted as a noticeable mismatch (default 14). */
  diffThreshold?: number;
  /** Foreground alpha threshold (default 24). */
  fgAlphaThreshold?: number;
  /** Maximum number of hotspot regions to return (default 6). */
  maxHotspots?: number;
}

export interface FidelityDiffReport {
  /** Peak Signal-to-Noise Ratio (dB) over foreground union (99 when bit-exact). */
  psnr: number;
  /** Foreground silhouette Intersection-over-Union [0..1]. */
  fgIoU: number;
  /** Fraction of source foreground pixels that are transparent/missing in composite [0..1]. */
  holeRatio: number;
  /** Fraction of foreground pixels exceeding `diffThreshold` [0..1]. */
  changedPixelRatio: number;
  /** Mean per-channel RGB delta across foreground union [0..255]. */
  meanDelta: number;
  /** Peak per-channel RGB/alpha delta observed [0..255]. */
  maxDelta: number;
  /** True when reconstruction meets commercial standards (PSNR >= 34dB, IoU >= 0.96, holeRatio <= 0.015). */
  passed: boolean;
  /** True when `source` and `composite` are virtually identical (e.g. rest-pose sample without separate source). */
  identical: boolean;
  /** Top spatial mismatch regions mapped back to overlapping layer IDs. */
  hotspots: DiffHotspot[];
  /** Downsampled (or full-res) clean rest-pose composite preview image. */
  composite: RawImage;
  /** Downsampled (or full-res) source preview image matching `composite` dimensions. */
  sourcePreview: RawImage;
  /** Visual RGBA diff heatmap highlighting exact matches (dimmed), color drift (amber/red), and holes (cyan). */
  heatmap: RawImage;
}

function blendCh(src: number, dst: number, mode: BlendMode): number {
  if (mode === 'multiply') return (src * dst) / 255;
  if (mode === 'add') return Math.min(255, src + dst);
  return src;
}

/**
 * Pure software RGBA compositor for rest-pose Live2D parts (skips hidden dynamic expression variants,
 * honors Z-order, `clippingId` masks, and `normal` / `multiply` / `add` blend modes).
 * Runs identically in browser and Node with zero DOM/Canvas dependency.
 */
export function compositeRestPartsRaw(
  parts: readonly Part[],
  canvas: { width: number; height: number },
): RawImage {
  const cw = Math.max(1, Math.round(canvas.width));
  const ch = Math.max(1, Math.round(canvas.height));
  const out = createImage(cw, ch);
  const od = out.data;

  const sorted = [...parts]
    .filter((p) => !isDynamicVariantId(p.id))
    .sort((a, b) => a.z - b.z);
  const byId = new Map<string, Part>(sorted.map((p) => [p.id, p]));

  for (const p of sorted) {
    const pw = p.image.width;
    const ph = p.image.height;
    const pd = p.image.data;
    const ox = Math.round(p.x);
    const oy = Math.round(p.y);
    const mode: BlendMode = p.blendMode ?? 'normal';
    const clip = p.clippingId ? byId.get(p.clippingId) : undefined;
    const clipOx = clip ? Math.round(clip.x) : 0;
    const clipOy = clip ? Math.round(clip.y) : 0;
    const clipW = clip ? clip.image.width : 0;
    const clipH = clip ? clip.image.height : 0;
    const clipD = clip ? clip.image.data : null;

    const y0 = Math.max(0, -oy);
    const y1 = Math.min(ph, ch - oy);
    const x0 = Math.max(0, -ox);
    const x1 = Math.min(pw, cw - ox);
    if (x1 <= x0 || y1 <= y0) continue;

    for (let ly = y0; ly < y1; ly++) {
      const gy = oy + ly;
      const srcRow = ly * pw;
      const dstRow = gy * cw;
      for (let lx = x0; lx < x1; lx++) {
        const so = (srcRow + lx) * 4;
        let sa = pd[so + 3] / 255;
        if (sa <= 0) continue;

        const gx = ox + lx;
        if (clipD) {
          const cx = gx - clipOx;
          const cy = gy - clipOy;
          if (cx < 0 || cx >= clipW || cy < 0 || cy >= clipH) continue;
          const ca = clipD[(cy * clipW + cx) * 4 + 3] / 255;
          if (ca <= 0) continue;
          sa *= ca;
        }

        const doff = (dstRow + gx) * 4;
        const da = od[doff + 3] / 255;
        const sr = pd[so];
        const sg = pd[so + 1];
        const sb = pd[so + 2];

        if (mode === 'add') {
          const oa = Math.min(1, sa + da * (1 - sa));
          if (oa <= 0) continue;
          od[doff] = Math.min(255, Math.round((od[doff] * da + sr * sa) / oa));
          od[doff + 1] = Math.min(255, Math.round((od[doff + 1] * da + sg * sa) / oa));
          od[doff + 2] = Math.min(255, Math.round((od[doff + 2] * da + sb * sa) / oa));
          od[doff + 3] = Math.round(oa * 255);
        } else {
          const br = da > 0 ? blendCh(sr, od[doff], mode) : sr;
          const bg = da > 0 ? blendCh(sg, od[doff + 1], mode) : sg;
          const bb = da > 0 ? blendCh(sb, od[doff + 2], mode) : sb;
          const oa = sa + da * (1 - sa);
          if (oa <= 0) continue;
          const inv = 1 / oa;
          od[doff] = Math.round((br * sa + od[doff] * da * (1 - sa)) * inv);
          od[doff + 1] = Math.round((bg * sa + od[doff + 1] * da * (1 - sa)) * inv);
          od[doff + 2] = Math.round((bb * sa + od[doff + 2] * da * (1 - sa)) * inv);
          od[doff + 3] = Math.round(oa * 255);
        }
      }
    }
  }

  return out;
}

function downsampleNearest(img: RawImage, dstW: number, dstH: number): RawImage {
  if (img.width === dstW && img.height === dstH) {
    return { data: new Uint8ClampedArray(img.data), height: img.height, width: img.width };
  }
  const out = createImage(dstW, dstH);
  const sx = img.width / dstW;
  const sy = img.height / dstH;
  for (let y = 0; y < dstH; y++) {
    const syIdx = Math.min(img.height - 1, Math.floor((y + 0.5) * sy));
    const sRow = syIdx * img.width;
    const dRow = y * dstW;
    for (let x = 0; x < dstW; x++) {
      const sxIdx = Math.min(img.width - 1, Math.floor((x + 0.5) * sx));
      const so = (sRow + sxIdx) * 4;
      const doff = (dRow + x) * 4;
      out.data[doff] = img.data[so];
      out.data[doff + 1] = img.data[so + 1];
      out.data[doff + 2] = img.data[so + 2];
      out.data[doff + 3] = img.data[so + 3];
    }
  }
  return out;
}

function partsCoveringBox(parts: readonly Part[], box: Box): string[] {
  const hits: { id: string; area: number }[] = [];
  for (const p of parts) {
    if (isDynamicVariantId(p.id)) continue;
    const ix0 = Math.max(box.x, p.x);
    const iy0 = Math.max(box.y, p.y);
    const ix1 = Math.min(box.x + box.w, p.x + p.image.width);
    const iy1 = Math.min(box.y + box.h, p.y + p.image.height);
    if (ix1 > ix0 && iy1 > iy0) {
      hits.push({ area: (ix1 - ix0) * (iy1 - iy0), id: p.id });
    }
  }
  hits.sort((a, b) => b.area - a.area);
  return hits.slice(0, 4).map((h) => h.id);
}

/**
 * Composites rest-pose Live2D parts on a sampled `(pw, ph)` grid where every pixel `(px, py)`
 * evaluates all layers at the EXACT same full-resolution canvas coordinate `(gx, gy)` used by
 * `downsampleNearest(source, pw, ph)`. This eliminates sub-pixel phase shift on thin anime lineart.
 */
function compositeRestPartsSampled(
  parts: readonly Part[],
  canvas: { width: number; height: number },
  pw: number,
  ph: number,
): RawImage {
  const cw = Math.max(1, Math.round(canvas.width));
  const ch = Math.max(1, Math.round(canvas.height));
  if (pw === cw && ph === ch) return compositeRestPartsRaw(parts, { height: ch, width: cw });

  const out = createImage(pw, ph);
  const od = out.data;

  // Precompute exact full-res canvas coordinate for every preview column and row (matches downsampleNearest)
  const mapX = new Int32Array(pw);
  const mapY = new Int32Array(ph);
  const sx = cw / pw;
  const sy = ch / ph;
  for (let x = 0; x < pw; x++) mapX[x] = Math.min(cw - 1, Math.floor((x + 0.5) * sx));
  for (let y = 0; y < ph; y++) mapY[y] = Math.min(ch - 1, Math.floor((y + 0.5) * sy));

  const sorted = [...parts]
    .filter((p) => !isDynamicVariantId(p.id))
    .sort((a, b) => a.z - b.z);
  const byId = new Map<string, Part>(sorted.map((p) => [p.id, p]));

  for (const p of sorted) {
    const pwSrc = p.image.width;
    const phSrc = p.image.height;
    const pd = p.image.data;
    const ox = Math.round(p.x);
    const oy = Math.round(p.y);
    const mode: BlendMode = p.blendMode ?? 'normal';
    const clip = p.clippingId ? byId.get(p.clippingId) : undefined;
    const clipOx = clip ? Math.round(clip.x) : 0;
    const clipOy = clip ? Math.round(clip.y) : 0;
    const clipW = clip ? clip.image.width : 0;
    const clipH = clip ? clip.image.height : 0;
    const clipD = clip ? clip.image.data : null;

    const py0 = Math.max(0, Math.floor((oy / sy) - 1));
    const py1 = Math.min(ph, Math.ceil(((oy + phSrc) / sy) + 1));
    const px0 = Math.max(0, Math.floor((ox / sx) - 1));
    const px1 = Math.min(pw, Math.ceil(((ox + pwSrc) / sx) + 1));
    if (px1 <= px0 || py1 <= py0) continue;

    for (let py = py0; py < py1; py++) {
      const gy = mapY[py];
      const ly = gy - oy;
      if (ly < 0 || ly >= phSrc) continue;
      const srcRow = ly * pwSrc;
      const dstRow = py * pw;
      for (let px = px0; px < px1; px++) {
        const gx = mapX[px];
        const lx = gx - ox;
        if (lx < 0 || lx >= pwSrc) continue;
        const so = (srcRow + lx) * 4;
        let sa = pd[so + 3] / 255;
        if (sa <= 0) continue;

        if (clipD) {
          const cx = gx - clipOx;
          const cy = gy - clipOy;
          if (cx < 0 || cx >= clipW || cy < 0 || cy >= clipH) continue;
          const ca = clipD[(cy * clipW + cx) * 4 + 3] / 255;
          if (ca <= 0) continue;
          sa *= ca;
        }

        const doff = (dstRow + px) * 4;
        const da = od[doff + 3] / 255;
        const sr = pd[so];
        const sg = pd[so + 1];
        const sb = pd[so + 2];

        if (mode === 'add') {
          const oa = Math.min(1, sa + da * (1 - sa));
          if (oa <= 0) continue;
          od[doff] = Math.min(255, Math.round((od[doff] * da + sr * sa) / oa));
          od[doff + 1] = Math.min(255, Math.round((od[doff + 1] * da + sg * sa) / oa));
          od[doff + 2] = Math.min(255, Math.round((od[doff + 2] * da + sb * sa) / oa));
          od[doff + 3] = Math.round(oa * 255);
        } else {
          const br = da > 0 ? blendCh(sr, od[doff], mode) : sr;
          const bg = da > 0 ? blendCh(sg, od[doff + 1], mode) : sg;
          const bb = da > 0 ? blendCh(sb, od[doff + 2], mode) : sb;
          const oa = sa + da * (1 - sa);
          if (oa <= 0) continue;
          const inv = 1 / oa;
          od[doff] = Math.round((br * sa + od[doff] * da * (1 - sa)) * inv);
          od[doff + 1] = Math.round((bg * sa + od[doff + 1] * da * (1 - sa)) * inv);
          od[doff + 2] = Math.round((bb * sa + od[doff + 2] * da * (1 - sa)) * inv);
          od[doff + 3] = Math.round(oa * 255);
        }
      }
    }
  }

  return out;
}

/**
 * Computes pixel-level reconstruction fidelity between the original reference artwork (`source`)
 * and the live rest-pose layer composite, returning PSNR, foreground IoU, hole ratio, spatial error
 * hotspots mapped to owning layers, and a visual RGBA diff heatmap for side-by-side / onion-skin QC.
 */
export function computeFidelityDiff(
  source: RawImage,
  parts: readonly Part[],
  canvas: { width: number; height: number },
  opts: FidelityDiffOptions = {},
): FidelityDiffReport {
  const diffThreshold = opts.diffThreshold ?? 14;
  const fgAlpha = opts.fgAlphaThreshold ?? 24;
  const maxHotspots = opts.maxHotspots ?? 6;
  const previewMaxSide = opts.previewMaxSide ?? 512;

  const cw = Math.max(1, Math.round(canvas.width));
  const ch = Math.max(1, Math.round(canvas.height));
  const scale = previewMaxSide > 0 ? Math.min(1, previewMaxSide / Math.max(cw, ch)) : 1;
  const pw = Math.max(16, Math.round(cw * scale));
  const ph = Math.max(16, Math.round(ch * scale));

  // Sample every layer at the exact same full-res canvas coordinate as `sourcePreview` to guarantee zero phase shift
  const composite = compositeRestPartsSampled(parts, { height: ch, width: cw }, pw, ph);
  const sourcePreview = downsampleNearest(source, pw, ph);
  const heatmap = createImage(pw, ph);

  const sd = sourcePreview.data;
  const cd = composite.data;
  const hd = heatmap.data;
  const total = pw * ph;

  // Spatial hotspot accumulation grid (16x16 tiles)
  const gridCols = 16;
  const gridRows = 16;
  const tileCount = gridCols * gridRows;
  const tileErrSum = new Float64Array(tileCount);
  const tileErrPx = new Uint32Array(tileCount);
  const tilePeak = new Float32Array(tileCount);

  let fgUnion = 0;
  let fgInter = 0;
  let srcFg = 0;
  let holePx = 0;
  let changedPx = 0;
  let sqErrSum = 0;
  let deltaSum = 0;
  let maxDelta = 0;

  for (let y = 0; y < ph; y++) {
    const ty = Math.min(gridRows - 1, Math.floor((y * gridRows) / ph));
    const row = y * pw;
    for (let x = 0; x < pw; x++) {
      const idx = row + x;
      const o = idx * 4;
      const sa = sd[o + 3];
      const ca = cd[o + 3];
      const inSrc = sa >= fgAlpha;
      const inComp = ca >= fgAlpha;

      if (inSrc) srcFg++;
      if (inSrc && inComp) fgInter++;
      if (inSrc || inComp) fgUnion++;

      if (!inSrc && !inComp) continue;

      const isHole = inSrc && !inComp;
      if (isHole) holePx++;

      const da = Math.abs(sa - ca);
      const dr = Math.abs(sd[o] - cd[o]);
      const dg = Math.abs(sd[o + 1] - cd[o + 1]);
      const db = Math.abs(sd[o + 2] - cd[o + 2]);
      const rgbDelta = (dr + dg + db) / 3;
      const combined = isHole || !inSrc ? Math.max(rgbDelta, da) : Math.max(rgbDelta, da * 0.75);

      sqErrSum += (dr * dr + dg * dg + db * db) / 3;
      deltaSum += combined;
      if (combined > maxDelta) maxDelta = combined;

      // Render visual heatmap pixel
      const baseLuma = Math.round((0.299 * sd[o] + 0.587 * sd[o + 1] + 0.114 * sd[o + 2]) * 0.32);
      if (isHole) {
        // Missing foreground hole -> vivid cyan
        hd[o] = 32;
        hd[o + 1] = 225;
        hd[o + 2] = 255;
        hd[o + 3] = 235;
      } else if (!inSrc && inComp) {
        // Spill outside original silhouette -> violet/magenta
        hd[o] = 220;
        hd[o + 1] = 70;
        hd[o + 2] = 255;
        hd[o + 3] = 225;
      } else if (combined >= diffThreshold) {
        // Color/edge mismatch -> amber to crimson heat ramp
        const t = Math.min(1, (combined - diffThreshold) / 70);
        hd[o] = 255;
        hd[o + 1] = Math.round(200 * (1 - t));
        hd[o + 2] = Math.round(40 * (1 - t));
        hd[o + 3] = Math.round(180 + 70 * t);
      } else {
        // Clean match -> dimmed monochrome guide so artist keeps spatial context
        hd[o] = baseLuma;
        hd[o + 1] = baseLuma;
        hd[o + 2] = baseLuma;
        hd[o + 3] = 170;
      }

      if (combined >= diffThreshold || isHole || (!inSrc && inComp)) {
        changedPx++;
        const tx = Math.min(gridCols - 1, Math.floor((x * gridCols) / pw));
        const ti = ty * gridCols + tx;
        tileErrSum[ti] += combined;
        tileErrPx[ti]++;
        if (combined > tilePeak[ti]) tilePeak[ti] = combined;
      }
    }
  }

  const denom = Math.max(1, fgUnion);
  const mse = sqErrSum / denom;
  const psnr = mse <= 1e-4 ? 99 : Math.min(99, Math.round(10 * Math.log10((255 * 255) / mse) * 10) / 10);
  const fgIoU = fgUnion > 0 ? Math.round((fgInter / fgUnion) * 10000) / 10000 : 1;
  const holeRatio = srcFg > 0 ? Math.round((holePx / srcFg) * 10000) / 10000 : 0;
  const changedPixelRatio = Math.round((changedPx / denom) * 10000) / 10000;
  const meanDelta = Math.round((deltaSum / denom) * 10) / 10;
  const roundedMaxDelta = Math.round(maxDelta);
  const identical = changedPx === 0 && maxDelta < 2;
  const passed = psnr >= 34 && fgIoU >= 0.96 && holeRatio <= 0.015;

  // Convert highest-error tiles back to canvas-space hotspot boxes mapped to owning layers
  const tileCandidates: { idx: number; score: number }[] = [];
  const minTilePx = Math.max(4, Math.round((total / tileCount) * 0.015));
  for (let i = 0; i < tileCount; i++) {
    if (tileErrPx[i] < minTilePx) continue;
    tileCandidates.push({ idx: i, score: tileErrSum[i] });
  }
  tileCandidates.sort((a, b) => b.score - a.score);

  const hotspots: DiffHotspot[] = tileCandidates.slice(0, maxHotspots).map(({ idx }) => {
    const ty = Math.floor(idx / gridCols);
    const tx = idx % gridCols;
    const x = Math.round((tx / gridCols) * cw);
    const y = Math.round((ty / gridRows) * ch);
    const x2 = Math.round(((tx + 1) / gridCols) * cw);
    const y2 = Math.round(((ty + 1) / gridRows) * ch);
    const box: Box = { h: Math.max(1, y2 - y), w: Math.max(1, x2 - x), x, y };
    return {
      affectedPixels: tileErrPx[idx],
      box,
      meanDelta: Math.round((tileErrSum[idx] / Math.max(1, tileErrPx[idx])) * 10) / 10,
      partIds: partsCoveringBox(parts, box),
      peakDelta: Math.round(tilePeak[idx]),
    };
  });

  return {
    changedPixelRatio,
    composite,
    fgIoU,
    heatmap,
    holeRatio,
    hotspots,
    identical,
    maxDelta: roundedMaxDelta,
    meanDelta,
    passed,
    psnr,
    sourcePreview,
  };
}

/** Converts a `FidelityDiffReport` into a `CompositeQAReport` consumable by `evaluateProductionQA`. */
export function fidelityDiffToCompositeQA(diff: FidelityDiffReport): CompositeQAReport {
  const flagged = new Set<string>();
  for (const h of diff.hotspots) {
    for (const id of h.partIds) flagged.add(id);
  }
  return {
    fgIoU: diff.fgIoU,
    flaggedLayers: [...flagged],
    holeRatio: diff.holeRatio,
    meanL1: diff.meanDelta,
    overflowRatio: Math.max(0, Math.round((1 - diff.fgIoU - diff.holeRatio) * 10000) / 10000),
    passed: diff.passed,
    perLayer: {},
    psnr: diff.psnr,
  };
}
