import { applyCommercialStage2, type CommercialStage2Options, type CommercialStage2Stats } from './commercialSplit.ts';
import { createImage } from './image.ts';
import { decontaminatePartsEdges } from './productionQA.ts';
import { autoHealProductionQA } from './qaAutoHeal.ts';
import { assemblePsdLayers, readPsd, type SeeThroughSidecar } from './psd.ts';
import { extractForeground } from './segmentation.ts';
import {
  alignEyeScleraToPeers,
  carveDuplicateLimbsFromBody,
  type CompositeQAReport,
  ensureEyeIrisesInSclera,
  evaluateCompositeQA,
  extendArmUnderBody,
  extendHairRootsUnderParent,
  extendLegUnderSkirt,
  extendNeckUnderFace,
  extendShoulderCapUnderTorso,
  isDynamicVariantId,
  padAlphaEdges,
  promoteOccludingArmSegments,
  recoverMissingNeckFromSource,
  type RestoreLayerInput,
  restoreVisibleSourcePixels,
  sanitizeEyeHighlightsInSclera,
  sanitizeNeckLayerOrder,
  separateBackSkirt,
  solveOcclusionDag,
  type SourceForegroundMask,
} from './splitRefine.ts';
import type { Box, Layout, Part, RawImage } from './types.ts';
import { trimTransparent } from './zip.ts';

export interface ResidualAccessoryOptions {
  /** Optional foreground mask in `source` coordinates (computed via `extractForeground` when omitted). */
  foreground?: SourceForegroundMask | null;
  /** Minimum mean RGB diff between `source` and backbone composite to flag painted-over accessories (default 46). */
  diffThreshold?: number;
  /** Erosion radius (px) for geodesic opening that eliminates thin 1-3px outline jitter (auto-scaled by resolution when omitted). */
  coreRadius?: number;
  /** Minimum eroded core pixels required for a component to count as a genuine dropped accessory (auto-scaled when omitted). */
  minCorePixels?: number;
  /** Minimum total component pixel area (auto-scaled when omitted). */
  minArea?: number;
  /** Maximum number of residual accessories to emit (largest first, default 12). */
  maxAccessories?: number;
  /** Minimum mean RGB diff for fully covered residual patches (rejects subtle cast shadows on skin/clothes; default 64). */
  minCoveredDiff?: number;
}

export interface HairSubdivideOptions {
  /** Split left/right hanging side locks out of `front_hair` when absent (default true). */
  splitSideHair?: boolean;
  /** Split lower hanging tips out of long `back_hair` when absent (default true). */
  splitBackTips?: boolean;
}

export interface ProceduralEffectsOptions {
  /** Extract crisp eye specular highlights (`blendMode: 'add'`, clipped to sclera) when missing (default true). */
  eyeHighlights?: boolean;
  /** Derive soft bangs cast shadow on face (`blendMode: 'multiply'`, clipped to face) when missing (default true). */
  hairShadow?: boolean;
  /** Derive soft chin cast shadow on neck/body (`blendMode: 'multiply'`, clipped to neck/body) when missing (default true). */
  chinShadow?: boolean;
}

export interface HybridBackboneOptions {
  sidecar?: SeeThroughSidecar | null;
  foreground?: SourceForegroundMask | null;
  residual?: ResidualAccessoryOptions | false;
  subdivideHair?: HairSubdivideOptions | false;
  procedural?: ProceduralEffectsOptions | false;
  /** Run global occlusion DAG before lossless source restoration (default true). */
  solveDag?: boolean;
  /** Seal 0-overlap internal seams and hairline cracks between abutting backbone layers (default true). */
  healSeams?: SeamHealOptions | false;
  /** Restore crisp original `source` pixels on visible areas and tone-match occluded zones (default true). */
  restoreSource?: boolean;
  /** Stage 2 commercial recursive subdivision: clipped eyes, layered continuous mouth, articulated arms, fine hair strands & expression FX (default enabled; FX off by default). */
  commercial?: CommercialStage2Options | false;
  /** Optional part ids the user chose NOT to split out separately; merged back into their parent layer cleanly without holes. */
  skipParts?: ReadonlySet<string>;
}

export interface SeamHealOptions {
  /** Optional foreground mask in `source` coordinates (computed via `extractForeground` when omitted). */
  foreground?: SourceForegroundMask | null;
  /** Maximum crack half-width (px) searched when bridging internal alpha dips between abutting layers (auto-scaled 3..5px when omitted). */
  crackRadius?: number;
  /** Feathered underlap margin (px) pushed onto lower-Z abutting layers behind higher-Z neighbors (auto-scaled 2..4px when omitted). */
  underlapPx?: number;
}

export interface HybridBackboneStats {
  backbonePartCount: number;
  subdividedHairParts: string[];
  residualAccessoryParts: string[];
  proceduralParts: string[];
  commercial?: CommercialStage2Stats;
  totalPartCount: number;
  restoredPixels: number;
  seamsHealedPixels?: number;
  dagChanged: string[];
}

export interface HybridBackboneResult {
  parts: Part[];
  canvas: { width: number; height: number };
  layout: Layout;
  qa: CompositeQAReport;
  stats: HybridBackboneStats;
  warnings: string[];
}

/**
 * Resamples a single RGBA image bilinearly in premultiplied-alpha space to `(dstW, dstH)` so transparent
 * borders never pick up dark halo fringes.
 */
