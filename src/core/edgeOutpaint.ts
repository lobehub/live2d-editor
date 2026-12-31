import { nearestRatio, RATIOS, type ArtworkSuitability, type CloseupGeom, type Ratio, type Rect } from '../lib/splitPlan.ts';
import { createImage } from './image.ts';
import { cleanReferenceBackground, extractForeground } from './segmentation.ts';
import { applyLightingDelta, buildHarmonicDeltaField, isDynamicVariantId } from './splitRefine.ts';
import type { Layout, Part, RawImage } from './types.ts';

/** Frame edges supported for pre-split outpainting (`left`/`right`/`top` auto-detected; `bottom` opt-in for legs/shoes). */
export type CroppedEdge = 'left' | 'right' | 'top' | 'bottom';

export const CROPPED_EDGES: readonly CroppedEdge[] = ['left', 'right', 'top', 'bottom'] as const;
/** Edges eligible for automatic pixel-border clipping detection (bottom stays opt-in to respect half-body framing). */
export const AUTO_CROPPED_EDGES: readonly CroppedEdge[] = ['left', 'right', 'top'] as const;

export interface EdgeContactSpan {
  /** Total share (0..1) of the edge length touched by foreground pixels. */
  contactRatio: number;
  /** End position (0..1) along the edge of the foreground contact span. */
  end: number;
  /** Longest contiguous run (0..1, allowing tiny <= 1.5% gaps) along the edge. */
  longestRunRatio: number;
  /** Start position (0..1) along the edge of the foreground contact span. */
  start: number;
}

export interface CroppedEdgeBox {
  /** Normalised [0..1000] highlight rectangle along the clipped frame edge. */
  box: Rect;
  edge: CroppedEdge;
}

export interface EdgeCropReport {
  /** True when the character foreground touches the bottom frame edge (e.g. half-body / 3/4-body crop). */
  bottomTouched: boolean;
  /** Highlight strips (0..1000 coords) for each detected clipped edge. */
  boxes: CroppedEdgeBox[];
  /** True when at least one of `left`, `right`, or `top` has a clipped character edge. */
  clipped: boolean;
  /** Clipped edges in canonical order (`left`, `right`, `top`). */
  edges: CroppedEdge[];
  /** True when scenic/full-bleed pixels fill nearly every border, disabling pure pixel edge inference. */
  fullBleed: boolean;
  /** Measured contact span per clipped edge. */
  spans: Partial<Record<CroppedEdge, EdgeContactSpan>>;
}

export interface OutpaintLayout {
  /** True when bottom crop is flush with the canvas bottom so vertical ratio padding goes strictly above the head. */
  bottomFlush: boolean;
  canvasH: number;
  canvasW: number;
  edges: CroppedEdge[];
  /** Placement of the cleaned original artwork inside `(canvasW, canvasH)`. */
  origRect: { h: number; w: number; x: number; y: number };
  ratio: Ratio;
}

export interface OutpaintCompositeResult {
  /** Number of non-white foreground pixels newly generated in the clipped outpaint margin(s). */
  addedForegroundPixels: number;
  /** Mean absolute RGB error per channel on the safe interior after alignment (lower = tighter lock). */
  alignedMae: number;
  /** Detected translation offset applied to align generated output to the original artwork. */
  offset: { dx: number; dy: number };
  /** Final completed, neatly trimmed white-background image ready for Live2D splitting. */
  image: RawImage;
  /** True when interior pixels were locked directly to the original artwork with feathered seam blending. */
  usedPixelLock: boolean;
}

const MIN_CONTIGUOUS_EDGE_RATIO = 0.045;
const MIN_TOTAL_EDGE_RATIO = 0.06;
const FULL_BLEED_BORDER_RATIO = 0.92;
const PIXEL_LOCK_MAE_LIMIT = 34;

function measureLineContact(touched: Uint8Array): EdgeContactSpan {
  const len = touched.length;
  if (len === 0) return { contactRatio: 0, end: 0, longestRunRatio: 0, start: 0 };
  const maxGap = Math.max(1, Math.round(len * 0.015));

  let total = 0;
  let first = -1;
  let last = -1;
  for (let i = 0; i < len; i++) {
    if (touched[i]) {
      total++;
      if (first < 0) first = i;
      last = i;
    }
  }
  if (total === 0) return { contactRatio: 0, end: 0, longestRunRatio: 0, start: 0 };

  let bestLen = 0;
  let bestStart = first;
  let bestEnd = last;
  let i = first;
  while (i <= last) {
    if (!touched[i]) {
      i++;
      continue;
    }
    const runStart = i;
    let runEnd = i;
    let gap = 0;
    let j = i + 1;
    while (j <= last) {
      if (touched[j]) {
        runEnd = j;
        gap = 0;
      } else {
        gap++;
        if (gap > maxGap) break;
      }
      j++;
    }
    const spanLen = runEnd - runStart + 1;
    if (spanLen > bestLen) {
      bestLen = spanLen;
      bestStart = runStart;
      bestEnd = runEnd;
    }
    i = j;
  }

  return {
    contactRatio: total / len,
    end: (bestEnd + 1) / len,
    longestRunRatio: bestLen / len,
    start: bestStart / len,
  };
}

function makeEdgeBox(edge: CroppedEdge, span: EdgeContactSpan): CroppedEdgeBox {
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  const thickness = 84;
  if (edge === 'left' || edge === 'right') {
    const y0 = clamp(Math.round(span.start * 1000) - 18, 0, 920);
    const y1 = clamp(Math.round(span.end * 1000) + 18, Math.min(1000, y0 + 80), 1000);
    return {
      box: {
        h: Math.max(40, y1 - y0),
        w: thickness,
        x: edge === 'left' ? 0 : 1000 - thickness,
        y: y0,
      },
      edge,
    };
  }
  const x0 = clamp(Math.round(span.start * 1000) - 18, 0, 920);
  const x1 = clamp(Math.round(span.end * 1000) + 18, Math.min(1000, x0 + 80), 1000);
  return {
    box: {
      h: thickness,
      w: Math.max(40, x1 - x0),
      x: x0,
      y: edge === 'bottom' ? 1000 - thickness : 0,
    },
    edge,
  };
}

/**
 * Extracts a single-backdrop foreground mask tailored for edge-crop detection:
 * - Transparent PNGs use alpha directly (`alpha > 24`).
 * - Opaque illustrations with a clear dominant studio backdrop (>= 42% of border pixels across >= 2 edges)
 *   flood-fill ONLY that primary backdrop color so large cut-off sleeves, dresses, or hair masses touching
 *   12%–40% of one edge are never misclassified as a second background cluster.
 * - Falls back to `extractForeground` for complex/bimodal inputs.
 */
