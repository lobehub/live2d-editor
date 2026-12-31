import type { Box, Layout, Part, RawImage } from './types.ts';
import { analyzeArmChestSeam, isDynamicVariantId, padAlphaEdges, type CompositeQAReport } from './splitRefine.ts';

export interface EdgeDecontaminateOptions {
  /** Minimum alpha (inclusive) treated as opaque interior foreground color (default 235). */
  opaqueAlpha?: number;
  /** Minimum alpha (inclusive) of semi-transparent rim pixels to inspect (default 8). */
  minRimAlpha?: number;
  /** Number of neighbor propagation rings from opaque interior into rim pixels (default 4). */
  rings?: number;
  /** Minimum mean per-channel RGB difference from interior before decontaminating (default 14). */
  minDiff?: number;
  /** When true, skips soft-glow / translucent layers like blush, highlights, shadows and FX (default true). */
  respectSoftLayers?: boolean;
}

export interface EdgeHaloStats {
  /** Number of semi-transparent rim pixels adjacent to opaque interior. */
  rimPixels: number;
  /** Rim pixels flagged as bright/white or dark premultiplication halo. */
  haloPixels: number;
  /** Fraction of rim pixels with detectable backdrop halo [0..1]. */
  haloRatio: number;
  /** Mean per-channel RGB deviation across all rim pixels [0..255]. */
  meanRimDelta: number;
}

export interface EdgeDecontaminateResult {
  image: RawImage;
  cleanedPixels: number;
  before: EdgeHaloStats;
  after: EdgeHaloStats;
}

export type ProductionGrade = 'S' | 'A' | 'B' | 'C';

export type ProductionIssueSeverity = 'error' | 'warn' | 'info';

export type ProductionIssueCode =
  | 'edge_halo'
  | 'neck_seam_gap'
  | 'hair_root_gap'
  | 'arm_shoulder_gap'
  | 'leg_skirt_gap'
  | 'eye_iris_uncontained'
  | 'missing_facial_parts'
  | 'missing_expression_variants'
  | 'low_layer_modularity'
  | 'empty_layer'
  | 'low_static_fidelity';

export interface ProductionIssue {
  code: ProductionIssueCode;
  severity: ProductionIssueSeverity;
  partIds: string[];
  metric?: number;
  fixAction?: 'auto_heal' | 'decontaminate' | 'paint' | 'redraw' | 'resplit';
  /** True when deterministic pixel/seam auto-healing can address this issue with zero AI cost. */
  autoHealable?: boolean;
}

export interface ProductionQAScores {
  /** Semi-transparent rim cleanliness (0..100). */
  edgePurity: number;
  /** Chin/neck, hair root, shoulder/arm, skirt/leg & eye sclera overlap safety under motion (0..100). */
  seamSafety: number;
  /** Presence of clean separated face, eyes, brows, mouth & dynamic variants (0..100). */
  facialReadiness: number;
  /** Modular hair/limb/skirt separation & zero empty/degenerate layers (0..100). */
  structure: number;
  /** Static reconstruction PSNR/IoU or clean coverage score (0..100). */
  fidelity: number;
}

export interface ProductionQAReport {
  grade: ProductionGrade;
  overall: number;
  scores: ProductionQAScores;
  layerCount: number;
  dynamicVariantCount: number;
  edgeHaloRatio: number;
  haloFlaggedLayers: string[];
  issues: ProductionIssue[];
  passed: boolean;
}

const SOFT_TRANSLUCENT_RE = /(?:^|_)(?:blush|highlight|shadow|glow|tear|sweat|sparkle|heart|anger|gloom|fx)(?:_|$)/i;

/** Returns true for layers whose soft translucent gradients are artistic rather than opaque-cut edges. */
export function isSoftTranslucentPart(part: Pick<Part, 'id' | 'blendMode'>): boolean {
  if (part.blendMode && part.blendMode !== 'normal') return true;
  return SOFT_TRANSLUCENT_RE.test(part.id);
}

interface InteriorField {
  known: Uint8Array;
  r: Uint8Array;
  g: Uint8Array;
  b: Uint8Array;
}