function resizeImagePremul(img: RawImage, dstW: number, dstH: number): RawImage {
  const sw = img.width;
  const sh = img.height;
  const tw = Math.max(1, Math.round(dstW));
  const th = Math.max(1, Math.round(dstH));
  if (tw === sw && th === sh) {
    return { width: sw, height: sh, data: new Uint8ClampedArray(img.data) };
  }
  const sd = img.data;
  const out = createImage(tw, th);
  const od = out.data;
  const scaleX = sw / tw;
  const scaleY = sh / th;

  for (let y = 0; y < th; y++) {
    const sy = (y + 0.5) * scaleY - 0.5;
    const y0 = Math.max(0, Math.min(sh - 1, Math.floor(sy)));
    const y1 = Math.max(0, Math.min(sh - 1, y0 + 1));
    const fy = Math.max(0, Math.min(1, sy - y0));
    const rowOut = y * tw;
    for (let x = 0; x < tw; x++) {
      const sx = (x + 0.5) * scaleX - 0.5;
      const x0 = Math.max(0, Math.min(sw - 1, Math.floor(sx)));
      const x1 = Math.max(0, Math.min(sw - 1, x0 + 1));
      const fx = Math.max(0, Math.min(1, sx - x0));

      let pr = 0;
      let pg = 0;
      let pb = 0;
      let pa = 0;
      const sample = (ix: number, iy: number, w: number) => {
        const o = (iy * sw + ix) * 4;
        const a = sd[o + 3] / 255;
        if (a <= 0) return;
        pr += sd[o] * a * w;
        pg += sd[o + 1] * a * w;
        pb += sd[o + 2] * a * w;
        pa += a * w;
      };
      sample(x0, y0, (1 - fx) * (1 - fy));
      sample(x1, y0, fx * (1 - fy));
      sample(x0, y1, (1 - fx) * fy);
      sample(x1, y1, fx * fy);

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

/**
 * Un-pads and rescales backbone parts (e.g. See-through's 1024×1024 square-padded output) cleanly back onto
 * the full-resolution `sourceCanvas` coordinate space (e.g. 1664×2496), preserving tight trimmed bounds,
 * pivots, and layout alignment.
 */
export function rescaleBackbonePartsToSource(
  parts: Part[],
  layout: Layout,
  backboneCanvas: { width: number; height: number },
  sourceCanvas: { width: number; height: number },
): { parts: Part[]; layout: Layout } {
  const { width: bw, height: bh } = backboneCanvas;
  const { width: sw, height: sh } = sourceCanvas;
  if (bw === sw && bh === sh) {
    return {
      parts: parts.map((p) => ({ ...p, image: { width: p.image.width, height: p.image.height, data: new Uint8ClampedArray(p.image.data) } })),
      layout: structuredClone(layout),
    };
  }

  // Inverse of contain/letterbox fit used by See-through & prepareReference
  const fitScale = Math.min(bw / Math.max(1, sw), bh / Math.max(1, sh));
  const padX = (bw - sw * fitScale) / 2;
  const padY = (bh - sh * fitScale) / 2;
  const inv = 1 / Math.max(1e-6, fitScale);

  const mapX = (x: number) => (x - padX) * inv;
  const mapY = (y: number) => (y - padY) * inv;
  const mapBox = (b: Box): Box => ({
    x: mapX(b.x),
    y: mapY(b.y),
    w: b.w * inv,
    h: b.h * inv,
  });

  const rescaledParts: Part[] = [];
  for (const p of parts) {
    const x0 = Math.round(mapX(p.x));
    const y0 = Math.round(mapY(p.y));
    const x1 = Math.round(mapX(p.x + p.image.width));
    const y1 = Math.round(mapY(p.y + p.image.height));
    const tw = Math.max(1, x1 - x0);
    const th = Math.max(1, y1 - y0);
    const scaled = resizeImagePremul(p.image, tw, th);

    // Clip to source canvas bounds if letterbox margin spilled outside
    const cx0 = Math.max(0, -x0);
    const cy0 = Math.max(0, -y0);
    const cx1 = Math.min(tw, sw - x0);
    const cy1 = Math.min(th, sh - y0);
    if (cx1 <= cx0 || cy1 <= cy0) continue;

    let cropped = scaled;
    let finalX = x0;
    let finalY = y0;
    if (cx0 > 0 || cy0 > 0 || cx1 < tw || cy1 < th) {
      const cw = cx1 - cx0;
      const ch = cy1 - cy0;
      const buf = createImage(cw, ch);
      for (let y = 0; y < ch; y++) {
        const si = ((y + cy0) * tw + cx0) * 4;
        buf.data.set(scaled.data.subarray(si, si + cw * 4), y * cw * 4);
      }
      cropped = buf;
      finalX = x0 + cx0;
      finalY = y0 + cy0;
    }

    const trimmed = trimTransparent(cropped);
    if (!trimmed) continue;
    padAlphaEdges(trimmed.image, 4, 16);
    rescaledParts.push({
      ...p,
      image: trimmed.image,
      x: finalX + trimmed.dx,
      y: finalY + trimmed.dy,
      ...(p.pivot ? { pivot: { x: mapX(p.pivot.x), y: mapY(p.pivot.y) } } : {}),
    });
  }

  const nextLayout: Layout = {
    bounds: mapBox(layout.bounds),
    axisX: mapX(layout.axisX),
    face: mapBox(layout.face),
    eyeL: mapBox(layout.eyeL),
    eyeR: mapBox(layout.eyeR),
    mouth: mapBox(layout.mouth),
    neckY: mapY(layout.neckY),
  };

  return { parts: rescaledParts, layout: nextLayout };
}

/**
 * Recursively subdivides coarse single-piece hair layers (`front_hair`, `back_hair`) into independently
 * physics-driven Live2D hair clusters (`hair_side_l`, `hair_side_r`, `back_hair_low`) using zero-gap
 * asymmetric crossfade seams (one side stays 100% opaque across every seam row/column so static rest alpha
 * never dips below 100%).
 */
export function subdivideHairLayers(
  parts: Part[],
  layout: Layout,
  opts: HairSubdivideOptions = {},
): { parts: Part[]; addedIds: string[] } {
  const splitSideHair = opts.splitSideHair ?? true;
  const splitBackTips = opts.splitBackTips ?? true;
  const idSet = new Set(parts.map((p) => p.id));
  const out: Part[] = [];
  const addedIds: string[] = [];

  const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

  for (const p of parts) {
    // 1. Split hanging left/right side hair locks out of coarse `front_hair`
    if (
      splitSideHair &&
      p.id === 'front_hair' &&
      !idSet.has('hair_side_l') &&
      !idSet.has('hair_side_r')
    ) {
      const { width: w, height: h, data } = p.image;
      const face = layout.face;
      const leftCutCanvas = face.x + face.w * 0.14;
      const rightCutCanvas = face.x + face.w * 0.86;
      const cheekYCanvas = face.y + face.h * 0.65;

      // Check whether genuine long side-hair locks drop past cheek level on left / right flanks
      let leftMass = 0;
      let rightMass = 0;
      let totalMass = 0;
      for (let y = 0; y < h; y++) {
        const gy = p.y + y;
        const row = y * w;
        for (let x = 0; x < w; x++) {
          if (data[(row + x) * 4 + 3] < 24) continue;
          totalMass++;
          if (gy > cheekYCanvas) {
            const gx = p.x + x;
            if (gx < leftCutCanvas) leftMass++;
            else if (gx > rightCutCanvas) rightMass++;
          }
        }
      }
      const minSideMass = Math.max(64, Math.round(totalMass * 0.035));
      const doLeft = leftMass >= minSideMass;
      const doRight = rightMass >= minSideMass;

      if (doLeft || doRight) {
        const featherX = Math.max(8, Math.min(32, Math.round(face.w * 0.08)));
        const featherY = Math.max(8, Math.min(32, Math.round(face.h * 0.12)));
        const crownSplitY = face.y + face.h * 0.12;
        const centerImg = createImage(w, h);
        const leftImg = doLeft ? createImage(w, h) : null;
        const rightImg = doRight ? createImage(w, h) : null;

        for (let y = 0; y < h; y++) {
          const gy = p.y + y;
          // Only peel side locks below upper crown so the top head dome & bangs stay one solid crown piece
          const ky = clamp01((gy - crownSplitY) / featherY);
          const row = y * w;
          for (let x = 0; x < w; x++) {
            const o = (row + x) * 4;
            const a = data[o + 3];
            if (a === 0) continue;
            const gx = p.x + x;
            const r = data[o];
            const g = data[o + 1];
            const b = data[o + 2];

            // Asymmetric zero-gap crossfade: side hair stays 100% opaque outside the cut and fades in inward;
            // center front_hair stays 100% opaque inside the cut and fades out outward (drawn on top of side hair).
            let kCenter = 1;
            if (doLeft) {
              const distOutL = leftCutCanvas - gx; // > 0 means left of cut
              const sideMaskL = clamp01((distOutL + featherX) / featherX) * ky;
              const cutOutL = clamp01(distOutL / featherX) * ky;
              if (sideMaskL > 0.004 && leftImg) {
                leftImg.data[o] = r;
                leftImg.data[o + 1] = g;
                leftImg.data[o + 2] = b;
                leftImg.data[o + 3] = Math.round(a * sideMaskL);
              }
              kCenter *= 1 - cutOutL;
            }
            if (doRight) {
              const distOutR = gx - rightCutCanvas; // > 0 means right of cut
              const sideMaskR = clamp01((distOutR + featherX) / featherX) * ky;
              const cutOutR = clamp01(distOutR / featherX) * ky;
              if (sideMaskR > 0.004 && rightImg) {
                rightImg.data[o] = r;
                rightImg.data[o + 1] = g;
                rightImg.data[o + 2] = b;
                rightImg.data[o + 3] = Math.round(a * sideMaskR);
              }
              kCenter *= 1 - cutOutR;
            }
            if (kCenter > 0.004) {
              centerImg.data[o] = r;
              centerImg.data[o + 1] = g;
              centerImg.data[o + 2] = b;
              centerImg.data[o + 3] = Math.round(a * kCenter);
            }
          }
        }

        const trimCenter = trimTransparent(centerImg);
        if (trimCenter) {
          padAlphaEdges(trimCenter.image, 4, 16);
          out.push({
            ...p,
            image: trimCenter.image,
            x: p.x + trimCenter.dx,
            y: p.y + trimCenter.dy,
          });
        } else {
          out.push(p);
        }

        if (leftImg) {
          const tL = trimTransparent(leftImg);
          if (tL) {
            padAlphaEdges(tL.image, 4, 16);
            out.push({
              id: 'hair_side_l',
              name: 'Left Side Hair',
              nameZh: '左侧发',
              group: 'hair',
              head: true,
              depth: 1.1,
              image: tL.image,
              x: p.x + tL.dx,
              y: p.y + tL.dy,
              z: p.z - 0.15,
            });
            addedIds.push('hair_side_l');
          }
        }
        if (rightImg) {
          const tR = trimTransparent(rightImg);
          if (tR) {
            padAlphaEdges(tR.image, 4, 16);
            out.push({
              id: 'hair_side_r',
              name: 'Right Side Hair',
              nameZh: '右侧发',
              group: 'hair',
              head: true,
              depth: 1.1,
              image: tR.image,
              x: p.x + tR.dx,
              y: p.y + tR.dy,
              z: p.z - 0.14,
            });
            addedIds.push('hair_side_r');
          }
        }
        continue;
      }
    }

    // 2. Split lower hair tips out of long `back_hair` for chained parent-child pendulum physics
    if (splitBackTips && p.id === 'back_hair' && !idSet.has('back_hair_low')) {
      const bottomY = p.y + p.image.height;
      const dropBelowNeck = bottomY - layout.neckY;
      if (dropBelowNeck > layout.face.h * 0.55) {
        const cutYCanvas = layout.neckY + dropBelowNeck * 0.45;
        const cutRow = Math.round(cutYCanvas - p.y);
        const feather = Math.max(12, Math.min(36, Math.round(dropBelowNeck * 0.12)));
        const { width: w, height: h, data } = p.image;
        if (cutRow > feather && cutRow < h - feather) {
          const upImg = createImage(w, h);
          const lowImg = createImage(w, h);
          for (let y = 0; y < h; y++) {
            const kUp = 1 - clamp01((y - cutRow) / feather);
            const kLow = clamp01((y - (cutRow - feather)) / feather);
            const row = y * w;
            for (let x = 0; x < w; x++) {
              const o = (row + x) * 4;
              const a = data[o + 3];
              if (a === 0) continue;
              if (kUp > 0.004) {
                upImg.data[o] = data[o];
                upImg.data[o + 1] = data[o + 1];
                upImg.data[o + 2] = data[o + 2];
                upImg.data[o + 3] = Math.round(a * kUp);
              }
              if (kLow > 0.004) {
                lowImg.data[o] = data[o];
                lowImg.data[o + 1] = data[o + 1];
                lowImg.data[o + 2] = data[o + 2];
                lowImg.data[o + 3] = Math.round(a * kLow);
              }
            }
          }
          const tUp = trimTransparent(upImg);
          const tLow = trimTransparent(lowImg);
          if (tUp && tLow) {
            padAlphaEdges(tUp.image, 4, 16);
            padAlphaEdges(tLow.image, 4, 16);
            out.push({
              ...p,
              image: tUp.image,
              x: p.x + tUp.dx,
              y: p.y + tUp.dy,
            });
            out.push({
              id: 'back_hair_low',
              name: 'Back Hair Tips',
              nameZh: '后发发梢',
              group: 'hair',
              head: true,
              depth: p.depth ?? 0.1,
              image: tLow.image,
              x: p.x + tLow.dx,
              y: p.y + tLow.dy,
              z: p.z + 0.05,
            });
            addedIds.push('back_hair_low');
            continue;
          }
        }
      }
    }

    out.push(p);
  }

  return { parts: out, addedIds };
}

/**
 * Separable O(W*H) binary erosion by square radius `r` (a pixel survives iff all pixels in [x-r..x+r, y-r..y+r] are 1).
 */
function erodeBinary(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  if (r <= 0) return new Uint8Array(mask);
  const win = 2 * r + 1;
  const horiz = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    for (let x = 0; x < Math.min(w, r + 1); x++) sum += mask[row + x];
    for (let x = 0; x < w; x++) {
      if (x >= r && x < w - r && sum === win) horiz[row + x] = 1;
      const drop = x - r;
      const add = x + r + 1;
      if (drop >= 0) sum -= mask[row + drop];
      if (add < w) sum += mask[row + add];
    }
  }
  const out = new Uint8Array(w * h);
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let y = 0; y < Math.min(h, r + 1); y++) sum += horiz[y * w + x];
    for (let y = 0; y < h; y++) {
      if (y >= r && y < h - r && sum === win) out[y * w + x] = 1;
      const drop = y - r;
      const add = y + r + 1;
      if (drop >= 0) sum -= horiz[drop * w + x];
      if (add < h) sum += horiz[add * w + x];
    }
  }
  return out;
}

/**
 * Separable O(W*H) binary dilation by square radius `r`.
 */