function extractEdgeForeground(img: RawImage): Uint8Array {
  const { width: w, height: h, data } = img;
  let transparent = 0;
  for (let i = 0; i < w * h; i++) if (data[i * 4 + 3] < 250) transparent++;
  if (transparent > w * h * 0.02) {
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) mask[i] = data[i * 4 + 3] > 24 ? 1 : 0;
    return mask;
  }

  // Cluster border colors across top, left, right, and outer 15% of bottom
  const bins = new Map<string, { edges: number; n: number; sb: number; sg: number; sr: number }>();
  let total = 0;
  const sample = (x: number, y: number, edgeBit: number) => {
    const o = (y * w + x) * 4;
    const r = data[o];
    const g = data[o + 1];
    const b = data[o + 2];
    const k = `${r >> 4},${g >> 4},${b >> 4}`;
    let c = bins.get(k);
    if (!c) {
      c = { edges: 0, n: 0, sb: 0, sg: 0, sr: 0 };
      bins.set(k, c);
    }
    c.n++;
    c.sr += r;
    c.sg += g;
    c.sb += b;
    c.edges |= edgeBit;
    total++;
  };
  for (let x = 0; x < w; x++) sample(x, 0, 1);
  for (let y = 1; y < h - 1; y++) {
    sample(0, y, 2);
    sample(w - 1, y, 4);
  }
  const bMargin = Math.max(1, Math.round(w * 0.15));
  for (let x = 0; x < bMargin; x++) sample(x, h - 1, 8);
  for (let x = w - bMargin; x < w; x++) sample(x, h - 1, 8);

  const merged: { b: number; edges: number; g: number; n: number; r: number }[] = [];
  for (const bin of [...bins.values()]
    .map((c) => ({ b: c.sb / c.n, edges: c.edges, g: c.sg / c.n, n: c.n, r: c.sr / c.n }))
    .sort((a, b) => b.n - a.n)) {
    const hit = merged.find((m) => Math.hypot(bin.r - m.r, bin.g - m.g, bin.b - m.b) < 34);
    if (hit) {
      const tot = hit.n + bin.n;
      hit.r = (hit.r * hit.n + bin.r * bin.n) / tot;
      hit.g = (hit.g * hit.n + bin.g * bin.n) / tot;
      hit.b = (hit.b * hit.n + bin.b * bin.n) / tot;
      hit.n = tot;
      hit.edges |= bin.edges;
    } else {
      merged.push({ ...bin });
    }
  }
  merged.sort((a, b) => b.n - a.n);

  const primary = merged[0];
  const bitCount = primary
    ? ((primary.edges & 1) ? 1 : 0) + ((primary.edges & 2) ? 1 : 0) + ((primary.edges & 4) ? 1 : 0) + ((primary.edges & 8) ? 1 : 0)
    : 0;
  if (!primary || primary.n / Math.max(1, total) < 0.42 || bitCount < 2) {
    return extractForeground(img);
  }

  const tol = 36;
  const bg = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  let sp = 0;
  const seed = (x: number, y: number) => {
    const i = y * w + x;
    if (bg[i]) return;
    const o = i * 4;
    if (Math.hypot(data[o] - primary.r, data[o + 1] - primary.g, data[o + 2] - primary.b) < tol) {
      bg[i] = 1;
      stack[sp++] = i;
    }
  };
  for (let x = 0; x < w; x++) {
    seed(x, 0);
    seed(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    seed(0, y);
    seed(w - 1, y);
  }
  while (sp > 0) {
    const i = stack[--sp];
    const x = i % w;
    const y = (i / w) | 0;
    if (x > 0) seed(x - 1, y);
    if (x < w - 1) seed(x + 1, y);
    if (y > 0) seed(x, y - 1);
    if (y < h - 1) seed(x, y + 1);
  }

  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) mask[i] = bg[i] ? 0 : 1;
  return mask;
}

/**
 * Deterministically inspects the unpadded source illustration's `left`, `right`, and `top` frame borders
 * to detect parts of the character (arms, sleeves, hair locks, hat crowns) sliced cleanly by the canvas edge.
 * Guards against full-bleed scenic backgrounds so only genuine foreground silhouette cuts trigger outpainting.
 */
export function detectCroppedEdges(img: RawImage): EdgeCropReport {
  const { width: w, height: h } = img;
  if (w < 16 || h < 16) {
    return { bottomTouched: false, boxes: [], clipped: false, edges: [], fullBleed: false, spans: {} };
  }

  const fg = extractEdgeForeground(img);
  let fgCount = 0;
  for (let i = 0; i < fg.length; i++) if (fg[i]) fgCount++;
  const fgRatio = fgCount / Math.max(1, w * h);
  if (fgRatio < 0.01) {
    return { bottomTouched: false, boxes: [], clipped: false, edges: [], fullBleed: false, spans: {} };
  }
  if (fgRatio > 0.96) {
    return { bottomTouched: true, boxes: [], clipped: false, edges: [], fullBleed: true, spans: {} };
  }

  const bandPx = Math.max(2, Math.min(8, Math.round(Math.min(w, h) * 0.005)));
  const leftTouched = new Uint8Array(h);
  const rightTouched = new Uint8Array(h);
  const topTouched = new Uint8Array(w);
  const bottomTouchedArr = new Uint8Array(w);

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let dx = 0; dx < bandPx; dx++) {
      if (fg[row + dx]) {
        leftTouched[y] = 1;
        break;
      }
    }
    for (let dx = 0; dx < bandPx; dx++) {
      if (fg[row + (w - 1 - dx)]) {
        rightTouched[y] = 1;
        break;
      }
    }
  }
  for (let x = 0; x < w; x++) {
    for (let dy = 0; dy < bandPx; dy++) {
      if (fg[dy * w + x]) {
        topTouched[x] = 1;
        break;
      }
    }
    for (let dy = 0; dy < bandPx; dy++) {
      if (fg[(h - 1 - dy) * w + x]) {
        bottomTouchedArr[x] = 1;
        break;
      }
    }
  }

  const leftSpan = measureLineContact(leftTouched);
  const rightSpan = measureLineContact(rightTouched);
  const topSpan = measureLineContact(topTouched);
  const bottomSpan = measureLineContact(bottomTouchedArr);

  const bottomTouched = bottomSpan.longestRunRatio >= 0.08 || bottomSpan.contactRatio >= 0.12;
  const fullBleed =
    leftSpan.contactRatio > FULL_BLEED_BORDER_RATIO &&
    rightSpan.contactRatio > FULL_BLEED_BORDER_RATIO &&
    topSpan.contactRatio > FULL_BLEED_BORDER_RATIO;
  if (fullBleed) {
    return { bottomTouched: true, boxes: [], clipped: false, edges: [], fullBleed: true, spans: {} };
  }

  const isClipped = (s: EdgeContactSpan) =>
    s.longestRunRatio >= MIN_CONTIGUOUS_EDGE_RATIO || s.contactRatio >= MIN_TOTAL_EDGE_RATIO;

  const edges: CroppedEdge[] = [];
  const spans: Partial<Record<CroppedEdge, EdgeContactSpan>> = {};
  const boxes: CroppedEdgeBox[] = [];

  if (isClipped(leftSpan)) {
    edges.push('left');
    spans.left = leftSpan;
    boxes.push(makeEdgeBox('left', leftSpan));
  }
  if (isClipped(rightSpan)) {
    edges.push('right');
    spans.right = rightSpan;
    boxes.push(makeEdgeBox('right', rightSpan));
  }
  if (isClipped(topSpan)) {
    edges.push('top');
    spans.top = topSpan;
    boxes.push(makeEdgeBox('top', topSpan));
  }

  return {
    bottomTouched,
    boxes,
    clipped: edges.length > 0,
    edges,
    fullBleed: false,
    spans,
  };
}

/**
 * Combines deterministic pixel border detection with VLM suitability `framing_crop` diagnosis.
 * Pixel detection is authoritative for clean/transparent-background art; when a scenic full-bleed
 * background prevents pixel border separation, a high-severity VLM `framing_crop` box touching
 * left/right/top still enables targeted edge outpainting.
 */
export function mergeEdgeCropWithSuitability(
  pixelReport: EdgeCropReport | null | undefined,
  suitability: ArtworkSuitability | null | undefined,
): EdgeCropReport {
  const base: EdgeCropReport = pixelReport
    ? {
        bottomTouched: pixelReport.bottomTouched,
        boxes: pixelReport.boxes.map((b) => ({ box: { ...b.box }, edge: b.edge })),
        clipped: pixelReport.clipped,
        edges: [...pixelReport.edges],
        fullBleed: pixelReport.fullBleed,
        spans: { ...pixelReport.spans },
      }
    : { bottomTouched: false, boxes: [], clipped: false, edges: [], fullBleed: false, spans: {} };

  if (!suitability) return base;
  if (suitability.framing !== 'full_body' && !base.bottomTouched) {
    base.bottomTouched = true;
  }

  if (base.clipped || (!base.fullBleed && pixelReport)) return base;

  const cropIssue = suitability.issues.find(
    (i) => i.code === 'framing_crop' && (i.severity === 'high' || (base.fullBleed && i.severity === 'medium')) && i.box,
  );
  if (!cropIssue?.box) return base;

  const b = cropIssue.box;
  const inferred: CroppedEdge[] = [];
  if (b.x <= 45) inferred.push('left');
  if (b.x + b.w >= 955) inferred.push('right');
  if (b.y <= 45) inferred.push('top');
  if (inferred.length === 0) return base;

  for (const edge of inferred) {
    if (base.edges.includes(edge)) continue;
    base.edges.push(edge);
    const span: EdgeContactSpan =
      edge === 'top'
        ? { contactRatio: b.w / 1000, end: Math.min(1, (b.x + b.w) / 1000), longestRunRatio: b.w / 1000, start: Math.max(0, b.x / 1000) }
        : { contactRatio: b.h / 1000, end: Math.min(1, (b.y + b.h) / 1000), longestRunRatio: b.h / 1000, start: Math.max(0, b.y / 1000) };
    base.spans[edge] = span;
    base.boxes.push(makeEdgeBox(edge, span));
  }
  base.edges.sort((a, bEdge) => CROPPED_EDGES.indexOf(a) - CROPPED_EDGES.indexOf(bEdge));
  base.clipped = base.edges.length > 0;
  return base;
}