/** Propagates opaque interior RGB outward by `rings` pixels so every rim pixel knows its true foreground color. */
function buildInteriorColorField(img: RawImage, opaqueAlpha: number, rings: number): InteriorField {
  const { width: w, height: h, data } = img;
  const total = w * h;
  const known = new Uint8Array(total);
  const r = new Uint8Array(total);
  const g = new Uint8Array(total);
  const b = new Uint8Array(total);

  for (let i = 0; i < total; i++) {
    const o = i * 4;
    if (data[o + 3] >= opaqueAlpha) {
      known[i] = 1;
      r[i] = data[o];
      g[i] = data[o + 1];
      b[i] = data[o + 2];
    }
  }

  for (let pass = 0; pass < rings; pass++) {
    const nextKnown = new Uint8Array(known);
    let changed = false;
    for (let y = 0; y < h; y++) {
      const y0 = y > 0 ? y - 1 : 0;
      const y1 = y < h - 1 ? y + 1 : h - 1;
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (known[idx]) continue;
        // Only propagate into pixels that actually have some alpha (avoid walking across empty space)
        if (data[idx * 4 + 3] === 0 && pass > 0) continue;
        const x0 = x > 0 ? x - 1 : 0;
        const x1 = x < w - 1 ? x + 1 : w - 1;
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let cnt = 0;
        for (let yy = y0; yy <= y1; yy++) {
          const row = yy * w;
          for (let xx = x0; xx <= x1; xx++) {
            const q = row + xx;
            if (!known[q]) continue;
            sr += r[q];
            sg += g[q];
            sb += b[q];
            cnt++;
          }
        }
        if (cnt > 0) {
          r[idx] = Math.round(sr / cnt);
          g[idx] = Math.round(sg / cnt);
          b[idx] = Math.round(sb / cnt);
          nextKnown[idx] = 1;
          changed = true;
        }
      }
    }
    if (!changed) break;
    known.set(nextKnown);
  }

  return { b, g, known, r };
}

const lumaOf = (r: number, g: number, b: number): number => 0.299 * r + 0.587 * g + 0.114 * b;

function isBackdropHaloPixel(
  obsR: number,
  obsG: number,
  obsB: number,
  alpha: number,
  fgR: number,
  fgG: number,
  fgB: number,
  minDiff: number,
): boolean {
  const meanDiff = (Math.abs(obsR - fgR) + Math.abs(obsG - fgG) + Math.abs(obsB - fgB)) / 3;
  if (meanDiff < minDiff) return false;

  const a = alpha / 255;
  const invA = 1 - a;
  const obsLuma = lumaOf(obsR, obsG, obsB);
  const fgLuma = lumaOf(fgR, fgG, fgB);

  // Very faint alpha pixels carry unreliable/bleached RGB from AI matte decoders
  if (alpha < 88 && meanDiff >= minDiff + 6) return true;

  if (invA >= 0.08) {
    const bgR = (obsR - a * fgR) / invA;
    const bgG = (obsG - a * fgG) / invA;
    const bgB = (obsB - a * fgB) / invA;
    const bgMin = Math.min(bgR, bgG, bgB);
    const bgMax = Math.max(bgR, bgG, bgB);
    const bgChroma = bgMax - bgMin;

    // White / bright studio backdrop bleed (e.g. white fringe around hair, clothes, lashes)
    if (bgMin >= 180 && bgChroma <= 55 && obsLuma > fgLuma + 8) return true;
    // Neutral light-grey checkerboard fringe
    if (bgMin >= 150 && bgMax <= 265 && bgChroma <= 30 && obsLuma > fgLuma + 14) return true;
    // Black premultiplication dark halo on bright foreground pixels
    if (bgMax <= 42 && fgLuma >= 105 && obsLuma < fgLuma - 16 && alpha < 160) return true;
  }

  return false;
}