function dilateBinary(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  if (r <= 0) return new Uint8Array(mask);
  const horiz = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    for (let x = 0; x < Math.min(w, r + 1); x++) sum += mask[row + x];
    for (let x = 0; x < w; x++) {
      if (sum > 0) horiz[row + x] = 1;
      const drop = x - r;
      const add = x + r + 1;
      if (drop >= 0) sum -= mask[row + drop];
      if (add < w) sum += mask[row + add];
    }
  }
  const out = new Uint8Array(w * h);
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let y = 0; y < Math.min(h, r + 1); y++) sum += horiz[y * w + x];
    for (let y = 0; y < h; y++) {
      if (sum > 0) out[y * w + x] = 1;
      const drop = y - r;
      const add = y + r + 1;
      if (drop >= 0) sum -= horiz[drop * w + x];
      if (add < h) sum += horiz[add * w + x];
    }
  }
  return out;
}

const FACIAL_RESIDUAL_GUARD_RE = /^(?:face|face_base|eye_[lr](?:_\w+)?|brow_[lr]|nose(?:_shadow)?|blush|mouth(?:_\w+)?)$/i;

function compositeRestParts(parts: Part[], w: number, h: number, topFacial?: Uint8Array): RawImage {
  const out = createImage(w, h);
  const dst = out.data;
  const sorted = parts
    .filter((p) => !isDynamicVariantId(p.id) && (!p.blendMode || p.blendMode === 'normal'))
    .sort((a, b) => a.z - b.z);
  for (const p of sorted) {
    const isFacial = FACIAL_RESIDUAL_GUARD_RE.test(p.id) ? 1 : 0;
    const ox = Math.round(p.x);
    const oy = Math.round(p.y);
    const { width: lw, height: lh, data: sd } = p.image;
    const x0 = Math.max(0, -ox);
    const y0 = Math.max(0, -oy);
    const x1 = Math.min(lw, w - ox);
    const y1 = Math.min(lh, h - oy);
    for (let y = y0; y < y1; y++) {
      const dy = oy + y;
      const sRow = y * lw;
      const dRow = dy * w;
      for (let x = x0; x < x1; x++) {
        const so = (sRow + x) * 4;
        const sa = sd[so + 3] / 255;
        if (sa <= 0) continue;
        const pIdx = dRow + ox + x;
        const di = pIdx * 4;
        const da = dst[di + 3] / 255;
        const oa = sa + da * (1 - sa);
        if (oa <= 0) continue;
        const inv = 1 / oa;
        dst[di] = Math.round((sd[so] * sa + dst[di] * da * (1 - sa)) * inv);
        dst[di + 1] = Math.round((sd[so + 1] * sa + dst[di + 1] * da * (1 - sa)) * inv);
        dst[di + 2] = Math.round((sd[so + 2] * sa + dst[di + 2] * da * (1 - sa)) * inv);
        dst[di + 3] = Math.round(oa * 255);
        if (topFacial && sa >= 0.5) topFacial[pIdx] = isFacial;
      }
    }
  }
  return out;
}

/**
 * Extracts ornate accessories, charms, bows, hair ornaments, or props that a coarse backbone model (such as
 * See-through V3) dropped or painted over, by computing the foreground residual (`source - backboneComposite`)
 * and filtering with geodesic morphological opening (eroded core seeds reconstructed inside the raw residual mask).
 *
 * Thin 1–3px boundary jitter ribbons vanish completely during erosion, while solid dropped accessories are cut
 * 100% losslessly from the original `source` artwork with crisp edges and thin chains/stems preserved.
 */