/**
 * Computes an expanded, exact-aspect-ratio canvas layout that adds generous pure-white outpaint margins
 * on every requested side (`left`, `right`, `top`, `bottom`). When `bottom` is NOT requested and
 * `bottomTouched` is true (half-body / 3/4-body crop), vertical ratio-snapping margin goes strictly above
 * the head so the bottom crop stays grounded flush. When `bottom` IS requested, a generous 44% lower margin
 * is allocated so cut-off legs, stockings, lower skirt, and shoes complete naturally in full proportion.
 */
export function computeOutpaintLayout(
  origW: number,
  origH: number,
  edges: readonly CroppedEdge[],
  opts: { bottomTouched?: boolean; maxSide?: number } = {},
): OutpaintLayout {
  const uniqueEdges = CROPPED_EDGES.filter((e) => edges.includes(e));
  const hasL = uniqueEdges.includes('left');
  const hasR = uniqueEdges.includes('right');
  const hasT = uniqueEdges.includes('top');
  const hasB = uniqueEdges.includes('bottom');
  const bottomFlush = hasB ? false : (opts.bottomTouched ?? false);
  const maxSide = opts.maxSide ?? 2048;

  const wantL = hasL ? Math.max(24, Math.round(origW * 0.26)) : 0;
  const wantR = hasR ? Math.max(24, Math.round(origW * 0.26)) : 0;
  const wantT = hasT ? Math.max(24, Math.round(origH * (hasB ? 0.14 : 0.18))) : 0;
  const wantB = hasB ? Math.max(64, Math.round(origH * 0.62)) : 0;

  const expW = origW + wantL + wantR;
  const expH = origH + wantT + wantB;

  const ratio = nearestRatio(expW, expH);
  const target = RATIOS[ratio];
  const rawW = Math.max(expW, Math.round(expH * target));
  const rawH = Math.max(expH, Math.round(expW / target));
  const extraW = Math.max(0, rawW - expW);
  const extraH = Math.max(0, rawH - expH);

  let padL = wantL;
  let padR = wantR;
  if (extraW > 0) {
    if (hasR && !hasL) {
      const rAdd = Math.round(extraW * 0.72);
      padR += rAdd;
      padL += extraW - rAdd;
    } else if (hasL && !hasR) {
      const lAdd = Math.round(extraW * 0.72);
      padL += lAdd;
      padR += extraW - lAdd;
    } else {
      const half = Math.floor(extraW / 2);
      padL += half;
      padR += extraW - half;
    }
  }

  let padT = wantT;
  if (extraH > 0) {
    if (bottomFlush) {
      padT += extraH;
    } else if (hasB && !hasT) {
      padT += Math.round(extraH * 0.2);
    } else if (hasB && hasT) {
      padT += Math.round(extraH * 0.35);
    } else {
      padT += Math.round(extraH * (hasT ? 0.75 : 0.55));
    }
  }

  const totalW = origW + padL + padR;
  const totalH = rawH;
  const scale = Math.min(1, maxSide / Math.max(1, totalW, totalH));
  const canvasW = Math.max(16, Math.round(totalW * scale));
  const canvasH = Math.max(16, Math.round(totalH * scale));
  const scaledW = Math.max(1, Math.min(canvasW, Math.round(origW * scale)));
  const scaledH = Math.max(1, Math.min(canvasH, Math.round(origH * scale)));
  const scaledX = Math.max(0, Math.min(canvasW - scaledW, Math.round(padL * scale)));
  const scaledY = bottomFlush
    ? Math.max(0, canvasH - scaledH)
    : Math.max(0, Math.min(canvasH - scaledH, Math.round(padT * scale)));

  return {
    bottomFlush,
    canvasH,
    canvasW,
    edges: uniqueEdges,
    origRect: { h: scaledH, w: scaledW, x: scaledX, y: scaledY },
    ratio,
  };
}

/**
 * Builds a surgical outpainting prompt for Nano Banana 3 that locks every existing pixel of the
 * character in place and only completes the cut-off silhouette(s) into the newly added white margin(s).
 */
export function buildEdgeOutpaintPrompt(
  edges: readonly CroppedEdge[],
  opts: { bottomFlush?: boolean } = {},
): string {
  const uniqueEdges = CROPPED_EDGES.filter((e) => edges.includes(e));
  const edgeNames = uniqueEdges.map((e) =>
    e === 'left' ? 'LEFT' : e === 'right' ? 'RIGHT' : e === 'top' ? 'TOP' : 'BOTTOM',
  );
  const edgeList =
    edgeNames.length === 1
      ? `the ${edgeNames[0]} edge`
      : edgeNames.length === 2
        ? `the ${edgeNames[0]} and ${edgeNames[1]} edges`
        : `the ${edgeNames.slice(0, -1).join(', ')}, and ${edgeNames[edgeNames.length - 1]} edges`;

  const hasTop = uniqueEdges.includes('top');
  const hasBottom = uniqueEdges.includes('bottom');
  const hasSide = uniqueEdges.includes('left') || uniqueEdges.includes('right');

  const partSegments: string[] = [];
  if (hasSide) partSegments.push('cut-off arms, elbows, sleeves, hands, side hair locks, ribbons, or skirt edges');
  if (hasTop) partSegments.push('cut-off hat/headwear crown, lace trim, or top hair');
  if (hasBottom) {
    partSegments.push(
      'cut-off lower skirt/dress hem, complete legs, knees, stockings/socks, and matching shoes standing naturally in balanced anatomical proportions and matching perspective',
    );
  }
  const partsHint =
    partSegments.length > 0
      ? partSegments.join('; ')
      : 'cut-off arms, sleeves, hands, hair locks, or outfit edges';

  const bottomRule = hasBottom
    ? ' Extend the lower body naturally downward into the bottom white margin so both legs and shoes finish completely inside the canvas with a clean white margin below the feet.'
    : opts.bottomFlush
      ? ' Keep the bottom edge crop exactly where it ends at the bottom of the frame — do NOT invent lower body or legs.'
      : '';

  return [
    `Outpaint ONLY the cropped character silhouette along ${edgeList} of this anime illustration into the empty pure white (#FFFFFF) margin beside it, AND completely remove all original background behind and around the character.`,
    'LOCK every existing part of the character — exact pixel position, scale, pose, face, eyes, expression, hair, outfit, colours, lighting, brushwork, and line weight — 100% UNCHANGED and unmoved. Do NOT re-center, zoom, shrink, crop, or shift the character.',
    `Seamlessly extend and naturally complete ONLY the ${partsHint} that were sliced straight off at ${edgeList}, matching the exact lineart thickness, shading, highlights, fabric folds, and colour palette so there is zero visible cut line or seam.`,
    `ERASE 100% of the original background everywhere behind, between, and around the character — remove ALL scenic backgrounds, textured/patterned poster rectangles, grey paper blocks, frames, borders, gradients, cast shadows, typography, letters, text, logos, and corner artist signatures/watermarks — leaving ONLY the isolated character on a completely clean, uniform pure flat solid white (#FFFFFF) background.${bottomRule}`,
  ].join(' ');
}