/** Measures semi-transparent rim backdrop halo contamination on a single layer image. */
export function measureEdgeHalo(
  img: RawImage,
  opts: Pick<EdgeDecontaminateOptions, 'minDiff' | 'minRimAlpha' | 'opaqueAlpha' | 'rings'> = {},
): EdgeHaloStats {
  const opaqueAlpha = opts.opaqueAlpha ?? 235;
  const minRimAlpha = opts.minRimAlpha ?? 12;
  const rings = opts.rings ?? 4;
  const minDiff = opts.minDiff ?? 18;
  const field = buildInteriorColorField(img, opaqueAlpha, rings);
  const { width: w, height: h, data } = img;
  const total = w * h;

  let rimPixels = 0;
  let haloPixels = 0;
  let deltaSum = 0;

  for (let i = 0; i < total; i++) {
    const o = i * 4;
    const a = data[o + 3];
    if (a < minRimAlpha || a >= opaqueAlpha) continue;
    if (!field.known[i]) continue;
    rimPixels++;
    const obsR = data[o];
    const obsG = data[o + 1];
    const obsB = data[o + 2];
    const fgR = field.r[i];
    const fgG = field.g[i];
    const fgB = field.b[i];
    deltaSum += (Math.abs(obsR - fgR) + Math.abs(obsG - fgG) + Math.abs(obsB - fgB)) / 3;
    if (isBackdropHaloPixel(obsR, obsG, obsB, a, fgR, fgG, fgB, minDiff)) {
      haloPixels++;
    }
  }

  return {
    haloPixels,
    haloRatio: rimPixels > 0 ? haloPixels / rimPixels : 0,
    meanRimDelta: rimPixels > 0 ? deltaSum / rimPixels : 0,
    rimPixels,
  };
}

/**
 * Decontaminates semi-transparent anti-aliased rim pixels whose RGB was polluted by a white/grey/black backdrop
 * during AI generation or matting, then runs `padAlphaEdges` so transparent neighbors inherit clean foreground RGB.
 * Returns a new `RawImage` without mutating the input.
 */
export function decontaminateAlphaEdges(
  img: RawImage,
  opts: EdgeDecontaminateOptions = {},
): EdgeDecontaminateResult {
  const opaqueAlpha = opts.opaqueAlpha ?? 235;
  const minRimAlpha = opts.minRimAlpha ?? 8;
  const rings = opts.rings ?? 5;
  const minDiff = opts.minDiff ?? 14;

  const before = measureEdgeHalo(img, { minDiff: Math.max(18, minDiff), minRimAlpha: Math.max(12, minRimAlpha), opaqueAlpha, rings });
  const out: RawImage = { data: new Uint8ClampedArray(img.data), height: img.height, width: img.width };
  const field = buildInteriorColorField(out, opaqueAlpha, rings);
  const { width: w, height: h, data } = out;
  const total = w * h;
  let cleanedPixels = 0;

  for (let i = 0; i < total; i++) {
    const o = i * 4;
    const a = data[o + 3];
    if (a < minRimAlpha || a >= opaqueAlpha) continue;
    if (!field.known[i]) continue;
    const obsR = data[o];
    const obsG = data[o + 1];
    const obsB = data[o + 2];
    const fgR = field.r[i];
    const fgG = field.g[i];
    const fgB = field.b[i];
    if (!isBackdropHaloPixel(obsR, obsG, obsB, a, fgR, fgG, fgB, minDiff)) continue;

    // Pull confirmed backdrop-contaminated rim RGB decisively toward interior foreground RGB
    // while keeping the original anti-aliased alpha matte bit-exact.
    const strength = Math.min(1, Math.max(0.84, 1.06 - (a / 255) * 0.24));
    data[o] = Math.round(obsR + (fgR - obsR) * strength);
    data[o + 1] = Math.round(obsG + (fgG - obsG) * strength);
    data[o + 2] = Math.round(obsB + (fgB - obsB) * strength);
    cleanedPixels++;
  }

  if (cleanedPixels > 0) {
    padAlphaEdges(out, 4, minRimAlpha);
  }

  const after = cleanedPixels > 0
    ? measureEdgeHalo(out, { minDiff: Math.max(18, minDiff), minRimAlpha: Math.max(12, minRimAlpha), opaqueAlpha, rings })
    : before;

  return { after, before, cleanedPixels, image: out };
}