export function extractResidualAccessories(
  source: RawImage,
  backboneParts: Part[],
  layout: Layout,
  opts: ResidualAccessoryOptions = {},
): Part[] {
  const { width: sw, height: sh, data: sd } = source;
  const fgData = opts.foreground ? opts.foreground.data : extractForeground(source);
  const fgW = opts.foreground ? opts.foreground.width : sw;
  const fgH = opts.foreground ? opts.foreground.height : sh;
  const fgScaleX = fgW / Math.max(1, sw);
  const fgScaleY = fgH / Math.max(1, sh);

  const total = sw * sh;
  const topFacial = new Uint8Array(total);
  const comp = compositeRestParts(backboneParts, sw, sh, topFacial);
  const cd = comp.data;

  // Build dilated limb-coverage mask (`arm_*` / `leg_*`) so displaced hands, cuffs, or thigh slivers
  // are never carved out as floating body accessories.
  const rawLimbMask = new Uint8Array(total);
  let hasLimbParts = false;
  for (const p of backboneParts) {
    if (!/^(?:arm_[lr](?:_(?:upper|forearm|hand))?|leg_[lr](?:_(?:thigh|calf|foot))?)$/i.test(p.id)) continue;
    hasLimbParts = true;
    const ox = Math.round(p.x);
    const oy = Math.round(p.y);
    const { width: lw, height: lh, data: ld } = p.image;
    const x0 = Math.max(0, -ox);
    const y0 = Math.max(0, -oy);
    const x1 = Math.min(lw, sw - ox);
    const y1 = Math.min(lh, sh - oy);
    for (let y = y0; y < y1; y++) {
      const sRow = y * lw;
      const dRow = (oy + y) * sw + ox;
      for (let x = x0; x < x1; x++) {
        if (ld[(sRow + x) * 4 + 3] >= 48) rawLimbMask[dRow + x] = 1;
      }
    }
  }
  const limbMask = hasLimbParts ? dilateBinary(rawLimbMask, sw, sh, 8) : rawLimbMask;

  const diffThreshold = opts.diffThreshold ?? 46;
  const minDim = Math.min(sw, sh);
  const coreRadius = opts.coreRadius ?? Math.max(2, Math.min(6, Math.round(minDim * 0.0024)));

  // Exclude interior eye & mouth boxes so tiny facial shading variations never become floating accessories
  const inBox = (x: number, y: number, b: Box, pad = 2) =>
    x >= b.x - pad && x <= b.x + b.w + pad && y >= b.y - pad && y <= b.y + b.h + pad;

  // Detect studio-white / uniform border backdrop color so enclosed background pockets (e.g. between elbow
  // and waist or between hair strands) that local foreground floodfill missed are never cut out as floating accessories.
  let cornerWhiteCount = 0;
  const cornerSamples: [number, number][] = [
    [0, 0],
    [sw - 1, 0],
    [0, sh - 1],
    [sw - 1, sh - 1],
    [Math.floor(sw / 2), 0],
  ];
  for (const [cx, cy] of cornerSamples) {
    const co = (cy * sw + cx) * 4;
    if (sd[co + 3] >= 200 && sd[co] >= 242 && sd[co + 1] >= 242 && sd[co + 2] >= 242) cornerWhiteCount++;
  }
  const hasWhiteCanvasBg = cornerWhiteCount >= 3;
  const isFlatWhiteBg = (r: number, g: number, b: number): boolean => {
    if (!hasWhiteCanvasBg) return false;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    return minC >= 244 && maxC - minC <= 10;
  };

  const rawResidual = new Uint8Array(total);
  let fgArea = 0;
  for (let y = 0; y < sh; y++) {
    const row = y * sw;
    const fy = Math.min(fgH - 1, Math.max(0, Math.floor(y * fgScaleY)));
    const fRow = fy * fgW;
    for (let x = 0; x < sw; x++) {
      const fx = Math.min(fgW - 1, Math.max(0, Math.floor(x * fgScaleX)));
      if (fgData[fRow + fx] === 0) continue;
      fgArea++;
      if (inBox(x, y, layout.eyeL) || inBox(x, y, layout.eyeR) || inBox(x, y, layout.mouth)) continue;

      const idx = row + x;
      const o = idx * 4;
      if (sd[o + 3] < 160) continue;
      const ca = cd[o + 3];
      if (ca < 96) {
        // Skip enclosed pure-white studio background pockets where the backbone accurately predicted alpha=0
        if (isFlatWhiteBg(sd[o], sd[o + 1], sd[o + 2])) continue;
        // Uncovered foreground pixel (protruding charm, bow, horn, prop outside backbone silhouette)
        rawResidual[idx] = 1;
      } else {
        // Never carve already-covered facial skin/nose/cheek/eye/brow/mouth shading or jitter into floating accessories
        if (topFacial[idx]) continue;
        const diff = (Math.abs(sd[o] - cd[o]) + Math.abs(sd[o + 1] - cd[o + 1]) + Math.abs(sd[o + 2] - cd[o + 2])) / 3;
        if (diff >= diffThreshold) rawResidual[idx] = 1;
      }
    }
  }
  if (fgArea === 0) return [];

  // True morphological opening: erode by `coreRadius` to sever all thin 1–4px outline jitter ribbons, then
  // dilate ONLY around surviving thick cores (`coreRadius + 2`) intersected with `rawResidual` so distant
  // lineart webs can NEVER bridge into genuine dropped ornaments (bows, moons, earrings, charms).
  const coreSeeds = erodeBinary(rawResidual, sw, sh, coreRadius);
  const support = dilateBinary(coreSeeds, sw, sh, coreRadius + 2);
  const bridged = dilateBinary(rawResidual, sw, sh, 1);
  const opened = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    if (support[i] && bridged[i]) {
      const x = i % sw;
      const y = (i / sw) | 0;
      const fx = Math.min(fgW - 1, Math.max(0, Math.floor(x * fgScaleX)));
      const fy = Math.min(fgH - 1, Math.max(0, Math.floor(y * fgScaleY)));
      if (fgData[fy * fgW + fx] > 0) opened[i] = 1;
    }
  }

  const minCorePixels = opts.minCorePixels ?? Math.max(16, Math.round(fgArea * 0.00018));
  const minArea = opts.minArea ?? Math.max(64, Math.round(fgArea * 0.0006));
  const maxAccessories = opts.maxAccessories ?? 12;
  const minCoveredDiff = opts.minCoveredDiff ?? 64;

  const labels = new Int32Array(total);
  const stack = new Int32Array(total);
  interface Comp {
    id: number;
    area: number;
    coreArea: number;
    sumX: number;
    sumY: number;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  }
  const surviving: Comp[] = [];
  let nextLabel = 0;

  for (let start = 0; start < total; start++) {
    if (!opened[start] || labels[start] !== 0) continue;
    const id = ++nextLabel;
    let sp = 0;
    stack[sp++] = start;
    labels[start] = id;

    let area = 0;
    let coreArea = 0;
    let uncoveredArea = 0;
    let coveredArea = 0;
    let coveredDiffSum = 0;
    let shadowLikeCount = 0;
    let limbOverlapCount = 0;
    let skinLikeCount = 0;
    let lumaSum = 0;
    let lumaSqSum = 0;
    let satSum = 0;
    let sumX = 0;
    let sumY = 0;
    let minX = sw;
    let maxX = -1;
    let minY = sh;
    let maxY = -1;

    while (sp > 0) {
      const p = stack[--sp];
      const x = p % sw;
      const y = (p / sw) | 0;
      area++;
      if (coreSeeds[p]) coreArea++;
      if (limbMask[p]) limbOverlapCount++;
      const po = p * 4;
      const pr = sd[po];
      const pg = sd[po + 1];
      const pb = sd[po + 2];
      const luma = 0.299 * pr + 0.587 * pg + 0.114 * pb;
      const maxC = Math.max(pr, pg, pb);
      const minC = Math.min(pr, pg, pb);
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
      if (
        !(minC >= 235 && maxC - minC <= 12) &&
        luma >= 145 &&
        sat <= 0.42 &&
        pr >= pg - 8 &&
        pr >= pb - 12
      ) {
        skinLikeCount++;
      }
      if (cd[po + 3] < 96) {
        uncoveredArea++;
      } else {
        coveredArea++;
        const cr = cd[po];
        const cg = cd[po + 1];
        const cb = cd[po + 2];
        const diff = (Math.abs(pr - cr) + Math.abs(pg - cg) + Math.abs(pb - cb)) / 3;
        coveredDiffSum += diff;
        const cLuma = 0.299 * cr + 0.587 * cg + 0.114 * cb;
        const cMax = Math.max(cr, cg, cb);
        const cMin = Math.min(cr, cg, cb);
        const cSat = cMax > 0 ? (cMax - cMin) / cMax : 0;
        const sSum = pr + pg + pb + 1;
        const cSum = cr + cg + cb + 1;
        const chromaDist =
          Math.abs(pr / sSum - cr / cSum) +
          Math.abs(pg / sSum - cg / cSum) +
          Math.abs(pb / sSum - cb / cSum);
        // Cast shadow / ambient occlusion over skin or clothing: darkened relative to underlying layer with small hue shift,
        // or warm peach/beige/brown hair-cast shadow on pale bare shoulder/neck skin.
        const isDarkenedShade = luma <= cLuma + 14 && chromaDist <= 0.14;
        const isWarmSkinShadow =
          cLuma >= 160 &&
          cSat <= 0.34 &&
          luma <= cLuma + 10 &&
          pr >= pg - 6 &&
          pg >= pb - 16 &&
          sat <= 0.62 &&
          diff < 135;
        if (isDarkenedShade || isWarmSkinShadow) shadowLikeCount++;
      }
      lumaSum += luma;
      lumaSqSum += luma * luma;
      satSum += sat;
      sumX += x;
      sumY += y;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      const y0 = y > 0 ? y - 1 : 0;
      const y1 = y < sh - 1 ? y + 1 : sh - 1;
      const x0 = x > 0 ? x - 1 : 0;
      const x1 = x < sw - 1 ? x + 1 : sw - 1;
      for (let yy = y0; yy <= y1; yy++) {
        const r = yy * sw;
        for (let xx = x0; xx <= x1; xx++) {
          const q = r + xx;
          if (opened[q] && labels[q] === 0) {
            labels[q] = id;
            stack[sp++] = q;
          }
        }
      }
    }

    const spanH = maxY - minY + 1;
    const spanW = maxX - minX + 1;
    const coreFillRatio = coreArea / Math.max(1, area);
    const uncoveredRatio = uncoveredArea / Math.max(1, area);
    const meanLuma = lumaSum / Math.max(1, area);
    const meanSat = satSum / Math.max(1, area);
    const lumaStd = Math.sqrt(Math.max(0, lumaSqSum / Math.max(1, area) - meanLuma * meanLuma));
    const isFlatWhiteHole = hasWhiteCanvasBg && uncoveredRatio > 0.6 && meanLuma >= 238 && meanSat <= 0.06 && lumaStd <= 14;
    // Reject covered-only cast shadows, shading patches, and thin hair-strand shadow ribbons/dashes on shoulders/neck/body
    const isCoveredOnly = uncoveredRatio < 0.3 && coveredArea > 0;
    const meanCoveredDiff = coveredArea > 0 ? coveredDiffSum / coveredArea : 255;
    const shadowLikeRatio = coveredArea > 0 ? shadowLikeCount / coveredArea : 0;
    const minSpan = Math.min(spanW, spanH);
    const maxSpan = Math.max(spanW, spanH);
    const fillDensity = area / Math.max(1, spanW * spanH);
    const isThinCoveredSliver =
      isCoveredOnly &&
      (minSpan <= Math.max(8, Math.round(minDim * 0.012)) ||
        (maxSpan / Math.max(1, minSpan) >= 2.6 && fillDensity < 0.42));
    const isCastShadowOrRibbon =
      isCoveredOnly &&
      (shadowLikeRatio >= 0.55 || meanCoveredDiff < minCoveredDiff || coreFillRatio < 0.22 || isThinCoveredSliver);
    // Reject hands/cuffs overlapping existing arm/leg layers and bare-skin thigh/limb shards below the neck
    const cy = sumY / Math.max(1, area);
    const limbOverlapRatio = limbOverlapCount / Math.max(1, area);
    const skinLikeRatio = skinLikeCount / Math.max(1, area);
    const isLimbOrSkinShard = cy > layout.neckY && (limbOverlapRatio >= 0.22 || skinLikeRatio >= 0.42);
    // Reject hollow lineart shells (very low core fill), flat white background pockets, cast shadows, limb/skin shards, or oversized spans (>65% of character height)
    const tooLarge = spanH > layout.bounds.h * 0.65 && spanW > layout.bounds.w * 0.65;
    if (
      coreArea >= minCorePixels &&
      area >= minArea &&
      coreFillRatio >= 0.08 &&
      !tooLarge &&
      !isFlatWhiteHole &&
      !isCastShadowOrRibbon &&
      !isLimbOrSkinShard
    ) {
      surviving.push({ id, area, coreArea, sumX, sumY, minX, maxX, minY, maxY });
    }
  }

  surviving.sort((a, b) => b.area - a.area);
  const chosen = surviving.slice(0, maxAccessories);
  if (chosen.length === 0) return [];

  const maxZ = backboneParts.reduce((m, p) => Math.max(m, p.z), 10);
  const usedIds = new Set(backboneParts.map((p) => p.id));
  let headIdx = 0;
  let bodyIdx = 0;
  const extracted: Part[] = [];

  for (let i = 0; i < chosen.length; i++) {
    const c = chosen[i];
    const pad = 2;
    const bx0 = Math.max(0, c.minX - pad);
    const by0 = Math.max(0, c.minY - pad);
    const bx1 = Math.min(sw - 1, c.maxX + pad);
    const by1 = Math.min(sh - 1, c.maxY + pad);
    const cw = bx1 - bx0 + 1;
    const ch = by1 - by0 + 1;
    // Fill enclosed holes inside the component mask (e.g. a white letter "K" or pale silver moon interior
    // sitting over white hair where color diff was small even though the dark outline surrounds it).
    const localMask = new Uint8Array(cw * ch);
    for (let y = 0; y < ch; y++) {
      const sRow = (by0 + y) * sw;
      const dRow = y * cw;
      for (let x = 0; x < cw; x++) {
        if (labels[sRow + bx0 + x] === c.id) localMask[dRow + x] = 1;
      }
    }
    const outside = new Uint8Array(cw * ch);
    const hStack = new Int32Array(cw * ch);
    let hsp = 0;
    const seedOut = (idx: number) => {
      if (!localMask[idx] && !outside[idx]) {
        outside[idx] = 1;
        hStack[hsp++] = idx;
      }
    };
    for (let x = 0; x < cw; x++) {
      seedOut(x);
      seedOut((ch - 1) * cw + x);
    }
    for (let y = 0; y < ch; y++) {
      seedOut(y * cw);
      seedOut(y * cw + (cw - 1));
    }
    while (hsp > 0) {
      const p = hStack[--hsp];
      const x = p % cw;
      const y = (p / cw) | 0;
      if (x > 0) seedOut(p - 1);
      if (x < cw - 1) seedOut(p + 1);
      if (y > 0) seedOut(p - cw);
      if (y < ch - 1) seedOut(p + cw);
    }
    for (let i = 0; i < cw * ch; i++) {
      if (!outside[i]) localMask[i] = 1;
    }

    const img = createImage(cw, ch);
    for (let y = 0; y < ch; y++) {
      const sy = by0 + y;
      const sRow = sy * sw;
      const dRow = y * cw;
      for (let x = 0; x < cw; x++) {
        const sx = bx0 + x;
        const sIdx = sRow + sx;
        const lIdx = dRow + x;
        const inComp = localMask[lIdx] === 1;
        let alphaScale = 0;
        if (inComp) {
          alphaScale = 1;
        } else {
          // 1px soft anti-aliased feather ring around the cut ornament (only on source foreground)
          const fx = Math.min(fgW - 1, Math.max(0, Math.floor(sx * fgScaleX)));
          const fy = Math.min(fgH - 1, Math.max(0, Math.floor(sy * fgScaleY)));
          if (fgData[fy * fgW + fx] > 0) {
            const touches =
              (x > 0 && localMask[lIdx - 1] === 1) ||
              (x < cw - 1 && localMask[lIdx + 1] === 1) ||
              (y > 0 && localMask[lIdx - cw] === 1) ||
              (y < ch - 1 && localMask[lIdx + cw] === 1);
            if (touches) alphaScale = 0.55;
          }
        }
        if (alphaScale <= 0) continue;
        const so = sIdx * 4;
        const doff = lIdx * 4;
        img.data[doff] = sd[so];
        img.data[doff + 1] = sd[so + 1];
        img.data[doff + 2] = sd[so + 2];
        img.data[doff + 3] = Math.round(sd[so + 3] * alphaScale);
      }
    }

    const trimmed = trimTransparent(img);
    if (!trimmed) continue;
    padAlphaEdges(trimmed.image, 4, 16);

    const cy = c.sumY / Math.max(1, c.area);
    const onHead = cy < layout.neckY + layout.face.h * 0.25;
    let id: string;
    let name: string;
    let nameZh: string;
    if (onHead) {
      headIdx++;
      id = headIdx === 1 && !usedIds.has('hair_ornament') ? 'hair_ornament' : `acc_soft_head_res${headIdx}`;
      while (usedIds.has(id)) id = `acc_soft_head_res${++headIdx}`;
      name = id === 'hair_ornament' ? 'Hair Ornaments' : `Head Accessory ${headIdx}`;
      nameZh = id === 'hair_ornament' ? '发饰挂件' : `头部挂件 ${headIdx}`;
    } else {
      bodyIdx++;
      id = `acc_soft_body_res${bodyIdx}`;
      while (usedIds.has(id)) id = `acc_soft_body_res${++bodyIdx}`;
      name = `Body Accessory ${bodyIdx}`;
      nameZh = `服饰挂件 ${bodyIdx}`;
    }
    usedIds.add(id);

    extracted.push({
      id,
      name,
      nameZh,
      group: 'accessory',
      head: onHead,
      depth: onHead ? 1.18 : 0.35,
      image: trimmed.image,
      x: bx0 + trimmed.dx,
      y: by0 + trimmed.dy,
      z: Number((maxZ + 0.5 + i * 0.05).toFixed(2)),
    });
  }

  return extracted;
}