function resizePremul(img: RawImage, dstW: number, dstH: number): RawImage {
  const sw = img.width;
  const sh = img.height;
  const tw = Math.max(1, Math.round(dstW));
  const th = Math.max(1, Math.round(dstH));
  if (tw === sw && th === sh) {
    return { data: new Uint8ClampedArray(img.data), height: sh, width: sw };
  }
  const sd = img.data;
  const out = createImage(tw, th);
  const od = out.data;
  const sxScale = sw / tw;
  const syScale = sh / th;

  for (let y = 0; y < th; y++) {
    const sy = (y + 0.5) * syScale - 0.5;
    const y0 = Math.max(0, Math.min(sh - 1, Math.floor(sy)));
    const y1 = Math.max(0, Math.min(sh - 1, y0 + 1));
    const fy = Math.max(0, Math.min(1, sy - y0));
    const rowOut = y * tw;
    for (let x = 0; x < tw; x++) {
      const sx = (x + 0.5) * sxScale - 0.5;
      const x0 = Math.max(0, Math.min(sw - 1, Math.floor(sx)));
      const x1 = Math.max(0, Math.min(sw - 1, x0 + 1));
      const fx = Math.max(0, Math.min(1, sx - x0));

      let pr = 0;
      let pg = 0;
      let pb = 0;
      let pa = 0;
      const add = (ix: number, iy: number, weight: number) => {
        const o = (iy * sw + ix) * 4;
        const a = sd[o + 3] / 255;
        if (a <= 0) return;
        pr += sd[o] * a * weight;
        pg += sd[o + 1] * a * weight;
        pb += sd[o + 2] * a * weight;
        pa += a * weight;
      };
      add(x0, y0, (1 - fx) * (1 - fy));
      add(x1, y0, fx * (1 - fy));
      add(x0, y1, (1 - fx) * fy);
      add(x1, y1, fx * fy);

      if (pa > 1e-4) {
        const doff = (rowOut + x) * 4;
        const inv = 1 / pa;
        od[doff] = Math.max(0, Math.min(255, Math.round(pr * inv)));
        od[doff + 1] = Math.max(0, Math.min(255, Math.round(pg * inv)));
        od[doff + 2] = Math.max(0, Math.min(255, Math.round(pb * inv)));
        od[doff + 3] = Math.max(0, Math.min(255, Math.round(pa * 255)));
      }
    }
  }
  return out;
}

/** Flattens transparent pixels or strips solid dark/colored backdrops onto pure `#FFFFFF` so outpaint margins have zero artificial border. */
function normalizeToWhite(img: RawImage): RawImage {
  const { width: w, height: h, data } = img;
  let hasAlpha = false;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 250) {
      hasAlpha = true;
      break;
    }
  }

  if (hasAlpha) {
    const out = createImage(w, h);
    const od = out.data;
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3] / 255;
      const inv = 1 - a;
      od[i] = Math.round(data[i] * a + 255 * inv);
      od[i + 1] = Math.round(data[i + 1] * a + 255 * inv);
      od[i + 2] = Math.round(data[i + 2] * a + 255 * inv);
      od[i + 3] = 255;
    }
    return out;
  }

  // If the artwork already sits on a clean white studio backdrop across >= 2 borders, keep it intact so
  // large cut-off sleeves/hair touching one border are never misclassified as a second background cluster.
  let whiteBorder = 0;
  let totalBorder = 0;
  let whiteEdges = 0;
  const checkBorder = (x: number, y: number, bit: number) => {
    totalBorder++;
    const o = (y * w + x) * 4;
    if (data[o] >= 242 && data[o + 1] >= 242 && data[o + 2] >= 242) {
      whiteBorder++;
      whiteEdges |= bit;
    }
  };
  for (let x = 0; x < w; x++) checkBorder(x, 0, 1);
  for (let y = 1; y < h - 1; y++) {
    checkBorder(0, y, 2);
    checkBorder(w - 1, y, 4);
  }
  const bMargin = Math.max(1, Math.round(w * 0.15));
  for (let x = 0; x < bMargin; x++) checkBorder(x, h - 1, 8);
  for (let x = w - bMargin; x < w; x++) checkBorder(x, h - 1, 8);
  const edgeBits =
    ((whiteEdges & 1) ? 1 : 0) +
    ((whiteEdges & 2) ? 1 : 0) +
    ((whiteEdges & 4) ? 1 : 0) +
    ((whiteEdges & 8) ? 1 : 0);
  if (totalBorder > 0 && whiteBorder / totalBorder >= 0.42 && edgeBits >= 2) {
    return { data: new Uint8ClampedArray(data), height: h, width: w };
  }

  const cleaned = cleanReferenceBackground(img);
  if (cleaned.changed) return cleaned.image;
  return { data: new Uint8ClampedArray(data), height: h, width: w };
}

/**
 * Prepares the padded white reference canvas to send to the outpainting model, along with the
 * exact-size cleaned original artwork used later for lossless pixel-locked compositing.
 */
export function prepareOutpaintCanvas(
  source: RawImage,
  layout: OutpaintLayout,
): { canvas: RawImage; cleanedOriginal: RawImage } {
  const resized = resizePremul(source, layout.origRect.w, layout.origRect.h);
  const cleanedOriginal = normalizeToWhite(resized);
  const canvas = createImage(layout.canvasW, layout.canvasH);
  canvas.data.fill(255);

  const { x: ox, y: oy, w: ow, h: oh } = layout.origRect;
  const cd = canvas.data;
  const od = cleanedOriginal.data;
  for (let y = 0; y < oh; y++) {
    const dstOff = ((oy + y) * layout.canvasW + ox) * 4;
    const srcOff = y * ow * 4;
    cd.set(od.subarray(srcOff, srcOff + ow * 4), dstOff);
  }

  return { canvas, cleanedOriginal };
}

function sampleRgbBilinear(img: RawImage, fx: number, fy: number): [number, number, number] {
  const { width: w, height: h, data } = img;
  const cx = Math.max(0, Math.min(w - 1, fx));
  const cy = Math.max(0, Math.min(h - 1, fy));
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const tx = cx - x0;
  const ty = cy - y0;

  const w00 = (1 - tx) * (1 - ty);
  const w10 = tx * (1 - ty);
  const w01 = (1 - tx) * ty;
  const w11 = tx * ty;

  const o00 = (y0 * w + x0) * 4;
  const o10 = (y0 * w + x1) * 4;
  const o01 = (y1 * w + x0) * 4;
  const o11 = (y1 * w + x1) * 4;

  return [
    data[o00] * w00 + data[o10] * w10 + data[o01] * w01 + data[o11] * w11,
    data[o00 + 1] * w00 + data[o10 + 1] * w10 + data[o01 + 1] * w01 + data[o11 + 1] * w11,
    data[o00 + 2] * w00 + data[o10 + 2] * w10 + data[o01 + 2] * w01 + data[o11 + 2] * w11,
  ];
}

function isNonWhite(r: number, g: number, b: number): boolean {
  return r < 242 || g < 242 || b < 242;
}