/** Batch edge decontamination across all non-soft layers of a character model. */
export function decontaminatePartsEdges(
  parts: readonly Part[],
  opts: EdgeDecontaminateOptions = {},
): { parts: Part[]; cleanedLayers: number; cleanedPixels: number; haloBefore: number; haloAfter: number } {
  const respectSoft = opts.respectSoftLayers ?? true;
  let cleanedLayers = 0;
  let cleanedPixels = 0;
  let rimTotal = 0;
  let haloBeforeTotal = 0;
  let haloAfterTotal = 0;

  const nextParts = parts.map((p) => {
    if (respectSoft && isSoftTranslucentPart(p)) return p;
    const res = decontaminateAlphaEdges(p.image, opts);
    rimTotal += res.before.rimPixels;
    haloBeforeTotal += res.before.haloPixels;
    haloAfterTotal += res.after.haloPixels;
    if (res.cleanedPixels === 0) return p;
    cleanedLayers++;
    cleanedPixels += res.cleanedPixels;
    return { ...p, image: res.image };
  });

  return {
    cleanedLayers,
    cleanedPixels,
    haloAfter: rimTotal > 0 ? haloAfterTotal / rimTotal : 0,
    haloBefore: rimTotal > 0 ? haloBeforeTotal / rimTotal : 0,
    parts: nextParts,
  };
}

// ---- Production QA Evaluation -------------------------------------------------------------------------------------

interface OpaqueMetrics {
  box: Box;
  opaquePixels: number;
}

function hasAnyVisiblePixel(part: Part, minAlpha = 8): boolean {
  const { data } = part.image;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] >= minAlpha) return true;
  }
  return false;
}

function opaqueMetricsOf(part: Part, alphaThreshold = 96): OpaqueMetrics | null {
  const { width: w, height: h, data } = part.image;
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  let opaquePixels = 0;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      if (data[(row + x) * 4 + 3] >= alphaThreshold) {
        opaquePixels++;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (opaquePixels === 0 || x1 < x0 || y1 < y0) return null;
  return {
    box: { h: y1 - y0 + 1, w: x1 - x0 + 1, x: Math.round(part.x) + x0, y: Math.round(part.y) + y0 },
    opaquePixels,
  };
}

/**
 * Computes actual pixel-level opaque overlap between `child` and one or more `parents` in canvas coordinates.
 * Unlike bounding-box intersection, this accurately detects diagonal, curved, or flush-cut seams (e.g. tilted
 * chins, angled shoulders, flared skirts) without false positives from empty bbox corners.
 */
export function measurePixelOverlap(
  child: Part,
  parents: readonly Part[],
  alphaThreshold = 96,
): { overlapPixels: number; overlapRows: number; overlapCols: number } {
  if (parents.length === 0) return { overlapCols: 0, overlapPixels: 0, overlapRows: 0 };
  const cx0 = Math.round(child.x);
  const cy0 = Math.round(child.y);
  const cw = child.image.width;
  const ch = child.image.height;
  const cd = child.image.data;

  // Clip scan window to the union of intersecting parent bounding boxes
  let minX = cx0 + cw;
  let minY = cy0 + ch;
  let maxX = cx0;
  let maxY = cy0;
  const active: { ox: number; oy: number; w: number; h: number; data: Uint8ClampedArray }[] = [];
  for (const p of parents) {
    if (p.id === child.id) continue;
    const px0 = Math.round(p.x);
    const py0 = Math.round(p.y);
    const pw = p.image.width;
    const ph = p.image.height;
    const ix0 = Math.max(cx0, px0);
    const iy0 = Math.max(cy0, py0);
    const ix1 = Math.min(cx0 + cw, px0 + pw);
    const iy1 = Math.min(cy0 + ch, py0 + ph);
    if (ix1 <= ix0 || iy1 <= iy0) continue;
    if (ix0 < minX) minX = ix0;
    if (iy0 < minY) minY = iy0;
    if (ix1 > maxX) maxX = ix1;
    if (iy1 > maxY) maxY = iy1;
    active.push({ data: p.image.data, h: ph, ox: px0, oy: py0, w: pw });
  }
  if (active.length === 0 || maxX <= minX || maxY <= minY) {
    return { overlapCols: 0, overlapPixels: 0, overlapRows: 0 };
  }

  let overlapPixels = 0;
  let overlapRows = 0;
  const colHit = new Uint8Array(maxX - minX);
  for (let gy = minY; gy < maxY; gy++) {
    const cRow = (gy - cy0) * cw;
    let rowHit = false;
    for (let gx = minX; gx < maxX; gx++) {
      if (cd[(cRow + (gx - cx0)) * 4 + 3] < alphaThreshold) continue;
      for (let k = 0; k < active.length; k++) {
        const p = active[k];
        const lx = gx - p.ox;
        const ly = gy - p.oy;
        if (lx < 0 || lx >= p.w || ly < 0 || ly >= p.h) continue;
        if (p.data[(ly * p.w + lx) * 4 + 3] >= alphaThreshold) {
          overlapPixels++;
          rowHit = true;
          colHit[gx - minX] = 1;
          break;
        }
      }
    }
    if (rowHit) overlapRows++;
  }
  let overlapCols = 0;
  for (let i = 0; i < colHit.length; i++) overlapCols += colHit[i];
  return { overlapCols, overlapPixels, overlapRows };
}

function unionBox(boxes: Box[]): Box | null {
  if (boxes.length === 0) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const b of boxes) {
    if (b.x < x0) x0 = b.x;
    if (b.y < y0) y0 = b.y;
    if (b.x + b.w > x1) x1 = b.x + b.w;
    if (b.y + b.h > y1) y1 = b.y + b.h;
  }
  return { h: y1 - y0, w: x1 - x0, x: x0, y: y0 };
}