/** Fast separable box blur on a single alpha channel in [0..255]. */
function blurAlpha(src: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  const r = Math.max(1, Math.round(radius));
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    let cnt = 0;
    for (let x = 0; x <= Math.min(w - 1, r); x++) {
      sum += src[row + x];
      cnt++;
    }
    for (let x = 0; x < w; x++) {
      tmp[row + x] = Math.round(sum / cnt);
      const drop = x - r;
      const add = x + r + 1;
      if (drop >= 0) { sum -= src[row + drop]; cnt--; }
      if (add < w) { sum += src[row + add]; cnt++; }
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0;
    let cnt = 0;
    for (let y = 0; y <= Math.min(h - 1, r); y++) {
      sum += tmp[y * w + x];
      cnt++;
    }
    for (let y = 0; y < h; y++) {
      out[y * w + x] = Math.round(sum / cnt);
      const drop = y - r;
      const add = y + r + 1;
      if (drop >= 0) { sum -= tmp[drop * w + x]; cnt--; }
      if (add < h) { sum += tmp[add * w + x]; cnt++; }
    }
  }
  return out;
}

/**
 * Derives commercial Category-C procedural Live2D lighting & clipping layers (`eye_*_highlight` with `add`,
 * `hair_shadow_on_face` & `chin_shadow_on_neck` with `multiply`, plus explicit `clippingId` bindings on
 * iris/highlight/blush). Zero AI cost, zero position drift, native WebGL2/Canvas2D/Cubism PSD support.
 */
export function deriveProceduralLayers(
  parts: Part[],
  layout: Layout,
  source: RawImage,
  opts: ProceduralEffectsOptions = {},
): { parts: Part[]; addedIds: string[] } {
  const eyeHighlights = opts.eyeHighlights ?? true;
  const hairShadow = opts.hairShadow ?? true;
  const chinShadow = opts.chinShadow ?? true;

  const byId = new Map(parts.map((p) => [p.id, p]));
  const out: Part[] = parts.map((p) => {
    if (p.clippingId) return p;
    if (p.id === 'blush' && byId.has('face')) return { ...p, clippingId: 'face', parentId: p.parentId ?? 'face' };
    const m = /^eye_([lr])_(iris|highlight\w*)$/i.exec(p.id);
    if (m) {
      const scleraId = `eye_${m[1].toLowerCase()}_sclera`;
      if (byId.has(scleraId)) return { ...p, clippingId: scleraId, parentId: p.parentId ?? scleraId };
    }
    return p;
  });

  const addedIds: string[] = [];
  const { width: sw, height: sh, data: sd } = source;

  // 1. Extract crisp eye specular highlights clipped to sclera (`blendMode: 'add'`) when missing
  if (eyeHighlights) {
    for (const side of ['l', 'r'] as const) {
      const hlId = `eye_${side}_highlight`;
      if (byId.has(hlId)) continue;
      const iris = byId.get(`eye_${side}_iris`);
      const sclera = byId.get(`eye_${side}_sclera`);
      if (!iris || !sclera) continue;

      const iw = iris.image.width;
      const ih = iris.image.height;
      const ox = Math.round(iris.x);
      const oy = Math.round(iris.y);
      const hlImg = createImage(iw, ih);
      let count = 0;

      for (let y = 0; y < ih; y++) {
        const sy = oy + y;
        if (sy < 0 || sy >= sh) continue;
        const iRow = y * iw;
        const sRow = sy * sw;
        for (let x = 0; x < iw; x++) {
          const sx = ox + x;
          if (sx < 0 || sx >= sw) continue;
          const io = (iRow + x) * 4;
          if (iris.image.data[io + 3] < 160) continue;
          const so = (sRow + sx) * 4;
          const r = sd[so];
          const g = sd[so + 1];
          const b = sd[so + 2];
          const luma = 0.299 * r + 0.587 * g + 0.114 * b;
          const maxC = Math.max(r, g, b);
          const minC = Math.min(r, g, b);
          const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
          if (luma >= 232 && sat <= 0.28) {
            const strength = Math.min(1, (luma - 224) / 31);
            hlImg.data[io] = 255;
            hlImg.data[io + 1] = 255;
            hlImg.data[io + 2] = 255;
            hlImg.data[io + 3] = Math.round(strength * 235);
            count++;
          }
        }
      }

      if (count >= 4) {
        const trimmed = trimTransparent(hlImg);
        if (trimmed) {
          padAlphaEdges(trimmed.image, 2, 16);
          out.push({
            id: hlId,
            name: side === 'l' ? 'Left Eye Highlight' : 'Right Eye Highlight',
            nameZh: side === 'l' ? '左眼 高光' : '右眼 高光',
            group: 'face',
            head: true,
            depth: 0.96,
            clippingId: sclera.id,
            blendMode: 'add',
            parentId: sclera.id,
            image: trimmed.image,
            x: ox + trimmed.dx,
            y: oy + trimmed.dy,
            z: Number((iris.z + 0.05).toFixed(2)),
          });
          addedIds.push(hlId);
        }
      }
    }
  }

  // 2. Soft bangs cast shadow on face (`blendMode: 'multiply'`, `clippingId: 'face'`)
  const face = byId.get('face');
  const frontHair = byId.get('front_hair');
  if (hairShadow && face && frontHair && !byId.has('hair_shadow_on_face')) {
    const fw = face.image.width;
    const fh = face.image.height;
    const fx0 = Math.round(face.x);
    const fy0 = Math.round(face.y);
    const dropY = Math.max(3, Math.round(layout.face.h * 0.04));
    const mask = new Uint8Array(fw * fh);
    const hx0 = Math.round(frontHair.x);
    const hy0 = Math.round(frontHair.y);
    const hw = frontHair.image.width;
    const hh = frontHair.image.height;
    let hits = 0;
    for (let y = 0; y < fh; y++) {
      const gy = fy0 + y - dropY;
      const hy = gy - hy0;
      if (hy < 0 || hy >= hh) continue;
      for (let x = 0; x < fw; x++) {
        if (face.image.data[(y * fw + x) * 4 + 3] < 32) continue;
        const hx = fx0 + x - hx0;
        if (hx < 0 || hx >= hw) continue;
        const ha = frontHair.image.data[(hy * hw + hx) * 4 + 3];
        if (ha > 24) {
          mask[y * fw + x] = ha;
          hits++;
        }
      }
    }
    if (hits >= 32) {
      const blurred = blurAlpha(mask, fw, fh, Math.max(2, Math.round(layout.face.w * 0.015)));
      const shImg = createImage(fw, fh);
      for (let i = 0; i < fw * fh; i++) {
        const a = Math.round(blurred[i] * 0.26);
        if (a < 4) continue;
        const o = i * 4;
        shImg.data[o] = 175;
        shImg.data[o + 1] = 158;
        shImg.data[o + 2] = 198;
        shImg.data[o + 3] = a;
      }
      const trimmed = trimTransparent(shImg);
      if (trimmed) {
        padAlphaEdges(trimmed.image, 2, 8);
        out.push({
          id: 'hair_shadow_on_face',
          name: 'Hair Shadow on Face',
          nameZh: '刘海脸部投影',
          group: 'face',
          head: true,
          depth: (face.depth ?? 0.5) + 0.02,
          clippingId: 'face',
          blendMode: 'multiply',
          parentId: 'face',
          image: trimmed.image,
          x: fx0 + trimmed.dx,
          y: fy0 + trimmed.dy,
          z: Number((face.z + 0.15).toFixed(2)),
        });
        addedIds.push('hair_shadow_on_face');
      }
    }
  }

  // 3. Soft chin cast shadow on neck / body (`blendMode: 'multiply'`)
  const neckTarget = byId.get('neck') ?? byId.get('body');
  if (chinShadow && face && neckTarget && !byId.has('chin_shadow_on_neck')) {
    const nw = neckTarget.image.width;
    const nh = neckTarget.image.height;
    const nx0 = Math.round(neckTarget.x);
    const ny0 = Math.round(neckTarget.y);
    const fx0 = Math.round(face.x);
    const fy0 = Math.round(face.y);
    const fw = face.image.width;
    const fh = face.image.height;
    const dropY = Math.max(4, Math.round(layout.face.h * 0.06));
    const mask = new Uint8Array(nw * nh);
    let hits = 0;
    for (let y = 0; y < nh; y++) {
      const gy = ny0 + y - dropY;
      const fy = gy - fy0;
      if (fy < 0 || fy >= fh) continue;
      for (let x = 0; x < nw; x++) {
        if (neckTarget.image.data[(y * nw + x) * 4 + 3] < 32) continue;
        const fx = nx0 + x - fx0;
        if (fx < 0 || fx >= fw) continue;
        const fa = face.image.data[(fy * fw + fx) * 4 + 3];
        if (fa > 24) {
          mask[y * nw + x] = fa;
          hits++;
        }
      }
    }
    if (hits >= 16) {
      const blurred = blurAlpha(mask, nw, nh, Math.max(2, Math.round(layout.face.w * 0.018)));
      const shImg = createImage(nw, nh);
      for (let i = 0; i < nw * nh; i++) {
        const a = Math.round(blurred[i] * 0.28);
        if (a < 4) continue;
        const o = i * 4;
        shImg.data[o] = 178;
        shImg.data[o + 1] = 148;
        shImg.data[o + 2] = 165;
        shImg.data[o + 3] = a;
      }
      const trimmed = trimTransparent(shImg);
      if (trimmed) {
        padAlphaEdges(trimmed.image, 2, 8);
        out.push({
          id: 'chin_shadow_on_neck',
          name: 'Chin Shadow on Neck',
          nameZh: '下巴脖影',
          group: 'body',
          head: false,
          depth: (neckTarget.depth ?? 0) + 0.02,
          clippingId: neckTarget.id,
          blendMode: 'multiply',
          parentId: neckTarget.id,
          image: trimmed.image,
          x: nx0 + trimmed.dx,
          y: ny0 + trimmed.dy,
          z: Number((neckTarget.z + 0.1).toFixed(2)),
        });
        addedIds.push('chin_shadow_on_neck');
      }
    }
  }

  return { parts: out, addedIds };
}