function findBestAlignment(
  orig: RawImage,
  gen: RawImage,
  layout: OutpaintLayout,
  featherPx: number,
): { dx: number; dy: number; mae: number } {
  const { x: ox, y: oy, w: ow, h: oh } = layout.origRect;
  const hasL = layout.edges.includes('left');
  const hasR = layout.edges.includes('right');
  const hasT = layout.edges.includes('top');
  const hasB = layout.edges.includes('bottom');

  const safeX0 = hasL ? Math.min(ow - 1, featherPx + 4) : 0;
  const safeX1 = hasR ? Math.max(safeX0 + 1, ow - featherPx - 4) : ow;
  const safeY0 = hasT ? Math.min(oh - 1, featherPx + 4) : 0;
  const safeY1 = hasB ? Math.max(safeY0 + 1, oh - featherPx - 4) : oh;

  // Sample a deterministic grid across the safe interior (including silhouette edges against white, which anchor alignment)
  const stride = Math.max(1, Math.floor(Math.sqrt(((safeX1 - safeX0) * (safeY1 - safeY0)) / 1400)));
  const samples: number[] = [];
  const od = orig.data;
  for (let y = safeY0; y < safeY1; y += stride) {
    const row = y * ow;
    for (let x = safeX0; x < safeX1; x += stride) {
      const o = (row + x) * 4;
      samples.push(x, y, od[o], od[o + 1], od[o + 2]);
    }
  }
  if (samples.length === 0) return { dx: 0, dy: 0, mae: 0 };

  const gd = gen.data;
  const gw = gen.width;
  const gh = gen.height;
  const evalOffset = (dx: number, dy: number): number => {
    let err = 0;
    let count = 0;
    for (let i = 0; i < samples.length; i += 5) {
      const gx = ox + samples[i] + dx;
      const gy = oy + samples[i + 1] + dy;
      if (gx < 0 || gx >= gw || gy < 0 || gy >= gh) continue;
      const go = (gy * gw + gx) * 4;
      err +=
        Math.abs(gd[go] - samples[i + 2]) +
        Math.abs(gd[go + 1] - samples[i + 3]) +
        Math.abs(gd[go + 2] - samples[i + 4]);
      count += 3;
    }
    return count > 0 ? err / count : 255;
  };

  // Coarse search ±maxShift in step 3, then exact 1px fine search ±3
  const maxShift = Math.min(24, Math.max(6, Math.round(Math.min(gw, gh) * 0.025)));
  let bestDx = 0;
  let bestDy = 0;
  let bestMae = evalOffset(0, 0);

  for (let dy = -maxShift; dy <= maxShift; dy += 3) {
    for (let dx = -maxShift; dx <= maxShift; dx += 3) {
      const mae = evalOffset(dx, dy);
      if (mae < bestMae - 0.05) {
        bestMae = mae;
        bestDx = dx;
        bestDy = dy;
      }
    }
  }

  const cDx = bestDx;
  const cDy = bestDy;
  for (let dy = cDy - 3; dy <= cDy + 3; dy++) {
    for (let dx = cDx - 3; dx <= cDx + 3; dx++) {
      const mae = evalOffset(dx, dy);
      const closerToZero = Math.abs(dx) + Math.abs(dy) < Math.abs(bestDx) + Math.abs(bestDy);
      if (mae < bestMae - 1e-4 || (Math.abs(mae - bestMae) <= 1e-4 && closerToZero)) {
        bestMae = mae;
        bestDx = dx;
        bestDy = dy;
      }
    }
  }

  // Evaluate final interior MAE strictly on non-white foreground pixels so large white areas never mask real character drift
  let fgErr = 0;
  let fgCount = 0;
  for (let i = 0; i < samples.length; i += 5) {
    if (!isNonWhite(samples[i + 2], samples[i + 3], samples[i + 4])) continue;
    const gx = ox + samples[i] + bestDx;
    const gy = oy + samples[i + 1] + bestDy;
    if (gx < 0 || gx >= gw || gy < 0 || gy >= gh) continue;
    const go = (gy * gw + gx) * 4;
    fgErr +=
      Math.abs(gd[go] - samples[i + 2]) +
      Math.abs(gd[go + 1] - samples[i + 3]) +
      Math.abs(gd[go + 2] - samples[i + 4]);
    fgCount += 3;
  }

  return { dx: bestDx, dy: bestDy, mae: fgCount > 0 ? fgErr / fgCount : bestMae };
}

function isInAllowedOutpaintZone(
  x: number,
  y: number,
  layout: OutpaintLayout,
): boolean {
  const { x: ox, y: oy, w: ow, h: oh } = layout.origRect;
  const ox1 = ox + ow;
  const oy1 = oy + oh;
  const hasB = layout.edges.includes('bottom');
  const allowY0 = Math.max(0, oy - Math.round(oh * 0.14));
  const allowY1 = hasB ? layout.canvasH : layout.bottomFlush ? oy1 : Math.min(layout.canvasH, oy1 + Math.round(oh * 0.1));
  const allowX0 = Math.max(0, ox - Math.round(ow * 0.14));
  const allowX1 = Math.min(layout.canvasW, ox1 + Math.round(ow * 0.14));

  if (layout.edges.includes('right') && x >= ox1 && y >= allowY0 && y < allowY1) return true;
  if (layout.edges.includes('left') && x < ox && y >= allowY0 && y < allowY1) return true;
  if (layout.edges.includes('top') && y < oy && x >= allowX0 && x < allowX1) return true;
  if (hasB && y >= oy1 && x >= allowX0 && x < allowX1) return true;
  return false;
}

function trimOutpaintedImage(img: RawImage, layout: OutpaintLayout): RawImage {
  const { width: w, height: h, data } = img;
  let minX = w;
  let maxX = -1;
  let minY = h;
  let maxY = -1;

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const o = (row + x) * 4;
      if (isNonWhite(data[o], data[o + 1], data[o + 2])) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return img;

  const fgW = maxX - minX + 1;
  const fgH = maxY - minY + 1;
  const margin = Math.max(12, Math.round(Math.max(fgW, fgH) * 0.045));

  const x0 = Math.max(0, minX - margin);
  const x1 = Math.min(w, maxX + 1 + margin);
  const y0 = Math.max(0, minY - margin);
  const y1 = layout.bottomFlush ? Math.min(h, Math.max(maxY + 1, layout.origRect.y + layout.origRect.h)) : Math.min(h, maxY + 1 + margin);

  const cw = x1 - x0;
  const ch = y1 - y0;
  if (cw <= 0 || ch <= 0 || (cw === w && ch === h)) return img;

  const out = createImage(cw, ch);
  for (let y = 0; y < ch; y++) {
    const srcOff = ((y0 + y) * w + x0) * 4;
    out.data.set(data.subarray(srcOff, srcOff + cw * 4), y * cw * 4);
  }
  return out;
}

/**
 * Aligns the outpainted model result onto `layout`, locks untouched interior pixels 1:1 to
 * `cleanedOriginal` with smooth cosine seam blending across the clipped border(s), restricts
 * new pixels strictly to the clipped expansion zone(s), and trims excess outer white space.
 * Falls back cleanly to the whole generated output if the model shifted/reframed too far for splicing.
 */
