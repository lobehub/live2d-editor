import { type CroppedEdge, detectCroppedEdges } from '../core/edgeOutpaint.ts';
import { createImage } from '../core/image.ts';
import type { RawImage } from '../core/types.ts';
import type { CharacterFraming } from '../platform/index.ts';

export type RigCheckId = 'edge_crop' | 'backdrop' | 'framing_balance' | 'resolution';
export type RigCheckStatus = 'pass' | 'warn';

export interface RigCheckItem {
  detailKey: string;
  detailVars?: Record<string, string | number>;
  id: RigCheckId;
  labelKey: string;
  status: RigCheckStatus;
}

export interface RigReadinessReport {
  checks: RigCheckItem[];
  clippedEdges: CroppedEdge[];
  dimensions: { height: number; width: number };
  needsBackdropClean: boolean;
  score: number;
  status: 'ready' | 'warn';
  warnCount: number;
}

const WHITE_THRESHOLD = 238;
const MIN_RECOMMENDED_SIDE = 640;

function isNearWhite(r: number, g: number, b: number, a: number): boolean {
  if (a < 32) return true;
  return r >= WHITE_THRESHOLD && g >= WHITE_THRESHOLD && b >= WHITE_THRESHOLD;
}

/**
 * Deterministic, zero-cost client pixel preflight that checks whether a generated character artwork
 * is ready for clean Live2D layer splitting (edge clipping, studio backdrop purity, framing balance, resolution).
 */