/**
 * End-to-end Phase 2 Hybrid Backbone Pipeline:
 * Takes a multi-layer backbone PSD (e.g. See-through V3) + original high-res `source` illustration and executes:
 *  1. PSD parse & semantic Live2D part assembly (`readPsd` + `assemblePsdLayers`)
 *  2. Letterbox un-padding & premultiplied upscale to full `source` resolution (`rescaleBackbonePartsToSource`)
 *  3. Recursive hair subdivision (`front_hair` -> bangs + `hair_side_l/r`, long `back_hair` -> `back_hair_low`)
 *  4. Residual accessory extraction (`source - backbone` geodesic opening -> 100% lossless recovery of dropped ornaments)
 *  5. Global Occlusion DAG solver (`solveOcclusionDag`)
 *  6. Pixel-Preserving Source Restoration (`restoreVisibleSourcePixels`) on visible backbone areas + tone matching
 *  7. Procedural Category-C lighting & clipping layers (`eye_*_highlight`, `hair_shadow_on_face`, `chin_shadow_on_neck`)
 *  8. Static Composite Auto-QA (`evaluateCompositeQA`)
 */
/** Picks the natural kept parent layer onto which a user-skipped optional part should be folded without leaving a hole. */
function skippedPartParentId(id: string, kept: ReadonlySet<string>): string | null {
  const k = id.toLowerCase();
  if (/^(headwear|hair_ornament|ahoge|hair_side_[lr])$/i.test(k)) {
    if (kept.has('front_hair')) return 'front_hair';
    if (kept.has('back_hair')) return 'back_hair';
  }
  if (/^(cat_ear_[lr]|hair_tip_[lr]|back_hair_low)$/i.test(k)) {
    if (kept.has('back_hair')) return 'back_hair';
    if (kept.has('front_hair')) return 'front_hair';
  }
  if (k === 'waist_ornament') {
    if (kept.has('skirt')) return 'skirt';
    if (kept.has('body')) return 'body';
  }
  if (/^(neck|collar|jacket_torso|arm_[lr]|skirt|leg_[lr]|chest_bow|tail)$/i.test(k)) {
    if (kept.has('body')) return 'body';
  }
  return null;
}

/** Composites a list of parts in strict ascending Z order into one trimmed image, preserving original occlusion. */
function compositeGroupInZOrder(group: Part[], keepParent: Part): Part {
  const ordered = [...group].sort((a, b) => a.z - b.z);
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of ordered) {
    const px = Math.round(p.x);
    const py = Math.round(p.y);
    if (px < x0) x0 = px;
    if (py < y0) y0 = py;
    if (px + p.image.width > x1) x1 = px + p.image.width;
    if (py + p.image.height > y1) y1 = py + p.image.height;
  }
  const w = Math.max(1, x1 - x0);
  const h = Math.max(1, y1 - y0);
  const out = createImage(w, h);
  const od = out.data;

  for (const p of ordered) {
    const ox = Math.round(p.x) - x0;
    const oy = Math.round(p.y) - y0;
    const pw = p.image.width;
    const ph = p.image.height;
    const pd = p.image.data;
    const mode = p.blendMode ?? 'normal';
    for (let y = 0; y < ph; y++) {
      const dy = oy + y;
      const srcRow = y * pw;
      const dstRow = dy * w;
      for (let x = 0; x < pw; x++) {
        const si = (srcRow + x) * 4;
        const sa = pd[si + 3] / 255;
        if (sa <= 0) continue;
        const di = (dstRow + ox + x) * 4;
        const da = od[di + 3] / 255;
        const outA = sa + da * (1 - sa);
        if (outA <= 0) continue;
        let sr = pd[si];
        let sg = pd[si + 1];
        let sb = pd[si + 2];
        if (da > 0 && mode === 'multiply') {
          sr = (sr * od[di]) / 255;
          sg = (sg * od[di + 1]) / 255;
          sb = (sb * od[di + 2]) / 255;
        } else if (da > 0 && mode === 'add') {
          sr = Math.min(255, sr + od[di]);
          sg = Math.min(255, sg + od[di + 1]);
          sb = Math.min(255, sb + od[di + 2]);
        }
        od[di] = Math.round((sr * sa + od[di] * da * (1 - sa)) / outA);
        od[di + 1] = Math.round((sg * sa + od[di + 1] * da * (1 - sa)) / outA);
        od[di + 2] = Math.round((sb * sa + od[di + 2] * da * (1 - sa)) / outA);
        od[di + 3] = Math.round(outA * 255);
      }
    }
  }

  const trimmed = trimTransparent(out);
  if (!trimmed) return keepParent;
  padAlphaEdges(trimmed.image, 2, 16);
  return {
    ...keepParent,
    image: trimmed.image,
    x: x0 + trimmed.dx,
    y: y0 + trimmed.dy,
  };
}

/** Folds any user-skipped optional parts seamlessly back into their parent layer in true Z order so no pixels or occlusion are lost. */
export function foldSkippedParts(parts: Part[], skipParts?: ReadonlySet<string>): Part[] {
  if (!skipParts || skipParts.size === 0) return parts;
  const skipLc = new Set([...skipParts].map((s) => s.toLowerCase()));
  const kept = new Set(parts.filter((p) => !skipLc.has(p.id.toLowerCase())).map((p) => p.id));
  const byParent = new Map<string, Part[]>();
  const remapped = new Map<string, string>();

  for (const p of parts) {
    if (!skipLc.has(p.id.toLowerCase())) continue;
    const parentId = skippedPartParentId(p.id, kept);
    if (!parentId || parentId === p.id) continue;
    const list = byParent.get(parentId) ?? [];
    list.push(p);
    byParent.set(parentId, list);
    remapped.set(p.id, parentId);
  }
  if (remapped.size === 0) return parts;

  const out: Part[] = [];
  for (const p of parts) {
    if (remapped.has(p.id)) continue;
    const foldedChildren = byParent.get(p.id);
    let next = foldedChildren ? compositeGroupInZOrder([p, ...foldedChildren], p) : p;
    if (next.clippingId && remapped.has(next.clippingId)) {
      const target = remapped.get(next.clippingId)!;
      next = target === next.id ? { ...next, clippingId: undefined } : { ...next, clippingId: target };
    }
    if (next.parentId && remapped.has(next.parentId)) {
      const target = remapped.get(next.parentId)!;
      next = target === next.id ? { ...next, parentId: undefined } : { ...next, parentId: target };
    }
    out.push(next);
  }
  return out;
}

const SKIP_SEAM_HEAL_RE = /^(eye_|brow_|mouth|nose)/i;

/**
 * Seals 0-overlap internal seams and 1–4px hairline cracks between abutting structural backbone layers
 * (for example when See-through V3 cuts across bare thighs/stockings along a skirt shadow edge into
 * `body` + `leg_l`/`leg_r` or `leg_l` + `footwear` with zero overlap).
 *
 * - Never expands the character's outer silhouette against the background (strictly requires foreground
 *   coverage on opposite sides of any bridged crack, or an abutting higher-Z foreground layer).
 * - Bridges rest-pose alpha dips (`compAlpha < 0.96`) on the lower-Z part to full opacity using `source` RGB.
 * - Adds a feathered 2–4px underlap lip on the lower-Z layer strictly behind the higher-Z neighbor using
 *   the lower-Z layer's own boundary RGB (never borrowing the higher-Z layer's color), preventing 1–3px
 *   cracks during Live2D breathing and sway.
 * - Neutralizes dark anti-aliased fringes on the higher-Z layer's internal cut edge.
 */