export function compositeOutpaintedImage(
  cleanedOriginal: RawImage,
  generated: RawImage,
  layout: OutpaintLayout,
): OutpaintCompositeResult {
  const genScaled =
    generated.width === layout.canvasW && generated.height === layout.canvasH
      ? generated
      : resizePremul(generated, layout.canvasW, layout.canvasH);

  const { x: ox, y: oy, w: ow, h: oh } = layout.origRect;
  const featherPx = Math.max(10, Math.min(28, Math.round(Math.min(ow, oh) * 0.022)));
  const align = findBestAlignment(cleanedOriginal, genScaled, layout, featherPx);

  const hasL = layout.edges.includes('left');
  const hasR = layout.edges.includes('right');
  const hasT = layout.edges.includes('top');
  const hasB = layout.edges.includes('bottom');

  const usedPixelLock = align.mae <= PIXEL_LOCK_MAE_LIMIT;
  const out = createImage(layout.canvasW, layout.canvasH);
  out.data.fill(255);
  const od = out.data;
  const origD = cleanedOriginal.data;

  let addedForegroundPixels = 0;

  if (usedPixelLock) {
    // Identify pure-white (or transparent) exterior background in `genScaled` via border flood-fill so any
    // poster/magazine backdrop, textured rectangle, text, or signature cleanly erased by the model is NOT
    // re-stamped back on top during interior pixel-locking.
    const gw = genScaled.width;
    const gh = genScaled.height;
    const gd = genScaled.data;
    const genExteriorBg = new Uint8Array(gw * gh);
    {
      const q = new Int32Array(gw * gh);
      let head = 0;
      let tail = 0;
      const seed = (p: number) => {
        if (genExteriorBg[p]) return;
        const o = p * 4;
        if (gd[o + 3] < 32 || (gd[o] >= 242 && gd[o + 1] >= 242 && gd[o + 2] >= 242)) {
          genExteriorBg[p] = 1;
          q[tail++] = p;
        }
      };
      for (let x = 0; x < gw; x++) {
        seed(x);
        seed((gh - 1) * gw + x);
      }
      for (let y = 1; y < gh - 1; y++) {
        seed(y * gw);
        seed(y * gw + (gw - 1));
      }
      while (head < tail) {
        const p = q[head++];
        const px = p % gw;
        const py = (p - px) / gw;
        if (px > 0) seed(p - 1);
        if (px + 1 < gw) seed(p + 1);
        if (py > 0) seed(p - gw);
        if (py + 1 < gh) seed(p + gw);
      }
    }

    // Harmonize local exposure & colour temperature along the clipped border(s) so outpainted extensions
    // match the original artwork's lighting seamlessly without introducing tint onto pure-white background.
    const seamBand = Math.max(12, featherPx);
    const anchorSamples: { db: number; dg: number; dr: number; x: number; y: number }[] = [];
    for (let ly = 0; ly < oh; ly++) {
      for (let lx = 0; lx < ow; lx++) {
        let dEdge = Infinity;
        if (hasL) dEdge = Math.min(dEdge, lx);
        if (hasR) dEdge = Math.min(dEdge, ow - 1 - lx);
        if (hasT) dEdge = Math.min(dEdge, ly);
        if (hasB) dEdge = Math.min(dEdge, oh - 1 - ly);
        if (dEdge < 2 || dEdge > seamBand) continue;
        const so = (ly * ow + lx) * 4;
        const or = origD[so];
        const og = origD[so + 1];
        const ob = origD[so + 2];
        if (!isNonWhite(or, og, ob)) continue;
        const [gr, gg, gb] = sampleRgbBilinear(genScaled, ox + lx + align.dx, oy + ly + align.dy);
        if (!isNonWhite(gr, gg, gb)) continue;
        const dr = or - gr;
        const dg = og - gg;
        const db = ob - gb;
        const diff = (Math.abs(dr) + Math.abs(dg) + Math.abs(db)) / 3;
        if (diff <= 80) {
          anchorSamples.push({ db, dg, dr, x: ox + lx, y: oy + ly });
        }
      }
    }
    const seamDelta = buildHarmonicDeltaField(layout.canvasW, layout.canvasH, anchorSamples, 48);
    const harmonizeGen = (x: number, y: number, gr: number, gg: number, gb: number): [number, number, number] => {
      if (!seamDelta) return [gr, gg, gb];
      // Ramp shift weight smoothly to 0 as pixels approach pure white so the #FFFFFF studio backdrop stays pure white
      const bgDist = 255 - Math.min(gr, gg, gb);
      if (bgDist <= 8) return [gr, gg, gb];
      const fgW = bgDist >= 24 ? 1 : (bgDist - 8) / 16;
      const [ldr, ldg, ldb] = seamDelta.sample(x, y);
      return applyLightingDelta(gr, gg, gb, ldr * fgW, ldg * fgW, ldb * fgW);
    };

    for (let y = 0; y < layout.canvasH; y++) {
      const rowOut = y * layout.canvasW;
      for (let x = 0; x < layout.canvasW; x++) {
        const doff = (rowOut + x) * 4;
        const inOrig = x >= ox && x < ox + ow && y >= oy && y < oy + oh;

        if (inOrig) {
          const agx = Math.max(0, Math.min(gw - 1, Math.round(x + align.dx)));
          const agy = Math.max(0, Math.min(gh - 1, Math.round(y + align.dy)));
          if (genExteriorBg[agy * gw + agx]) {
            od[doff] = 255;
            od[doff + 1] = 255;
            od[doff + 2] = 255;
            od[doff + 3] = 255;
            continue;
          }
          // If directly adjacent to erased exterior background (1-2px silhouette rim) and model changed it cleanly,
          // prefer the model's clean silhouette transition over re-stamping original background halo pixels.
          const nearErasedBg =
            (agx > 0 && genExteriorBg[agy * gw + (agx - 1)]) ||
            (agx + 1 < gw && genExteriorBg[agy * gw + (agx + 1)]) ||
            (agy > 0 && genExteriorBg[(agy - 1) * gw + agx]) ||
            (agy + 1 < gh && genExteriorBg[(agy + 1) * gw + agx]);
          const lx = x - ox;
          const ly = y - oy;
          const so = (ly * ow + lx) * 4;
          if (nearErasedBg) {
            const go = (agy * gw + agx) * 4;
            const dBg =
              Math.abs(gd[go] - origD[so]) +
              Math.abs(gd[go + 1] - origD[so + 1]) +
              Math.abs(gd[go + 2] - origD[so + 2]);
            if (dBg > 45) {
              od[doff] = gd[go];
              od[doff + 1] = gd[go + 1];
              od[doff + 2] = gd[go + 2];
              od[doff + 3] = 255;
              continue;
            }
          }
          let dEdge = Infinity;
          if (hasL) dEdge = Math.min(dEdge, lx);
          if (hasR) dEdge = Math.min(dEdge, ow - 1 - lx);
          if (hasT) dEdge = Math.min(dEdge, ly);
          if (hasB) dEdge = Math.min(dEdge, oh - 1 - ly);

          if (dEdge >= featherPx) {
            od[doff] = origD[so];
            od[doff + 1] = origD[so + 1];
            od[doff + 2] = origD[so + 2];
            od[doff + 3] = 255;
          } else {
            const u = Math.max(0, Math.min(1, dEdge / featherPx));
            const wOrig = 0.5 - 0.5 * Math.cos(Math.PI * u);
            const wGen = 1 - wOrig;
            const [rawR, rawG, rawB] = sampleRgbBilinear(genScaled, x + align.dx, y + align.dy);
            const [gr, gg, gb] = harmonizeGen(x, y, rawR, rawG, rawB);
            od[doff] = Math.round(origD[so] * wOrig + gr * wGen);
            od[doff + 1] = Math.round(origD[so + 1] * wOrig + gg * wGen);
            od[doff + 2] = Math.round(origD[so + 2] * wOrig + gb * wGen);
            od[doff + 3] = 255;
          }
        } else if (isInAllowedOutpaintZone(x, y, layout)) {
          const [rawR, rawG, rawB] = sampleRgbBilinear(genScaled, x + align.dx, y + align.dy);
          const [gr, gg, gb] = harmonizeGen(x, y, rawR, rawG, rawB);
          const r = Math.round(gr);
          const g = Math.round(gg);
          const b = Math.round(gb);
          od[doff] = r;
          od[doff + 1] = g;
          od[doff + 2] = b;
          od[doff + 3] = 255;
          if (isNonWhite(r, g, b)) addedForegroundPixels++;
        }
      }
    }
  } else {
    const gd = genScaled.data;
    for (let y = 0; y < layout.canvasH; y++) {
      const rowOut = y * layout.canvasW;
      for (let x = 0; x < layout.canvasW; x++) {
        const doff = (rowOut + x) * 4;
        const r = gd[doff];
        const g = gd[doff + 1];
        const b = gd[doff + 2];
        od[doff] = r;
        od[doff + 1] = g;
        od[doff + 2] = b;
        od[doff + 3] = 255;
        if (isInAllowedOutpaintZone(x, y, layout) && isNonWhite(r, g, b)) {
          addedForegroundPixels++;
        }
      }
    }
  }

  const trimmed = trimOutpaintedImage(out, layout);
  return {
    addedForegroundPixels,
    alignedMae: align.mae,
    image: trimmed,
    offset: { dx: align.dx, dy: align.dy },
    usedPixelLock,
  };
}

const TOP_AND_SIDE_LAYERS = new Set(['headwear', 'front_hair', 'back_hair']);
const LEFT_SIDE_LAYERS = new Set(['arm_l', 'hair_side_l', 'hair_tip_l']);
const RIGHT_SIDE_LAYERS = new Set(['arm_r', 'hair_side_r', 'hair_tip_r']);
const BOTH_SIDE_LAYERS = new Set(['back_hair_low', 'skirt', 'tail', 'hair_ornament', 'waist_ornament']);

/**
 * Returns the frame border edges (`left`, `right`, `top`) that can legitimately clip a given full-canvas layer
 * so single-layer regeneration only expands margins and prompts when that specific part can touch the cropped edge.
 */