/**
 * Evaluates a character's commercial Live2D production readiness across five dimensions:
 * edge purity, motion/joint seam overlap safety, facial rig completeness, layer modularity, and static fidelity.
 */
export function evaluateProductionQA(
  parts: readonly Part[],
  layout: Layout,
  canvas: { width: number; height: number },
  opts: { compositeQA?: CompositeQAReport | null } = {},
): ProductionQAReport {
  const issues: ProductionIssue[] = [];
  const metrics = new Map<string, OpaqueMetrics | null>();
  const boxes = new Map<string, Box | null>();
  const restParts: Part[] = [];
  const dynamicVariants: Part[] = [];
  const emptyIds: string[] = [];

  for (const p of parts) {
    const m = opaqueMetricsOf(p);
    metrics.set(p.id, m);
    boxes.set(p.id, m?.box ?? null);
    // Soft translucent layers (shadows, blush, glow, highlights) intentionally have alpha < 96;
    // only flag a layer as empty when it has zero visible pixels (alpha >= 8).
    if (!m && !hasAnyVisiblePixel(p, 8)) emptyIds.push(p.id);
    if (isDynamicVariantId(p.id)) dynamicVariants.push(p);
    else restParts.push(p);
  }

  // 1. Edge Purity (semi-transparent halo inspection across non-soft rest layers)
  let totalRim = 0;
  let totalHalo = 0;
  const haloFlaggedLayers: string[] = [];
  for (const p of restParts) {
    if (isSoftTranslucentPart(p) || !boxes.get(p.id)) continue;
    const stats = measureEdgeHalo(p.image);
    totalRim += stats.rimPixels;
    totalHalo += stats.haloPixels;
    if (stats.rimPixels >= 60 && stats.haloRatio >= 0.08) {
      haloFlaggedLayers.push(p.id);
    }
  }
  const edgeHaloRatio = totalRim > 0 ? totalHalo / totalRim : 0;
  // 0% halo -> 100, 1.5% -> 95, 5% -> 82, 15% -> 45, >=28% -> 0
  const edgePurity = Math.max(0, Math.min(100, Math.round(100 - edgeHaloRatio * 350)));
  if (haloFlaggedLayers.length > 0 || edgeHaloRatio >= 0.03) {
    issues.push({
      autoHealable: true,
      code: 'edge_halo',
      fixAction: 'decontaminate',
      metric: Math.round(edgeHaloRatio * 1000) / 10,
      partIds: haloFlaggedLayers.slice(0, 8),
      severity: edgeHaloRatio >= 0.08 ? 'error' : 'warn',
    });
  }

  // 2. Joint & Occlusion Seam Safety (real pixel-level overlap checks that catch cracks under Live2D motion)
  let seamChecks = 0;
  let seamPasses = 0;

  // 2a. Chin / neck pixel overlap: body or neck should overlap behind lower face by at least 2.5% of face height
  const facePart = restParts.find((p) => /^(?:face|face_base)$/i.test(p.id));
  const faceBox = facePart ? boxes.get(facePart.id) ?? null : null;
  const neckParts = restParts.filter((p) => /^(?:body|neck|collar|jacket_torso)$/i.test(p.id) && !!boxes.get(p.id));
  if (facePart && faceBox && neckParts.length > 0) {
    seamChecks++;
    const ov = measurePixelOverlap(facePart, neckParts);
    const minOverlapRows = Math.max(4, Math.round(faceBox.h * 0.025));
    const minOverlapPx = Math.max(16, Math.round(Math.min(faceBox.w * 0.12, 80)));
    if (ov.overlapRows >= minOverlapRows && ov.overlapPixels >= minOverlapPx) {
      seamPasses++;
    } else {
      issues.push({
        autoHealable: true,
        code: 'neck_seam_gap',
        fixAction: 'auto_heal',
        metric: ov.overlapRows,
        partIds: [facePart.id, ...restParts.filter((p) => /^(?:body|neck)$/i.test(p.id)).map((p) => p.id)],
        severity: 'warn',
      });
    }
  }

  // 2b. Hair root pixel overlap: side/tip/split-bangs hair blocks should overlap their overlying parent hair/headwear
  const hairRoots = restParts.filter((p) => /^(?:hair_side_[lr]|hair_tip_[lr]|front_hair_[lr])$/i.test(p.id));
  const frontHairParents = restParts.filter(
    (p) => /^(?:front_hair(?:_c)?|hair_bangs|headwear)$/i.test(p.id) && !!boxes.get(p.id),
  );
  const allHairParents = restParts.filter(
    (p) => /^(?:front_hair(?:_c)?|hair_bangs|back_hair|headwear|hair_side_[lr])$/i.test(p.id) && !!boxes.get(p.id),
  );
  if (hairRoots.length > 0 && allHairParents.length > 0) {
    const gappedHair: string[] = [];
    for (const h of hairRoots) {
      const hm = metrics.get(h.id);
      if (!hm) continue;
      const isSideOrFront = /^(?:hair_side_[lr]|front_hair_[lr])$/i.test(h.id);
      const parents = isSideOrFront && frontHairParents.length > 0 ? frontHairParents : allHairParents;
      seamChecks++;
      const ov = measurePixelOverlap(h, parents);
      const minPx = Math.max(8, Math.min(Math.round(hm.opaquePixels * 0.01), 40));
      if (ov.overlapPixels >= minPx) seamPasses++;
      else gappedHair.push(h.id);
    }
    if (gappedHair.length > 0) {
      issues.push({
        autoHealable: true,
        code: 'hair_root_gap',
        fixAction: 'auto_heal',
        partIds: gappedHair,
        severity: 'warn',
      });
    }
  }

  // 2c. Shoulder / arm pixel overlap against torso (checks both global overlap and per-row open chest slits)
  const torsoParts = restParts.filter((p) => /^(?:body|body_inner|jacket_torso|collar)$/i.test(p.id) && !!boxes.get(p.id));
  const armParts = restParts.filter((p) => /^arm_[lr](?:_upper)?$/i.test(p.id));
  if (torsoParts.length > 0 && armParts.length > 0) {
    const gappedArms: string[] = [];
    for (const arm of armParts) {
      const am = metrics.get(arm.id);
      if (!am) continue;
      seamChecks++;
      const ov = measurePixelOverlap(arm, torsoParts);
      const minPx = Math.max(8, Math.min(Math.round(am.opaquePixels * 0.008), 36));
      const side: 'l' | 'r' = /^arm_l/i.test(arm.id) ? 'l' : 'r';
      const seam = analyzeArmChestSeam(arm, side, restParts, layout);
      if (ov.overlapPixels >= minPx && seam.bridgeRows < 6) seamPasses++;
      else gappedArms.push(arm.id);
    }
    if (gappedArms.length > 0) {
      issues.push({
        autoHealable: true,
        code: 'arm_shoulder_gap',
        fixAction: 'auto_heal',
        partIds: gappedArms,
        severity: 'warn',
      });
    }
  }

  // 2d. Skirt / leg pixel overlap (if both skirt and legs exist)
  const skirtParts = restParts.filter((p) => /^skirt(?:_|$)/i.test(p.id) && !!boxes.get(p.id));
  const legParts = restParts.filter((p) => /^leg_[lr](?:_thigh)?$/i.test(p.id));
  if (skirtParts.length > 0 && legParts.length > 0) {
    const gappedLegs: string[] = [];
    for (const leg of legParts) {
      const lm = metrics.get(leg.id);
      if (!lm) continue;
      seamChecks++;
      const ov = measurePixelOverlap(leg, skirtParts);
      const minPx = Math.max(8, Math.min(Math.round(lm.opaquePixels * 0.008), 30));
      if (ov.overlapPixels >= minPx) seamPasses++;
      else gappedLegs.push(leg.id);
    }
    if (gappedLegs.length > 0) {
      issues.push({
        autoHealable: true,
        code: 'leg_skirt_gap',
        fixAction: 'auto_heal',
        partIds: gappedLegs,
        severity: 'warn',
      });
    }
  }

  // 2e. Eye iris pixel containment inside eye sclera
  for (const side of ['l', 'r'] as const) {
    const irisPart = restParts.find((p) => p.id === `eye_${side}_iris`);
    const scleraPart = restParts.find((p) => p.id === `eye_${side}_sclera`);
    const irisM = irisPart ? metrics.get(irisPart.id) : null;
    const scleraM = scleraPart ? metrics.get(scleraPart.id) : null;
    if (irisPart && scleraPart && irisM && scleraM) {
      seamChecks++;
      const ov = measurePixelOverlap(irisPart, [scleraPart]);
      const ratio = ov.overlapPixels / Math.max(1, irisM.opaquePixels);
      if (ratio >= 0.45) {
        seamPasses++;
      } else {
        issues.push({
          autoHealable: true,
          code: 'eye_iris_uncontained',
          fixAction: 'auto_heal',
          metric: Math.round(ratio * 100),
          partIds: [`eye_${side}_iris`, `eye_${side}_sclera`],
          severity: 'error',
        });
      }
    }
  }

  const seamSafety = seamChecks > 0 ? Math.round((seamPasses / seamChecks) * 100) : 85;

  // 3. Facial Rig Readiness
  const ids = new Set(parts.map((p) => p.id));
  const hasFace = ids.has('face') || ids.has('face_base');
  const hasEyeSplit = (ids.has('eye_l_sclera') && ids.has('eye_l_iris')) || (ids.has('eye_r_sclera') && ids.has('eye_r_iris'));
  const hasBasicEyes = hasEyeSplit || (ids.has('eye_l') && ids.has('eye_r'));
  const hasBrows = ids.has('brow_l') || ids.has('brow_r');
  const hasMouth = [...ids].some((id) => /^mouth(?:_|$)/i.test(id));
  const hasMouthInterior = ids.has('mouth_cavity') || ids.has('mouth_open');
  const hasEyeVariants = [...ids].some((id) => /^eye_[lr]_(?:closed|smile|starry)$/i.test(id));
  const hasMouthVariants = [...ids].some((id) => /^mouth_(?:open|smile|a|i|o)$/i.test(id));

  let facialPts = 0;
  if (hasFace) facialPts += 20;
  if (hasEyeSplit) facialPts += 25;
  else if (hasBasicEyes) facialPts += 12;
  if (hasBrows) facialPts += 15;
  if (hasMouth) facialPts += 15;
  if (hasMouthInterior) facialPts += 10;
  if (hasEyeVariants) facialPts += 8;
  if (hasMouthVariants) facialPts += 7;
  const facialReadiness = Math.min(100, facialPts);

  const missingFacial: string[] = [];
  if (!hasFace) missingFacial.push('face');
  if (!hasBasicEyes) missingFacial.push('eye_l', 'eye_r');
  if (!hasBrows) missingFacial.push('brow_l', 'brow_r');
  if (!hasMouth) missingFacial.push('mouth');
  if (missingFacial.length > 0) {
    issues.push({
      code: 'missing_facial_parts',
      fixAction: 'redraw',
      partIds: missingFacial,
      severity: !hasFace || !hasBasicEyes ? 'error' : 'warn',
    });
  }
  if (!hasEyeVariants || !hasMouthVariants) {
    issues.push({
      code: 'missing_expression_variants',
      fixAction: 'redraw',
      partIds: [],
      severity: 'info',
    });
  }

  // 4. Structural Modularity & Hygiene
  const hairBlocks = restParts.filter((p) => /hair|ahoge|twintail/i.test(p.id)).length;
  const hasArms = restParts.some((p) => /^arm_l/i.test(p.id)) && restParts.some((p) => /^arm_r/i.test(p.id));
  const hasLegsOrSkirt = restParts.some((p) => /^(?:leg_|skirt)/i.test(p.id));
  let structPts = 0;
  structPts += Math.min(35, restParts.length * 1.4);
  structPts += Math.min(25, hairBlocks * 5);
  if (hasArms) structPts += 20;
  if (hasLegsOrSkirt) structPts += 20;
  if (emptyIds.length > 0) {
    structPts = Math.max(0, structPts - emptyIds.length * 5);
    issues.push({
      autoHealable: true,
      code: 'empty_layer',
      fixAction: 'auto_heal',
      partIds: emptyIds.slice(0, 6),
      severity: 'warn',
    });
  }
  const structure = Math.min(100, Math.round(structPts));
  if (restParts.length < 8) {
    issues.push({
      code: 'low_layer_modularity',
      fixAction: 'resplit',
      metric: restParts.length,
      partIds: [],
      severity: 'warn',
    });
  }

  // 5. Static Fidelity
  let fidelity = 90;
  if (opts.compositeQA) {
    const qa = opts.compositeQA;
    const psnrScore = Math.min(100, Math.max(0, ((Math.min(qa.psnr, 42) - 20) / 22) * 100));
    const iouScore = Math.min(100, Math.max(0, qa.fgIoU * 100));
    const holePenalty = Math.min(40, qa.holeRatio * 200);
    fidelity = Math.max(0, Math.min(100, Math.round(psnrScore * 0.55 + iouScore * 0.45 - holePenalty)));
    if (!qa.passed) {
      issues.push({
        code: 'low_static_fidelity',
        fixAction: 'redraw',
        metric: Math.round(qa.psnr * 10) / 10,
        partIds: qa.flaggedLayers.slice(0, 6),
        severity: 'warn',
      });
    }
  } else {
    // Without raw source comparison, score based on bounding coverage inside canvas and non-empty ratio
    const allBox = unionBox([...boxes.values()].filter((b): b is Box => !!b));
    const nonEmptyRatio = parts.length > 0 ? (parts.length - emptyIds.length) / parts.length : 0;
    const validBounds = allBox && allBox.w > canvas.width * 0.12 && allBox.h > canvas.height * 0.15;
    const hasLayoutFace = layout.face.w > 0 && layout.face.h > 0;
    fidelity = Math.round(nonEmptyRatio * 80 + (validBounds ? 12 : 0) + (hasLayoutFace ? 8 : 0));
  }

  const scores: ProductionQAScores = {
    edgePurity,
    facialReadiness,
    fidelity,
    seamSafety,
    structure,
  };

  const overall = Math.round(
    edgePurity * 0.25 +
    seamSafety * 0.25 +
    facialReadiness * 0.2 +
    structure * 0.15 +
    fidelity * 0.15,
  );

  const hasError = issues.some((i) => i.severity === 'error');
  const grade: ProductionGrade =
    overall >= 90 && !hasError ? 'S' :
    overall >= 80 && !hasError ? 'A' :
    overall >= 65 ? 'B' : 'C';

  return {
    dynamicVariantCount: dynamicVariants.length,
    edgeHaloRatio,
    grade,
    haloFlaggedLayers,
    issues,
    layerCount: parts.length,
    overall,
    passed: grade === 'S' || grade === 'A',
    scores,
  };
}