export function healBackboneLayerSeams(
  parts: Part[],
  source: RawImage,
  opts: SeamHealOptions = {},
): { parts: Part[]; healedPixels: number } {
  const { width: sw, height: sh, data: sd } = source;
  const total = sw * sh;
  if (total === 0 || parts.length < 2) return { parts, healedPixels: 0 };

  const eligible = parts
    .map((part, partIdx) => ({ part, partIdx }))
    .filter(
      ({ part }) =>
        !isDynamicVariantId(part.id) &&
        !part.clippingId &&
        (!part.blendMode || part.blendMode === 'normal') &&
        !SKIP_SEAM_HEAL_RE.test(part.id),
    )
    .sort((a, b) => a.part.z - b.part.z || a.partIdx - b.partIdx);

  if (eligible.length < 2) return { parts, healedPixels: 0 };

  const fgData = opts.foreground ? opts.foreground.data : extractForeground(source);
  const fgW = opts.foreground ? opts.foreground.width : sw;
  const fgH = opts.foreground ? opts.foreground.height : sh;
  const fgScaleX = fgW / Math.max(1, sw);
  const fgScaleY = fgH / Math.max(1, sh);
  const isFg = (x: number, y: number): boolean => {
    const fx = Math.min(fgW - 1, Math.max(0, Math.floor(x * fgScaleX)));
    const fy = Math.min(fgH - 1, Math.max(0, Math.floor(y * fgScaleY)));
    return fgData[fy * fgW + fx] > 0;
  };

  // Rasterize bottom-to-top structural coverage and top-2 layer ownership
  const compAlpha = new Float32Array(total);
  const topRank = new Int16Array(total).fill(-1);
  const secondRank = new Int16Array(total).fill(-1);
  const anyRank = new Int16Array(total).fill(-1);

  for (let rank = 0; rank < eligible.length; rank++) {
    const p = eligible[rank].part;
    const ox = Math.round(p.x);
    const oy = Math.round(p.y);
    const { width: lw, height: lh, data: ld } = p.image;
    const y0 = Math.max(0, -oy);
    const y1 = Math.min(lh, sh - oy);
    const x0 = Math.max(0, -ox);
    const x1 = Math.min(lw, sw - ox);
    for (let y = y0; y < y1; y++) {
      const sRow = (oy + y) * sw;
      const lRow = y * lw;
      for (let x = x0; x < x1; x++) {
        const a = ld[(lRow + x) * 4 + 3];
        if (a < 12) continue;
        const idx = sRow + ox + x;
        const af = a / 255;
        compAlpha[idx] = af + compAlpha[idx] * (1 - af);
        anyRank[idx] = rank;
        if (a >= 64) {
          if (topRank[idx] >= 0) secondRank[idx] = topRank[idx];
          topRank[idx] = rank;
        }
      }
    }
  }

  const minDim = Math.min(sw, sh);
  const crackR = opts.crackRadius ?? Math.max(3, Math.min(5, Math.round(minDim * 0.0025)));
  const underlap = opts.underlapPx ?? Math.max(2, Math.min(4, Math.round(minDim * 0.002)));

  // Per-pixel seal target buffers (one lower-Z recipient per pixel)
  const sealRank = new Int16Array(total).fill(-1);
  const sealAlpha = new Uint8Array(total);
  const sealRGB = new Uint8Array(total * 3);
  const defringeRank = new Int16Array(total).fill(-1);

  const samplePartRgb = (rank: number, gx: number, gy: number): [number, number, number] => {
    const p = eligible[rank].part;
    const lx = gx - Math.round(p.x);
    const ly = gy - Math.round(p.y);
    if (lx >= 0 && lx < p.image.width && ly >= 0 && ly < p.image.height) {
      const o = (ly * p.image.width + lx) * 4;
      if (p.image.data[o + 3] >= 64) {
        return [p.image.data[o], p.image.data[o + 1], p.image.data[o + 2]];
      }
    }
    const so = (gy * sw + gx) * 4;
    return [sd[so], sd[so + 1], sd[so + 2]];
  };

  const recordSeal = (idx: number, rank: number, alpha: number, r: number, g: number, b: number) => {
    if (alpha <= sealAlpha[idx]) return;
    sealRank[idx] = rank;
    sealAlpha[idx] = alpha;
    const o3 = idx * 3;
    sealRGB[o3] = r;
    sealRGB[o3 + 1] = g;
    sealRGB[o3 + 2] = b;
  };

  const AXES: readonly [number, number][] = [
    [1, 0],
    [0, 1],
    [1, 1],
    [1, -1],
  ];

  // Pass 1A: Detect and seal visible internal hairline cracks (compAlpha < 0.96 surrounded on opposite sides by foreground parts)
  for (let y = 1; y < sh - 1; y++) {
    const row = y * sw;
    for (let x = 1; x < sw - 1; x++) {
      const idx = row + x;
      if (compAlpha[idx] >= 0.96) continue;
      const so = idx * 4;
      if (sd[so + 3] < 200 || !isFg(x, y)) continue;

      let bestLo = -1;
      let bestHi = -1;
      let bestInterLayer = false;
      let bestSpan = 999;
      let bestDx = 0;
      let bestDy = 0;
      let bestLoX = x;
      let bestLoY = y;

      for (const [dx, dy] of AXES) {
        let negRank = -1;
        let negDist = 0;
        let negX = x;
        let negY = y;
        for (let d = 1; d <= crackR; d++) {
          const nx = x - dx * d;
          const ny = y - dy * d;
          if (nx < 0 || nx >= sw || ny < 0 || ny >= sh) break;
          const nIdx = ny * sw + nx;
          if (sd[nIdx * 4 + 3] < 180 || !isFg(nx, ny)) break;
          if (compAlpha[nIdx] >= 0.88 && topRank[nIdx] >= 0) {
            negRank = topRank[nIdx];
            negDist = d;
            negX = nx;
            negY = ny;
            break;
          }
        }
        if (negRank < 0) continue;

        let posRank = -1;
        let posDist = 0;
        let posX = x;
        let posY = y;
        for (let d = 1; d <= crackR; d++) {
          const px = x + dx * d;
          const py = y + dy * d;
          if (px < 0 || px >= sw || py < 0 || py >= sh) break;
          const pIdx = py * sw + px;
          if (sd[pIdx * 4 + 3] < 180 || !isFg(px, py)) break;
          if (compAlpha[pIdx] >= 0.88 && topRank[pIdx] >= 0) {
            posRank = topRank[pIdx];
            posDist = d;
            posX = px;
            posY = py;
            break;
          }
        }
        if (posRank < 0) continue;

        const interLayer = negRank !== posRank;
        const span = negDist + posDist;
        if ((interLayer && !bestInterLayer) || (interLayer === bestInterLayer && span < bestSpan)) {
          bestInterLayer = interLayer;
          bestSpan = span;
          if (negRank <= posRank) {
            bestLo = negRank;
            bestHi = posRank;
            bestDx = dx;
            bestDy = dy;
            bestLoX = negX;
            bestLoY = negY;
          } else {
            bestLo = posRank;
            bestHi = negRank;
            bestDx = -dx;
            bestDy = -dy;
            bestLoX = posX;
            bestLoY = posY;
          }
        }
      }

      if (bestLo < 0) continue;
      recordSeal(idx, bestLo, 255, sd[so], sd[so + 1], sd[so + 2]);
      if (bestHi !== bestLo && anyRank[idx] === bestHi) {
        defringeRank[idx] = bestHi;
      }

      // Also push a feathered underlap lip on `bestLo` strictly under `bestHi` so motion never re-opens the crack
      if (bestHi !== bestLo && underlap > 0) {
        const [lr, lg, lb] = samplePartRgb(bestLo, bestLoX, bestLoY);
        for (let s = 1; s <= underlap; s++) {
          const ux = x + bestDx * s;
          const uy = y + bestDy * s;
          if (ux < 0 || ux >= sw || uy < 0 || uy >= sh) break;
          const uIdx = uy * sw + ux;
          if (sd[uIdx * 4 + 3] < 180 || !isFg(ux, uy)) break;
          if (topRank[uIdx] !== bestHi) break;
          const targetA = Math.round(255 * (1 - (s - 1) / (underlap + 0.5)));
          recordSeal(uIdx, bestLo, targetA, lr, lg, lb);
        }
      }
    }
  }

  // Pass 1B: Proactive feathered underlap on 0-overlap abutting structural boundaries (prevents motion cracks)
  const NEIGHBORS: readonly [number, number][] = [
    [1, 0],
    [0, 1],
  ];
  if (underlap > 0) {
    for (let y = 0; y < sh - 1; y++) {
      const row = y * sw;
      for (let x = 0; x < sw - 1; x++) {
        const idx = row + x;
        const rA = topRank[idx];
        if (rA < 0 || secondRank[idx] >= 0) continue;
        for (const [dx, dy] of NEIGHBORS) {
          const nx = x + dx;
          const ny = y + dy;
          const nIdx = ny * sw + nx;
          const rB = topRank[nIdx];
          if (rB < 0 || rB === rA || secondRank[nIdx] >= 0) continue;

          const lo = rA < rB ? rA : rB;
          const hi = rA < rB ? rB : rA;
          const loX = rA < rB ? x : nx;
          const loY = rA < rB ? y : ny;
          const hiX = rA < rB ? nx : x;
          const hiY = rA < rB ? ny : y;
          const stepX = hiX - loX;
          const stepY = hiY - loY;

          if (!isFg(loX, loY) || !isFg(hiX, hiY)) continue;
          const [lr, lg, lb] = samplePartRgb(lo, loX, loY);

          for (let s = 0; s < underlap; s++) {
            const ux = hiX + stepX * s;
            const uy = hiY + stepY * s;
            if (ux < 0 || ux >= sw || uy < 0 || uy >= sh) break;
            const uIdx = uy * sw + ux;
            if (sd[uIdx * 4 + 3] < 180 || !isFg(ux, uy)) break;
            if (topRank[uIdx] !== hi) break;
            const targetA = s === 0 ? 255 : Math.round(255 * (1 - s / (underlap + 0.5)));
            recordSeal(uIdx, lo, targetA, lr, lg, lb);
          }

          // Neutralize any dark fringe on `hi`'s boundary pixel sitting on the seam
          if (defringeRank[hiY * sw + hiX] < 0) {
            defringeRank[hiY * sw + hiX] = hi;
          }
        }
      }
    }
  }

  // Group writes by eligible rank
  const sealBounds = new Map<number, { count: number; maxX: number; maxY: number; minX: number; minY: number }>();
  const defringeCounts = new Map<number, number>();
  for (let i = 0; i < total; i++) {
    const r = sealRank[i];
    if (r >= 0) {
      const x = i % sw;
      const y = (i / sw) | 0;
      const b = sealBounds.get(r);
      if (b) {
        b.count++;
        if (x < b.minX) b.minX = x;
        if (x > b.maxX) b.maxX = x;
        if (y < b.minY) b.minY = y;
        if (y > b.maxY) b.maxY = y;
      } else {
        sealBounds.set(r, { count: 1, maxX: x, maxY: y, minX: x, minY: y });
      }
    }
    const dr = defringeRank[i];
    if (dr >= 0) defringeCounts.set(dr, (defringeCounts.get(dr) ?? 0) + 1);
  }

  if (sealBounds.size === 0 && defringeCounts.size === 0) {
    return { parts, healedPixels: 0 };
  }

  const nextParts = [...parts];
  let healedPixels = 0;

  // Apply lower-Z seam seals & underlaps
  for (const [rank, b] of sealBounds.entries()) {
    const { part, partIdx } = eligible[rank];
    const ox = Math.round(part.x);
    const oy = Math.round(part.y);
    const x0 = Math.min(ox, b.minX);
    const y0 = Math.min(oy, b.minY);
    const x1 = Math.max(ox + part.image.width, b.maxX + 1);
    const y1 = Math.max(oy + part.image.height, b.maxY + 1);
    const nw = x1 - x0;
    const nh = y1 - y0;

    const canvas = createImage(nw, nh);
    const dxCopy = ox - x0;
    const dyCopy = oy - y0;
    for (let y = 0; y < part.image.height; y++) {
      const srcOff = y * part.image.width * 4;
      const dstOff = ((y + dyCopy) * nw + dxCopy) * 4;
      canvas.data.set(part.image.data.subarray(srcOff, srcOff + part.image.width * 4), dstOff);
    }

    for (let y = b.minY; y <= b.maxY; y++) {
      const sRow = y * sw;
      const dRow = (y - y0) * nw;
      for (let x = b.minX; x <= b.maxX; x++) {
        const sIdx = sRow + x;
        if (sealRank[sIdx] !== rank) continue;
        const targetA = sealAlpha[sIdx];
        const doff = (dRow + (x - x0)) * 4;
        const curA = canvas.data[doff + 3];
        if (targetA <= curA) continue;
        const o3 = sIdx * 3;
        if (curA < 16) {
          canvas.data[doff] = sealRGB[o3];
          canvas.data[doff + 1] = sealRGB[o3 + 1];
          canvas.data[doff + 2] = sealRGB[o3 + 2];
          canvas.data[doff + 3] = targetA;
        } else {
          // Smoothly blend existing semi-transparent border pixels toward the sealed RGB
          const wNew = (targetA - curA) / Math.max(1, targetA);
          canvas.data[doff] = Math.round(canvas.data[doff] * (1 - wNew) + sealRGB[o3] * wNew);
          canvas.data[doff + 1] = Math.round(canvas.data[doff + 1] * (1 - wNew) + sealRGB[o3 + 1] * wNew);
          canvas.data[doff + 2] = Math.round(canvas.data[doff + 2] * (1 - wNew) + sealRGB[o3 + 2] * wNew);
          canvas.data[doff + 3] = targetA;
        }
        healedPixels++;
      }
    }

    const trimmed = trimTransparent(canvas);
    if (trimmed) {
      padAlphaEdges(trimmed.image, 4, 16);
      nextParts[partIdx] = {
        ...part,
        image: trimmed.image,
        x: x0 + trimmed.dx,
        y: y0 + trimmed.dy,
      };
    }
  }

  // Apply subtle RGB defringe on higher-Z internal cut edges that were darkened against transparency
  for (const rank of defringeCounts.keys()) {
    const { partIdx } = eligible[rank];
    const part = nextParts[partIdx];
    const ox = Math.round(part.x);
    const oy = Math.round(part.y);
    const { width: lw, height: lh, data: ld } = part.image;
    let touched = false;
    for (let y = 0; y < lh; y++) {
      const gy = oy + y;
      if (gy < 0 || gy >= sh) continue;
      const sRow = gy * sw;
      const lRow = y * lw;
      for (let x = 0; x < lw; x++) {
        const gx = ox + x;
        if (gx < 0 || gx >= sw) continue;
        const sIdx = sRow + gx;
        if (defringeRank[sIdx] !== rank) continue;
        const lo = (lRow + x) * 4;
        const la = ld[lo + 3];
        if (la < 16 || la >= 230) continue;
        const so = sIdx * 4;
        // Only lift edges that are noticeably darker than the original foreground pixel
        const darken = (sd[so] - ld[lo]) + (sd[so + 1] - ld[lo + 1]) + (sd[so + 2] - ld[lo + 2]);
        if (darken > 36) {
          ld[lo] = sd[so];
          ld[lo + 1] = sd[so + 1];
          ld[lo + 2] = sd[so + 2];
          touched = true;
          healedPixels++;
        }
      }
    }
    if (touched) padAlphaEdges(part.image, 4, 16);
  }

  return { parts: nextParts, healedPixels };
}