export function eligibleCroppedEdgesForLayer(id: string): readonly CroppedEdge[] {
  if (TOP_AND_SIDE_LAYERS.has(id)) return ['left', 'right', 'top'];
  if (id === 'ahoge') return ['top'];
  if (id === 'cat_ear_l') return ['left', 'top'];
  if (id === 'cat_ear_r') return ['right', 'top'];
  if (LEFT_SIDE_LAYERS.has(id)) return ['left'];
  if (RIGHT_SIDE_LAYERS.has(id)) return ['right'];
  if (BOTH_SIDE_LAYERS.has(id)) return ['left', 'right'];
  if (/^acc_(?:soft|hard)_head_/i.test(id)) return ['left', 'right', 'top'];
  if (/^acc_(?:soft|hard)_body_/i.test(id)) return ['left', 'right'];
  return [];
}

const LAYER_CLIP_CONTIGUOUS_RATIO = 0.035;
const LAYER_CLIP_TOTAL_RATIO = 0.05;

/**
 * Inspects an already-drawn transparent full-canvas layer PNG against the unpadded original artwork's
 * rectangle (`srcRect` inside `refW x refH`) to detect whether opaque pixels of that part sit flat against
 * a cropped frame border. Works even when the original illustration had a complex/full-bleed backdrop.
 */
export function detectLayerClippedEdges(
  layer: RawImage,
  srcRect: Rect,
  refW: number,
  refH: number,
  eligible: readonly CroppedEdge[],
): CroppedEdge[] {
  if (eligible.length === 0 || layer.width < 8 || layer.height < 8 || refW <= 0 || refH <= 0) return [];
  const sx = layer.width / refW;
  const sy = layer.height / refH;
  const x0 = Math.max(0, Math.min(layer.width - 1, Math.round(srcRect.x * sx)));
  const y0 = Math.max(0, Math.min(layer.height - 1, Math.round(srcRect.y * sy)));
  const x1 = Math.max(x0 + 1, Math.min(layer.width, Math.round((srcRect.x + srcRect.w) * sx)));
  const y1 = Math.max(y0 + 1, Math.min(layer.height, Math.round((srcRect.y + srcRect.h) * sy)));
  const sw = x1 - x0;
  const sh = y1 - y0;
  if (sw < 8 || sh < 8) return [];

  const band = Math.max(4, Math.min(16, Math.round(Math.min(sw, sh) * 0.015)));
  const { width: lw, data } = layer;
  const out: CroppedEdge[] = [];
  const isClip = (span: EdgeContactSpan) =>
    span.longestRunRatio >= LAYER_CLIP_CONTIGUOUS_RATIO || span.contactRatio >= LAYER_CLIP_TOTAL_RATIO;

  if (eligible.includes('left')) {
    const touched = new Uint8Array(sh);
    const maxX = Math.min(x1, x0 + band);
    for (let ry = 0; ry < sh; ry++) {
      const row = (y0 + ry) * lw;
      for (let x = x0; x < maxX; x++) {
        if (data[(row + x) * 4 + 3] >= 24) {
          touched[ry] = 1;
          break;
        }
      }
    }
    if (isClip(measureLineContact(touched))) out.push('left');
  }

  if (eligible.includes('right')) {
    const touched = new Uint8Array(sh);
    const minX = Math.max(x0, x1 - band);
    for (let ry = 0; ry < sh; ry++) {
      const row = (y0 + ry) * lw;
      for (let x = minX; x < x1; x++) {
        if (data[(row + x) * 4 + 3] >= 24) {
          touched[ry] = 1;
          break;
        }
      }
    }
    if (isClip(measureLineContact(touched))) out.push('right');
  }

  if (eligible.includes('top')) {
    const touched = new Uint8Array(sw);
    const maxY = Math.min(y1, y0 + band);
    for (let rx = 0; rx < sw; rx++) {
      const x = x0 + rx;
      for (let y = y0; y < maxY; y++) {
        if (data[(y * lw + x) * 4 + 3] >= 24) {
          touched[rx] = 1;
          break;
        }
      }
    }
    if (isClip(measureLineContact(touched))) out.push('top');
  }

  return out;
}

/**
 * Fallback foreground-mask border detector inside `srcRect` (used when an opaque scenic background caused
 * pixel border detection to flag `fullBleed`, while local segmentation still isolated the character silhouette).
 */
export function detectMaskCroppedEdges(
  mask: Uint8Array,
  maskW: number,
  maskH: number,
  srcRect: Rect,
  eligible: readonly CroppedEdge[],
): CroppedEdge[] {
  if (eligible.length === 0 || maskW < 8 || maskH < 8 || mask.length < maskW * maskH) return [];
  const x0 = Math.max(0, Math.min(maskW - 1, Math.round(srcRect.x)));
  const y0 = Math.max(0, Math.min(maskH - 1, Math.round(srcRect.y)));
  const x1 = Math.max(x0 + 1, Math.min(maskW, Math.round(srcRect.x + srcRect.w)));
  const y1 = Math.max(y0 + 1, Math.min(maskH, Math.round(srcRect.y + srcRect.h)));
  const sw = x1 - x0;
  const sh = y1 - y0;
  if (sw < 8 || sh < 8) return [];

  const band = Math.max(2, Math.min(8, Math.round(Math.min(sw, sh) * 0.008)));
  const leftTouched = new Uint8Array(sh);
  const rightTouched = new Uint8Array(sh);
  const topTouched = new Uint8Array(sw);

  for (let ry = 0; ry < sh; ry++) {
    const row = (y0 + ry) * maskW;
    for (let dx = 0; dx < band && x0 + dx < x1; dx++) {
      if (mask[row + x0 + dx]) {
        leftTouched[ry] = 1;
        break;
      }
    }
    for (let dx = 0; dx < band && x1 - 1 - dx >= x0; dx++) {
      if (mask[row + x1 - 1 - dx]) {
        rightTouched[ry] = 1;
        break;
      }
    }
  }
  for (let rx = 0; rx < sw; rx++) {
    const x = x0 + rx;
    for (let dy = 0; dy < band && y0 + dy < y1; dy++) {
      if (mask[(y0 + dy) * maskW + x]) {
        topTouched[rx] = 1;
        break;
      }
    }
  }

  const lSpan = measureLineContact(leftTouched);
  const rSpan = measureLineContact(rightTouched);
  const tSpan = measureLineContact(topTouched);
  if (
    lSpan.contactRatio > FULL_BLEED_BORDER_RATIO &&
    rSpan.contactRatio > FULL_BLEED_BORDER_RATIO &&
    tSpan.contactRatio > FULL_BLEED_BORDER_RATIO
  ) {
    return [];
  }

  const isClip = (s: EdgeContactSpan) =>
    s.longestRunRatio >= MIN_CONTIGUOUS_EDGE_RATIO || s.contactRatio >= MIN_TOTAL_EDGE_RATIO;
  const out: CroppedEdge[] = [];
  if (eligible.includes('left') && isClip(lSpan)) out.push('left');
  if (eligible.includes('right') && isClip(rSpan)) out.push('right');
  if (eligible.includes('top') && isClip(tSpan)) out.push('top');
  return out;
}

/**
 * Computes a `CloseupGeom` for a temporarily expanded pure-white reference canvas when regenerating a single
 * cropped-edge layer whose current reference canvas (`refW x refH`, with unpadded artwork inside `srcRect`)
 * lacks enough white headroom along `edges`. Returns `null` when `refW x refH` already has ample white margin
 * on every requested edge (so the standard reference upload can be reused directly).
 */