export function analyzeRigReadiness(
  raw: RawImage,
  framing: CharacterFraming,
  origDimensions?: { height: number; width: number },
): RigReadinessReport {
  const { width: w, height: h, data } = raw;
  const trueW = origDimensions?.width ?? w;
  const trueH = origDimensions?.height ?? h;
  const detected = detectCroppedEdges(raw);

  // 1. Edge clipping check (left / right / top always; bottom when full-body or chibi)
  const clippedEdges: CroppedEdge[] = [...detected.edges];
  if ((framing === 'full' || framing === 'chibi') && detected.bottomTouched && !clippedEdges.includes('bottom')) {
    clippedEdges.push('bottom');
  }

  // 2. Studio white / transparent backdrop purity along the 4 outer borders
  let transparentPx = 0;
  const totalPx = Math.max(1, w * h);
  const sampleStep = Math.max(1, Math.floor(Math.sqrt(totalPx / 24_000)));
  let sampledPx = 0;
  let fgPx = 0;
  let minX = w;
  let maxX = -1;
  let minY = h;
  let maxY = -1;

  for (let y = 0; y < h; y += sampleStep) {
    const row = y * w;
    for (let x = 0; x < w; x += sampleStep) {
      sampledPx++;
      const o = (row + x) * 4;
      const a = data[o + 3];
      if (a < 240) transparentPx++;
      if (!isNearWhite(data[o], data[o + 1], data[o + 2], a)) {
        fgPx++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  const hasAlphaBackdrop = transparentPx / Math.max(1, sampledPx) > 0.04;

  let borderWhite = 0;
  let borderTotal = 0;
  const checkBorder = (x: number, y: number) => {
    borderTotal++;
    const o = (y * w + x) * 4;
    if (isNearWhite(data[o], data[o + 1], data[o + 2], data[o + 3])) borderWhite++;
  };
  for (let x = 0; x < w; x += 2) {
    checkBorder(x, 0);
    if (framing !== 'half') checkBorder(x, h - 1);
  }
  for (let y = 0; y < h; y += 2) {
    checkBorder(0, y);
    checkBorder(w - 1, y);
  }
  const whiteBorderRatio = borderWhite / Math.max(1, borderTotal);
  const needsBackdropClean = detected.fullBleed || (!hasAlphaBackdrop && whiteBorderRatio < 0.72);

  // 3. Framing & centering balance
  const hasFg = fgPx > 0 && maxX >= minX && maxY >= minY;
  const heightRatio = hasFg ? (maxY - minY + 1) / Math.max(1, h) : 0;
  const centerOffset = hasFg ? Math.abs(((minX + maxX) / 2) / Math.max(1, w) - 0.5) : 0;
  const framingIssue = !hasFg || heightRatio < 0.4 || centerOffset > 0.16;

  // 4. Resolution check (always evaluated on true original dimensions)
  const minSide = Math.min(trueW, trueH);
  const lowRes = minSide < MIN_RECOMMENDED_SIDE;

  const checks: RigCheckItem[] = [
    {
      detailKey: clippedEdges.length > 0 ? 'wb.qa.edge.warn' : 'wb.qa.edge.pass',
      detailVars: clippedEdges.length > 0 ? { edges: clippedEdges.join(',') } : undefined,
      id: 'edge_crop',
      labelKey: 'wb.qa.edge.label',
      status: clippedEdges.length > 0 ? 'warn' : 'pass',
    },
    {
      detailKey: needsBackdropClean ? 'wb.qa.backdrop.warn' : 'wb.qa.backdrop.pass',
      id: 'backdrop',
      labelKey: 'wb.qa.backdrop.label',
      status: needsBackdropClean ? 'warn' : 'pass',
    },
    {
      detailKey: !hasFg
        ? 'wb.qa.balance.empty'
        : heightRatio < 0.4
          ? 'wb.qa.balance.small'
          : centerOffset > 0.16
            ? 'wb.qa.balance.offcenter'
            : 'wb.qa.balance.pass',
      id: 'framing_balance',
      labelKey: 'wb.qa.balance.label',
      status: framingIssue ? 'warn' : 'pass',
    },
    {
      detailKey: lowRes ? 'wb.qa.res.warn' : 'wb.qa.res.pass',
      detailVars: { h: trueH, w: trueW },
      id: 'resolution',
      labelKey: 'wb.qa.res.label',
      status: lowRes ? 'warn' : 'pass',
    },
  ];

  const warnCount = checks.filter((c) => c.status === 'warn').length;
  const score = Math.max(20, 100 - warnCount * 22);

  return {
    checks,
    clippedEdges,
    dimensions: { height: trueH, width: trueW },
    needsBackdropClean,
    score,
    status: warnCount === 0 ? 'ready' : 'warn',
    warnCount,
  };
}

/**
 * Builds a surgical two-image localized inpaint prompt for Nano Banana 3:
 * Image 1 = clean original character; Image 2 = original character with bright magenta (#FF00FF) painted mask.
 */
export function buildInpaintPrompt(instruction: string, rigFriendly: boolean): string {
  const clean = instruction.trim();
  const parts = [
    'Image 1 is the original anime character illustration.',
    'Image 2 shows the exact local region highlighted in bright magenta (#FF00FF) that needs to be edited.',
    `Edit ONLY inside the magenta-highlighted area to apply this change: ${clean}.`,
    'Completely remove ALL magenta highlight/tint in the final image.',
    'LOCK every pixel outside the magenta-highlighted region — exact composition, scale, face, eyes, hair, clothing, colors, brushwork, lineart weight, lighting, and pure flat solid white (#FFFFFF) background — 100% UNCHANGED and unmoved.',
    'Blend the edited area seamlessly into surrounding lineart and shading with zero seam or color shift.',
  ];
  if (rigFriendly) {
    parts.push('Keep edges clean, crisp, and Live2D layer-splitting friendly on a pure white background.');
  }
  return parts.join(' ');
}

function resizeBilinear(img: RawImage, dstW: number, dstH: number): RawImage {
  if (img.width === dstW && img.height === dstH) return img;
  const sw = img.width;
  const sh = img.height;
  const sd = img.data;
  const out = createImage(dstW, dstH);
  const od = out.data;
  const sxScale = sw / dstW;
  const syScale = sh / dstH;

  for (let y = 0; y < dstH; y++) {
    const sy = Math.max(0, Math.min(sh - 1, (y + 0.5) * syScale - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(sh - 1, y0 + 1);
    const fy = sy - y0;
    const rowOut = y * dstW;
    for (let x = 0; x < dstW; x++) {
      const sx = Math.max(0, Math.min(sw - 1, (x + 0.5) * sxScale - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(sw - 1, x0 + 1);
      const fx = sx - x0;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const o00 = (y0 * sw + x0) * 4;
      const o10 = (y0 * sw + x1) * 4;
      const o01 = (y1 * sw + x0) * 4;
      const o11 = (y1 * sw + x1) * 4;

      const doff = (rowOut + x) * 4;
      od[doff] = Math.round(sd[o00] * w00 + sd[o10] * w10 + sd[o01] * w01 + sd[o11] * w11);
      od[doff + 1] = Math.round(sd[o00 + 1] * w00 + sd[o10 + 1] * w10 + sd[o01 + 1] * w01 + sd[o11 + 1] * w11);
      od[doff + 2] = Math.round(sd[o00 + 2] * w00 + sd[o10 + 2] * w10 + sd[o01 + 2] * w01 + sd[o11 + 2] * w11);
      od[doff + 3] = Math.round(sd[o00 + 3] * w00 + sd[o10 + 3] * w10 + sd[o01 + 3] * w01 + sd[o11 + 3] * w11);
    }
  }
  return out;
}

function boxBlurFloat(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  if (radius <= 0) return src;
  const tmp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);
  const diam = radius * 2 + 1;

  // Horizontal pass
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let acc = 0;
    for (let dx = -radius; dx <= radius; dx++) {
      acc += src[row + Math.max(0, Math.min(w - 1, dx))];
    }
    for (let x = 0; x < w; x++) {
      tmp[row + x] = acc / diam;
      const addX = Math.min(w - 1, x + radius + 1);
      const subX = Math.max(0, x - radius);
      acc += src[row + addX] - src[row + subX];
    }
  }

  // Vertical pass
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let dy = -radius; dy <= radius; dy++) {
      acc += tmp[Math.max(0, Math.min(h - 1, dy)) * w + x];
    }
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = acc / diam;
      const addY = Math.min(h - 1, y + radius + 1);
      const subY = Math.max(0, y - radius);
      acc += tmp[addY * w + x] - tmp[subY * w + x];
    }
  }

  return dst;
}

/**
 * Pixel-locked feathered compositor for local inpainting:
 * - Strictly outside the feathered mask boundary, pixels remain bit-for-bit identical to `original` (0% face/outfit drift).
 * - Inside the painted mask (`mask[i] > 0`), pixels smoothly adopt `generated` with cosine-like soft edge feathering.
 */
export function compositeInpaintResult(
  original: RawImage,
  generated: RawImage,
  mask: Uint8Array,
  opts: { featherPx?: number } = {},
): RawImage {
  const { width: w, height: h, data: od } = original;
  if (mask.length !== w * h) {
    throw new Error(`Inpaint mask size (${mask.length}) does not match image (${w}x${h})`);
  }

  const gen = resizeBilinear(generated, w, h);
  const gd = gen.data;
  const featherPx = Math.max(0, Math.min(32, Math.round(opts.featherPx ?? Math.max(6, Math.min(16, Math.min(w, h) * 0.012)))));

  let weights = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) weights[i] = mask[i] > 0 ? 1 : 0;

  if (featherPx > 0) {
    const r = Math.max(1, Math.round(featherPx / 2));
    weights = boxBlurFloat(boxBlurFloat(weights, w, h, r), w, h, r);
  }

  const out = createImage(w, h);
  const dst = out.data;

  for (let i = 0; i < w * h; i++) {
    const off = i * 4;
    const rawW = mask[i] > 0 ? Math.max(weights[i], 0.85) : weights[i];
    if (rawW <= 0.01) {
      dst[off] = od[off];
      dst[off + 1] = od[off + 1];
      dst[off + 2] = od[off + 2];
      dst[off + 3] = od[off + 3];
    } else if (rawW >= 0.99) {
      dst[off] = gd[off];
      dst[off + 1] = gd[off + 1];
      dst[off + 2] = gd[off + 2];
      dst[off + 3] = od[off + 3];
    } else {
      const wGen = rawW * rawW * (3 - 2 * rawW); // smoothstep
      const wOrig = 1 - wGen;
      dst[off] = Math.round(od[off] * wOrig + gd[off] * wGen);
      dst[off + 1] = Math.round(od[off + 1] * wOrig + gd[off + 1] * wGen);
      dst[off + 2] = Math.round(od[off + 2] * wOrig + gd[off + 2] * wGen);
      dst[off + 3] = od[off + 3];
    }
  }

  return out;
}

/**
 * Resizes a binary mask (0/1) to match `(targetW, targetH)` using nearest-neighbor sampling.
 */
export function resizeMask(mask: Uint8Array, srcW: number, srcH: number, targetW: number, targetH: number): Uint8Array {
  if (srcW === targetW && srcH === targetH) return mask;
  const out = new Uint8Array(targetW * targetH);
  for (let y = 0; y < targetH; y++) {
    const sy = Math.min(srcH - 1, Math.floor((y * srcH) / targetH));
    for (let x = 0; x < targetW; x++) {
      const sx = Math.min(srcW - 1, Math.floor((x * srcW) / targetW));
      out[y * targetW + x] = mask[sy * srcW + sx];
    }
  }
  return out;
}