export function assembleHybridBackbone(
  source: RawImage,
  psdBytes: Uint8Array,
  opts: HybridBackboneOptions = {},
): HybridBackboneResult {
  const doc = readPsd(psdBytes);
  const base = assemblePsdLayers(doc, opts.sidecar);
  const sourceCanvas = { width: source.width, height: source.height };

  // 1. Align & upscale backbone layers cleanly onto full source canvas
  const rescaled = rescaleBackbonePartsToSource(base.parts, base.layout, base.canvas, sourceCanvas);
  const backbonePartCount = rescaled.parts.length;
  let parts = foldSkippedParts(rescaled.parts, opts.skipParts);
  const layout = rescaled.layout;

  // 2. Recursive hair subdivision (front_hair -> bangs + side hair; long back_hair -> upper + lower tips)
  const subdividedHairParts: string[] = [];
  if (opts.subdivideHair !== false) {
    const skip = opts.skipParts;
    const hairOpts: HairSubdivideOptions = {
      ...(opts.subdivideHair ?? {}),
      ...(skip?.has('hair_side_l') && skip?.has('hair_side_r') ? { splitSideHair: false } : {}),
      ...(skip?.has('hair_tip_l') && skip?.has('hair_tip_r') ? { splitBackTips: false } : {}),
    };
    const sub = subdivideHairLayers(parts, layout, hairOpts);
    parts = sub.parts;
    subdividedHairParts.push(...sub.addedIds);
  }

  // 3. Residual accessory extraction (recovers dropped bows, moons, earrings, charms at full source resolution)
  const fgData = opts.foreground ? opts.foreground.data : extractForeground(source);
  const foreground: SourceForegroundMask = opts.foreground ?? { data: fgData, width: source.width, height: source.height };
  const residualIds = new Set<string>();
  const residualAccessoryParts: string[] = [];
  if (opts.residual !== false) {
    const extracted = extractResidualAccessories(source, parts, layout, {
      ...(opts.residual ?? {}),
      foreground,
    });
    for (const acc of extracted) {
      residualIds.add(acc.id);
      residualAccessoryParts.push(acc.id);
      parts.push(acc);
    }
  }

  // 3.5. Align open-eye eyeballs with lashes/iris, guarantee visible aligned irises, and drop opaque highlight blankets
  parts = alignEyeScleraToPeers(parts, source).parts;
  parts = ensureEyeIrisesInSclera(parts, source).parts;
  parts = sanitizeEyeHighlightsInSclera(parts).parts;

  // 4. Global Occlusion DAG + 5. Lossless Visible Source Pixel Restoration
  const layerInputs: RestoreLayerInput[] = parts.map((p) => ({
    id: p.id,
    image: p.image,
    x: p.x,
    y: p.y,
    z: p.z,
    restore: !residualIds.has(p.id),
    ...(p.clippingId ? { clippingId: p.clippingId } : {}),
    ...(p.blendMode ? { blendMode: p.blendMode } : {}),
  }));

  let dagChanged: string[] = [];
  if (opts.solveDag !== false) {
    const dag = solveOcclusionDag(layerInputs, source);
    dagChanged = Object.keys(dag.changed);
    for (let i = 0; i < parts.length; i++) parts[i] = { ...parts[i], z: layerInputs[i].z };
  }

  // 4.25. Enforce anatomical neck order (back_hair* < neck < face) and recover missing/dropped neck skin from source
  parts = sanitizeNeckLayerOrder(parts, layout).parts;
  parts = recoverMissingNeckFromSource(parts, layout, source, { foreground }).parts;

  // 4.5. Seal 0-overlap internal seams & hairline cracks (e.g. thigh cut between body/legwear) before source restoration
  let seamsHealedPixels = 0;
  if (opts.healSeams !== false) {
    const healed = healBackboneLayerSeams(parts, source, {
      ...(opts.healSeams ?? {}),
      foreground,
    });
    parts = healed.parts;
    seamsHealedPixels = healed.healedPixels;
  }

  let restoredPixels = 0;
  if (opts.restoreSource !== false) {
    const restoreInputs: RestoreLayerInput[] = parts.map((p) => ({
      id: p.id,
      image: p.image,
      x: p.x,
      y: p.y,
      z: p.z,
      restore: !residualIds.has(p.id),
      ...(p.clippingId ? { clippingId: p.clippingId } : {}),
      ...(p.blendMode ? { blendMode: p.blendMode } : {}),
    }));
    const restoreStats = restoreVisibleSourcePixels(restoreInputs, source, { foreground });
    restoredPixels = restoreStats.restoredPixels;
  }

  // 5.5. Carve duplicate limbs left on body/skirt, extend neck/arms/shoulders/legs/hair roots so motion never opens cracks or double limbs
  parts = carveDuplicateLimbsFromBody(parts, layout).parts;
  parts = extendNeckUnderFace(parts, layout).parts;
  parts = extendArmUnderBody(parts, layout).parts;
  parts = extendShoulderCapUnderTorso(parts, layout).parts;
  parts = extendLegUnderSkirt(parts, layout).parts;
  parts = separateBackSkirt(parts, layout, { source }).parts;
  parts = extendHairRootsUnderParent(parts, layout).parts;

  // 6. Procedural commercial lighting & clipping layers (derived AFTER lossless restoration so eye highlights are crisp)
  const proceduralParts: string[] = [];
  if (opts.procedural !== false) {
    const proc = deriveProceduralLayers(parts, layout, source, opts.procedural ?? {});
    parts = proc.parts;
    proceduralParts.push(...proc.addedIds);
  }

  // 7. Stage 2 commercial recursive subdivision (eyes, continuous layered mouth, articulated arms, multi-strand hair, expression FX)
  let commercial: CommercialStage2Stats | undefined;
  if (opts.commercial !== false) {
    const stage2 = applyCommercialStage2(parts, layout, source, opts.commercial ?? {});
    parts = stage2.parts;
    commercial = stage2.stats;
    subdividedHairParts.push(...stage2.stats.hairParts);
    proceduralParts.push(...stage2.stats.fxParts);
  }

  // 7.5. Ensure articulated forearms/hands that visibly occlude body/skirt in source sit above them
  parts = promoteOccludingArmSegments(parts, source).parts;

  // 7.6. Closed-loop Production QA auto-heal (decontaminates rim halos, seals remaining joint seams & verifies iris containment)
  parts = autoHealProductionQA(decontaminatePartsEdges(parts).parts, layout, sourceCanvas, { maxPasses: 1, source }).parts;

  // 8. Static composite Auto-QA (evaluated on the final rest-pose layer stack)
  const qaInputs: RestoreLayerInput[] = parts.map((p) => ({
    id: p.id,
    image: p.image,
    x: p.x,
    y: p.y,
    z: p.z,
    ...(p.clippingId ? { clippingId: p.clippingId } : {}),
    ...(p.blendMode ? { blendMode: p.blendMode } : {}),
  }));
  const qa = evaluateCompositeQA(qaInputs, source, { foreground });

  return {
    parts,
    canvas: sourceCanvas,
    layout,
    qa,
    stats: {
      backbonePartCount,
      subdividedHairParts,
      residualAccessoryParts,
      proceduralParts,
      ...(commercial ? { commercial } : {}),
      totalPartCount: parts.length,
      restoredPixels,
      seamsHealedPixels,
      dagChanged,
    },
    warnings: base.warnings,
  };
}