export function computeSingleLayerExpandGeom(
  refW: number,
  refH: number,
  srcRect: Rect,
  edges: readonly CroppedEdge[],
  opts: { bottomTouched?: boolean; maxSide?: number } = {},
): CloseupGeom | null {
  const uniqueEdges = AUTO_CROPPED_EDGES.filter((e) => edges.includes(e));
  if (uniqueEdges.length === 0 || refW <= 0 || refH <= 0 || srcRect.w <= 0 || srcRect.h <= 0) return null;

  const existL = Math.max(0, srcRect.x);
  const existR = Math.max(0, refW - (srcRect.x + srcRect.w));
  const existT = Math.max(0, srcRect.y);

  const wantL = uniqueEdges.includes('left') ? Math.max(32, Math.round(srcRect.w * 0.22)) : 0;
  const wantR = uniqueEdges.includes('right') ? Math.max(32, Math.round(srcRect.w * 0.22)) : 0;
  const wantT = uniqueEdges.includes('top') ? Math.max(32, Math.round(srcRect.h * 0.22)) : 0;

  const addL = Math.max(0, wantL - existL);
  const addR = Math.max(0, wantR - existR);
  const addT = Math.max(0, wantT - existT);
  if (addL === 0 && addR === 0 && addT === 0) return null;

  const expW = refW + addL + addR;
  const expH = refH + addT;
  const ratio = nearestRatio(expW, expH);
  const target = RATIOS[ratio];
  const rawW = Math.max(expW, Math.round(expH * target));
  const rawH = Math.max(expH, Math.round(expW / target));
  const extraW = Math.max(0, rawW - expW);
  const extraH = Math.max(0, rawH - expH);

  let padL = addL;
  if (extraW > 0) {
    if (addR > 0 && addL === 0) padL += Math.round(extraW * 0.28);
    else if (addL > 0 && addR === 0) padL += Math.round(extraW * 0.72);
    else padL += Math.floor(extraW / 2);
  }

  let padT = addT;
  if (extraH > 0) {
    padT += opts.bottomTouched ? extraH : Math.round(extraH * (addT > 0 ? 0.75 : 0.5));
  }

  const maxSide = opts.maxSide ?? 2048;
  const u = Math.min(1, maxSide / Math.max(1, rawW, rawH));
  const canvasW = Math.max(16, Math.round(rawW * u));
  const canvasH = Math.max(16, Math.round(rawH * u));
  const placedW = Math.max(1, Math.min(canvasW, Math.round(refW * u)));
  const placedH = Math.max(1, Math.min(canvasH, Math.round(refH * u)));
  const ox = Math.max(0, Math.min(canvasW - placedW, Math.round(padL * u)));
  const oy = opts.bottomTouched
    ? Math.max(0, canvasH - placedH)
    : Math.max(0, Math.min(canvasH - placedH, Math.round(padT * u)));

  return {
    canvasH,
    canvasW,
    ch: refH,
    cw: refW,
    cx: 0,
    cy: 0,
    ox,
    oy,
    ratio,
    u,
  };
}

const SINGLE_LAYER_OUTPAINT_MARKER = 'CROPPED-EDGE COMPLETION:';

/**
 * Neutral 2D sprite-completion addendum appended when generating or regenerating a single layer
 * whose silhouette touches a cropped frame edge (`left`, `right`, `top`), so Nano Banana naturally
 * completes the cut-off crown/sleeve/hair into the empty white margin while locking the visible pixels.
 */
export function buildSingleLayerOutpaintAddendum(id: string, edges: readonly CroppedEdge[]): string {
  const uniqueEdges = AUTO_CROPPED_EDGES.filter((e) => edges.includes(e));
  if (uniqueEdges.length === 0) return '';
  const names = uniqueEdges.map((e) => (e === 'left' ? 'LEFT' : e === 'right' ? 'RIGHT' : 'TOP'));
  const edgeList =
    names.length === 1
      ? `the ${names[0]} edge`
      : names.length === 2
        ? `the ${names[0]} and ${names[1]} edges`
        : 'the LEFT, RIGHT, and TOP edges';

  const targetDesc =
    id === 'headwear'
      ? 'the cut-off top crown, brim, lace trim, ribbons, or flowers of the headwear'
      : id === 'arm_l' || id === 'arm_r'
        ? 'the cut-off sleeve, cuff, elbow, or hand'
        : /hair|ahoge|cat_ear/i.test(id)
          ? 'the cut-off hair crown, strands, or ear tip'
          : 'the cut-off outer edge of this part';

  return `${SINGLE_LAYER_OUTPAINT_MARKER} In the input this part is sliced flat along ${edgeList}. Lock the entire existing visible part at its exact pixel position, scale, tilt, and lower/inner edge, and smoothly complete ${targetDesc} outward into the empty white margin along ${edgeList} in matching fabric/lace/hair, shading, colour palette, and line weight so there is zero flat cut line.`;
}

/** Idempotently appends single-layer cropped-edge completion instructions without duplicating them on retries. */
export function appendSingleLayerOutpaintAddendum(
  prompt: string,
  id: string,
  edges: readonly CroppedEdge[],
): string {
  if (edges.length === 0 || prompt.includes(SINGLE_LAYER_OUTPAINT_MARKER)) return prompt;
  const addendum = buildSingleLayerOutpaintAddendum(id, edges);
  return addendum ? `${prompt} ${addendum}` : prompt;
}

export interface ExpandedCanvasResult {
  canvas: { height: number; width: number };
  expanded: boolean;
  layout: Layout;
  parts: Part[];
  shiftX: number;
  shiftY: number;
}

/**
 * Expands the assembled model canvas and shifts all parts/layout uniformly whenever an outpainted single layer
 * extends beyond `[0, canvas.width] x [0, canvas.height]` (e.g. a newly completed bonnet crown at `y < 0`),
 * keeping every untouched layer aligned pixel-for-pixel without re-splitting or re-generating anything else.
 */
export function expandCanvasToFitParts(
  parts: Part[],
  layout: Layout,
  canvas: { height: number; width: number },
  pad = 8,
): ExpandedCanvasResult {
  let minX = 0;
  let minY = 0;
  let maxX = canvas.width;
  let maxY = canvas.height;
  for (const p of parts) {
    if (p.image.width <= 0 || p.image.height <= 0) continue;
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x + p.image.width > maxX) maxX = p.x + p.image.width;
    if (p.y + p.image.height > maxY) maxY = p.y + p.image.height;
  }

  if (minX >= 0 && minY >= 0 && maxX <= canvas.width && maxY <= canvas.height) {
    return { canvas, expanded: false, layout, parts, shiftX: 0, shiftY: 0 };
  }

  const shiftX = minX < 0 ? Math.ceil(-minX) + pad : 0;
  const shiftY = minY < 0 ? Math.ceil(-minY) + pad : 0;
  const nextW = Math.max(canvas.width + shiftX, Math.ceil(maxX) + shiftX + (maxX > canvas.width ? pad : 0));
  const nextH = Math.max(canvas.height + shiftY, Math.ceil(maxY) + shiftY + (maxY > canvas.height ? pad : 0));

  const shiftedParts = parts.map((p) => ({
    ...p,
    ...(p.pivot ? { pivot: { x: p.pivot.x + shiftX, y: p.pivot.y + shiftY } } : {}),
    x: p.x + shiftX,
    y: p.y + shiftY,
  }));

  const shiftBox = (b: Rect): Rect => ({ h: b.h, w: b.w, x: b.x + shiftX, y: b.y + shiftY });
  let bx0 = layout.bounds.x + shiftX;
  let by0 = layout.bounds.y + shiftY;
  let bx1 = bx0 + layout.bounds.w;
  let by1 = by0 + layout.bounds.h;
  for (const p of shiftedParts) {
    if (isDynamicVariantId(p.id) || p.image.width <= 0 || p.image.height <= 0) continue;
    if (p.x < bx0) bx0 = p.x;
    if (p.y < by0) by0 = p.y;
    if (p.x + p.image.width > bx1) bx1 = p.x + p.image.width;
    if (p.y + p.image.height > by1) by1 = p.y + p.image.height;
  }

  const shiftedLayout: Layout = {
    axisX: layout.axisX + shiftX,
    bounds: { h: Math.max(1, by1 - by0), w: Math.max(1, bx1 - bx0), x: bx0, y: by0 },
    eyeL: shiftBox(layout.eyeL),
    eyeR: shiftBox(layout.eyeR),
    face: shiftBox(layout.face),
    mouth: shiftBox(layout.mouth),
    neckY: layout.neckY + shiftY,
  };

  return {
    canvas: { height: nextH, width: nextW },
    expanded: true,
    layout: shiftedLayout,
    parts: shiftedParts,
    shiftX,
    shiftY,
  };
}
