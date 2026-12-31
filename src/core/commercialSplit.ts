import { createImage } from './image.ts';
import { headRollFromEyes } from './rig.ts';
import { applyScaleToLayer, padAlphaEdges, separateBackSkirt } from './splitRefine.ts';
import type { Layout, Part, RawImage } from './types.ts';
import type { FxKind } from './variants.ts';
import { trimTransparent } from './zip.ts';

export interface CommercialEyeOptions {
  /** Derive soft upper-eyelid shadow (`blendMode: 'multiply'`, clipped to sclera) (default true). */
  eyeShadow?: boolean;
  /** Extract high-contrast pupil core (`clippingId: sclera`, extra gaze parallax) (default true). */
  pupil?: boolean;
  /** Extract secondary lower iris catchlight (`blendMode: 'add'`, clipped to sclera) (default true). */
  subHighlight?: boolean;
  /** Separate combined `eye_{l,r}_lashes` into upper lashes, lower lashes, and eyelid crease (default true). */
  splitLashes?: boolean;
}

export interface CommercialMouthOptions {
  /** Split base `mouth` / `mouth_lip` into `mouth_lip_upper` + `mouth_lip_lower` (default true). */
  splitLips?: boolean;
  /** Derive anatomical `mouth_cavity`, `mouth_teeth_upper`, `mouth_teeth_lower`, and `mouth_tongue` (default true). */
  interiorParts?: boolean;
}

export interface ArticulatedArmOptions {
  /** Minimum limb length in pixels to subdivide into upper arm, forearm, and hand (default 56). */
  minLengthPx?: number;
  /** Minimum opaque pixel count to subdivide an arm (default 350). */
  minAreaPx?: number;
}

export interface ArticulatedLegOptions {
  /** Minimum leg length in pixels to subdivide into thigh + calf (and foot on full-body legs) (default 64). */
  minLengthPx?: number;
  /** Minimum opaque pixel count to subdivide a leg (default 400). */
  minAreaPx?: number;
}

export interface LayeredSkirtOptions {
  /** Minimum skirt width in pixels to split into left / center / right independent panels (default 60). */
  minWidthPx?: number;
  /** Minimum skirt height in pixels to subdivide (default 40). */
  minHeightPx?: number;
  /** Minimum opaque pixel count to subdivide a skirt (default 600). */
  minAreaPx?: number;
  /** Separate a stable upper waistband strip (`skirt_waist`) above the 3 swaying panels when tall enough (default true). */
  splitWaist?: boolean;
}

export interface FineHairStrandOptions {
  /** Subdivide bangs (`front_hair`) into left / center / right independent locks (default true). */
  splitBangs?: boolean;
  /** Subdivide tall side hair locks (`hair_side_l/r`) into upper lock + hanging lower tip (default true). */
  splitSideTips?: boolean;
  /** Subdivide tall dedicated hair tip locks (`hair_tip_l/r`) into upper + lower tip segments (default true). */
  splitHairTips?: boolean;
  /** Subdivide wide `back_hair_low` (or lower hanging `back_hair`) into left / center / right fan locks (default true). */
  splitBackFan?: boolean;
}

export const EXPRESSION_FX_KINDS: readonly FxKind[] = ['tear', 'sweat', 'anger', 'sparkle', 'heart', 'gloom'] as const;

export const FX_PART_IDS: Record<FxKind, readonly string[]> = {
  tear: ['fx_tears_l', 'fx_tears_r'],
  sweat: ['fx_sweat'],
  anger: ['fx_anger'],
  sparkle: ['fx_sparkle'],
  heart: ['fx_heart'],
  gloom: ['fx_gloom'],
};

export const FX_PARAM_BY_KIND: Record<FxKind, string> = {
  tear: 'ParamFxTear',
  sweat: 'ParamFxSweat',
  anger: 'ParamFxAnger',
  sparkle: 'ParamFxSparkle',
  heart: 'ParamFxHeart',
  gloom: 'ParamFxGloom',
};

export interface ExpressionFxOptions {
  /** Generate procedural anime expression FX layers (`fx_tears_l/r`, `fx_sweat`, `fx_anger`, `fx_sparkle`, `fx_heart`, `fx_gloom`) (default true when calling `deriveExpressionFxLayers` directly). */
  enabled?: boolean;
  /** Restrict generation to a specific subset of FX kinds (defaults to all 6 kinds). */
  kinds?: readonly FxKind[];
}

export interface CommercialStage2Options {
  eyes?: CommercialEyeOptions | false;
  mouth?: CommercialMouthOptions | false;
  arms?: ArticulatedArmOptions | false;
  legs?: ArticulatedLegOptions | false;
  skirt?: LayeredSkirtOptions | false;
  fineHair?: FineHairStrandOptions | false;
  /** Procedural non-artwork expression FX overlays; OFF by default so splitting only outputs parts present in the artwork. */
  fx?: ExpressionFxOptions | false;
}

export interface CommercialStage2Stats {
  eyeParts: string[];
  mouthParts: string[];
  armParts: string[];
  legParts: string[];
  skirtParts: string[];
  hairParts: string[];
  fxParts: string[];
}

export interface CommercialStage2Result {
  parts: Part[];
  stats: CommercialStage2Stats;
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smoothstep = (e0: number, e1: number, x: number) => {
  if (e1 === e0) return x < e0 ? 0 : 1;
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

function layoutHeadRoll(layout: Layout): number {
  return headRollFromEyes(
    { x: layout.eyeL.x + layout.eyeL.w / 2, y: layout.eyeL.y + layout.eyeL.h / 2 },
    { x: layout.eyeR.x + layout.eyeR.w / 2, y: layout.eyeR.y + layout.eyeR.h / 2 },
  );
}

/**
 * Complementary asymmetric-feather partition of a single RGBA image along a scalar coordinate `coord(x, y)`.
 * Pixels below `splitAt` go to `topImg` (which stays opaque across a subtle feather overlap zone underneath),
 * while `bottomImg` feathers smoothly over `[splitAt - halfFeather, splitAt + halfFeather]`, guaranteeing
 * exact lossless rest-pose compositing with zero translucent seam dip.
 */
function partitionPartByAxis(
  part: Part,
  splitAt: number,
  halfFeather: number,
  coordOf: (gx: number, gy: number) => number,
  overlapBottomUnderTop = false,
): { first: { image: RawImage; x: number; y: number } | null; second: { image: RawImage; x: number; y: number } | null } {
  const { width: w, height: h, data } = part.image;
  const imgA = createImage(w, h);
  const imgB = createImage(w, h);
  const band = Math.max(1, halfFeather);

  for (let y = 0; y < h; y++) {
    const gy = part.y + y;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const o = (row + x) * 4;
      const a = data[o + 3];
      if (a === 0) continue;
      const gx = part.x + x;
      const c = coordOf(gx, gy);
      const t = smoothstep(splitAt - band, splitAt + band, c);

      let wA: number;
      let wB: number;
      if (overlapBottomUnderTop) {
        // First (lower Z) stays solid across the joint overlap cap; second (higher Z) fades in cleanly on top
        wA = c <= splitAt + band ? 1 : 1 - smoothstep(splitAt + band, splitAt + band * 2.2, c);
        wB = t;
      } else {
        // Second (lower Z) stays solid across the joint overlap cap; first (higher Z) fades out cleanly on top
        wA = 1 - t;
        wB = c >= splitAt - band ? 1 : smoothstep(splitAt - band * 2.2, splitAt - band, c);
      }

      const aA = Math.round(a * wA);
      const aB = Math.round(a * wB);
      if (aA > 0) {
        imgA.data[o] = data[o];
        imgA.data[o + 1] = data[o + 1];
        imgA.data[o + 2] = data[o + 2];
        imgA.data[o + 3] = aA;
      }
      if (aB > 0) {
        imgB.data[o] = data[o];
        imgB.data[o + 1] = data[o + 1];
        imgB.data[o + 2] = data[o + 2];
        imgB.data[o + 3] = aB;
      }
    }
  }

  const trimA = trimTransparent(imgA);
  const trimB = trimTransparent(imgB);
  if (trimA) padAlphaEdges(trimA.image, 3, 12);
  if (trimB) padAlphaEdges(trimB.image, 3, 12);
  return {
    first: trimA ? { image: trimA.image, x: part.x + trimA.dx, y: part.y + trimA.dy } : null,
    second: trimB ? { image: trimB.image, x: part.x + trimB.dx, y: part.y + trimB.dy } : null,
  };
}

/**
 * Stage 2 Pillar 1 — Commercial Multi-Layer Eye Subdivision:
 * Upgrades each eye with:
 *  - `eye_{l,r}_shadow`: soft upper-eyelid cast shadow (`blendMode: 'multiply'`, clipped to sclera)
 *  - `eye_{l,r}_pupil`: dark central pupil core (`clippingId: sclera`, extra gaze parallax depth)
 *  - `eye_{l,r}_highlight_sub`: secondary lower ambient iris catchlight (`blendMode: 'add'`, clipped to sclera)
 *  - `eye_{l,r}_lashes_upper` + `eye_{l,r}_lashes_lower` (+ `eye_{l,r}_eyelid_crease` when a distinct upper fold exists)
 * All derived zero-GPU from the clean eye layers with 100% lossless rest-pose fidelity.
 */
export function subdivideCommercialEyes(
  parts: Part[],
  layout: Layout,
  source: RawImage,
  opts: CommercialEyeOptions = {},
): { parts: Part[]; addedIds: string[] } {
  const wantShadow = opts.eyeShadow ?? true;
  const wantPupil = opts.pupil ?? true;
  const wantSubHl = opts.subHighlight ?? true;
  const wantSplitLashes = opts.splitLashes ?? true;

  const byId = new Map(parts.map((p) => [p.id, p]));
  const roll = layoutHeadRoll(layout);
  const cosR = Math.cos(roll);
  const sinR = Math.sin(roll);
  const out: Part[] = [];
  const addedIds: string[] = [];

  // Pass 1: Optionally split combined `eye_{l,r}_lashes` into upper lashes, lower lashes & eyelid crease
  for (const p of parts) {
    const m = /^eye_([lr])_lashes$/i.exec(p.id);
    if (!wantSplitLashes || !m) {
      out.push(p);
      continue;
    }
    const side = m[1].toLowerCase() as 'l' | 'r';
    const sideLabel = side === 'l' ? 'Left' : 'Right';
    const sideZh = side === 'l' ? '左' : '右';
    const upperId = `eye_${side}_lashes_upper`;
    const lowerId = `eye_${side}_lashes_lower`;
    const creaseId = `eye_${side}_eyelid_crease`;
    if (byId.has(upperId) || byId.has(lowerId)) {
      out.push(p);
      continue;
    }

    const eyeBox = side === 'l' ? layout.eyeL : layout.eyeR;
    const refPart = byId.get(`eye_${side}_sclera`) ?? byId.get(`eye_${side}_iris`);
    const cx = refPart ? refPart.x + refPart.image.width / 2 : eyeBox.x + eyeBox.w / 2;
    const cy = refPart ? refPart.y + refPart.image.height / 2 : eyeBox.y + eyeBox.h / 2;
    const eyeH = refPart ? refPart.image.height : eyeBox.h;

    if (p.image.height < 8) {
      out.push(p);
      continue;
    }

    // Coordinate along face-down perpendicular to eye roll
    const localV = (gx: number, gy: number) => -(gx - cx) * sinR + (gy - cy) * cosR;
    // Lower lashes sit in the lower ~25% of the eye (below +0.26 * eyeH from center)
    const splitLowerAt = eyeH * 0.24;
    const splitRes = partitionPartByAxis(p, splitLowerAt, Math.max(1.5, eyeH * 0.06), localV, false);

    if (splitRes.first && splitRes.second && splitRes.second.image.width * splitRes.second.image.height >= 12) {
      // Check if upper part also contains a separated eyelid crease above the main upper lash arc
      const upperMain = splitRes.first;
      const creaseSplitAt = -eyeH * 0.54;
      const creaseRes = !byId.has(creaseId)
        ? partitionPartByAxis(
            { ...p, image: upperMain.image, x: upperMain.x, y: upperMain.y },
            creaseSplitAt,
            Math.max(1.2, eyeH * 0.04),
            localV,
            false,
          )
        : { first: null, second: null };

      let finalUpper = upperMain;
      if (creaseRes.first && creaseRes.second && creaseRes.first.image.width * creaseRes.first.image.height >= 16) {
        finalUpper = creaseRes.second;
        out.push({
          ...p,
          id: creaseId,
          name: `${sideLabel} Eyelid Crease`,
          nameZh: `${sideZh}眼 双眼皮`,
          group: 'face',
          head: true,
          parentId: upperId,
          image: creaseRes.first.image,
          x: creaseRes.first.x,
          y: creaseRes.first.y,
          z: Number((p.z + 0.04).toFixed(2)),
        });
        addedIds.push(creaseId);
      }

      out.push({
        ...p,
        id: lowerId,
        name: `${sideLabel} Lower Lashes`,
        nameZh: `${sideZh}眼 下睫毛`,
        group: 'face',
        head: true,
        image: splitRes.second.image,
        x: splitRes.second.x,
        y: splitRes.second.y,
        z: Number((p.z - 0.02).toFixed(2)),
      });
      out.push({
        ...p,
        id: upperId,
        name: `${sideLabel} Upper Lashes`,
        nameZh: `${sideZh}眼 上睫毛`,
        group: 'face',
        head: true,
        image: finalUpper.image,
        x: finalUpper.x,
        y: finalUpper.y,
        z: p.z,
      });
      addedIds.push(upperId, lowerId);
    } else {
      out.push(p);
    }
  }

  // Pass 2: Derive eye_shadow, pupil, and secondary highlight clipped to sclera
  const outById = new Map(out.map((p) => [p.id, p]));
  const { width: sw, height: sh, data: sd } = source;

  for (const side of ['l', 'r'] as const) {
    const sideLabel = side === 'l' ? 'Left' : 'Right';
    const sideZh = side === 'l' ? '左' : '右';
    const sclera = outById.get(`eye_${side}_sclera`);
    const iris = outById.get(`eye_${side}_iris`);
    if (!sclera) continue;

    // 2a. Upper-eyelid shadow on sclera (`multiply`, clipped to sclera)
    const shadowId = `eye_${side}_shadow`;
    if (wantShadow && !outById.has(shadowId) && sclera.image.width >= 6 && sclera.image.height >= 6) {
      const ew = sclera.image.width;
      const eh = sclera.image.height;
      const shImg = createImage(ew, eh);
      const scx = sclera.x + ew / 2;
      const scy = sclera.y + eh / 2;
      const topLimit = -eh * 0.5;
      const fadeEnd = -eh * 0.06;
      let painted = 0;

      for (let y = 0; y < eh; y++) {
        const gy = sclera.y + y;
        const row = y * ew;
        for (let x = 0; x < ew; x++) {
          const o = (row + x) * 4;
          const sa = sclera.image.data[o + 3];
          if (sa < 16) continue;
          const gx = sclera.x + x;
          const lv = -(gx - scx) * sinR + (gy - scy) * cosR;
          const t = 1 - smoothstep(topLimit, fadeEnd, lv);
          const a = Math.round(sa * t * 0.22);
          if (a < 4) continue;
          shImg.data[o] = 152;
          shImg.data[o + 1] = 154;
          shImg.data[o + 2] = 186;
          shImg.data[o + 3] = a;
          painted++;
        }
      }
      if (painted >= 8) {
        const trimmed = trimTransparent(shImg);
        if (trimmed) {
          padAlphaEdges(trimmed.image, 2, 8);
          out.push({
            id: shadowId,
            name: `${sideLabel} Eye Shadow`,
            nameZh: `${sideZh}眼 眼睑阴影`,
            group: 'face',
            head: true,
            depth: (sclera.depth ?? 0.95) + 0.01,
            clippingId: sclera.id,
            blendMode: 'multiply',
            parentId: sclera.id,
            image: trimmed.image,
            x: sclera.x + trimmed.dx,
            y: sclera.y + trimmed.dy,
            z: Number(((iris ? iris.z : sclera.z) + 0.03).toFixed(2)),
          });
          addedIds.push(shadowId);
        }
      }
    }

    if (!iris) continue;

    // 2b. Dark central pupil core (`clippingId: sclera`, `parentId: iris`, extra gaze parallax)
    const pupilId = `eye_${side}_pupil`;
    if (wantPupil && !outById.has(pupilId) && iris.image.width >= 8 && iris.image.height >= 8) {
      const iw = iris.image.width;
      const ih = iris.image.height;
      const icx = iw / 2;
      const icy = ih / 2;
      const rx = iw * 0.34;
      const ry = ih * 0.34;

      // Collect luminance distribution inside the central iris zone
      const lumas: number[] = [];
      for (let y = 0; y < ih; y++) {
        for (let x = 0; x < iw; x++) {
          const o = (y * iw + x) * 4;
          if (iris.image.data[o + 3] < 160) continue;
          const dn = Math.hypot((x - icx) / Math.max(1, rx), (y - icy) / Math.max(1, ry));
          if (dn > 1.05) continue;
          const l = 0.299 * iris.image.data[o] + 0.587 * iris.image.data[o + 1] + 0.114 * iris.image.data[o + 2];
          lumas.push(l);
        }
      }
      if (lumas.length >= 12) {
        lumas.sort((a, b) => a - b);
        const p25 = lumas[Math.floor(lumas.length * 0.25)];
        const p75 = lumas[Math.floor(lumas.length * 0.75)];
        const darkThreshold = Math.min(115, p25 + Math.max(12, (p75 - p25) * 0.28));

        const pImg = createImage(iw, ih);
        let hits = 0;
        for (let y = 0; y < ih; y++) {
          for (let x = 0; x < iw; x++) {
            const o = (y * iw + x) * 4;
            const a = iris.image.data[o + 3];
            if (a < 140) continue;
            const dn = Math.hypot((x - icx) / Math.max(1, rx), (y - icy) / Math.max(1, ry));
            if (dn > 1.15) continue;
            const l = 0.299 * iris.image.data[o] + 0.587 * iris.image.data[o + 1] + 0.114 * iris.image.data[o + 2];
            if (l > darkThreshold) continue;
            const radialFade = 1 - smoothstep(0.75, 1.15, dn);
            const lumaFade = 1 - smoothstep(darkThreshold - 22, darkThreshold, l);
            const pa = Math.round(a * radialFade * Math.max(0.35, lumaFade));
            if (pa < 24) continue;
            pImg.data[o] = iris.image.data[o];
            pImg.data[o + 1] = iris.image.data[o + 1];
            pImg.data[o + 2] = iris.image.data[o + 2];
            pImg.data[o + 3] = pa;
            hits++;
          }
        }
        if (hits >= 6) {
          const trimmed = trimTransparent(pImg);
          if (trimmed) {
            padAlphaEdges(trimmed.image, 2, 12);
            out.push({
              id: pupilId,
              name: `${sideLabel} Pupil`,
              nameZh: `${sideZh}眼 瞳孔`,
              group: 'face',
              head: true,
              depth: (iris.depth ?? 0.95) + 0.02,
              clippingId: sclera.id,
              parentId: iris.id,
              image: trimmed.image,
              x: iris.x + trimmed.dx,
              y: iris.y + trimmed.dy,
              z: Number((iris.z + 0.02).toFixed(2)),
            });
            addedIds.push(pupilId);
          }
        }
      }
    }

    // 2c. Secondary lower ambient iris catchlight (`blendMode: 'add'`, clipped to sclera)
    const subHlId = `eye_${side}_highlight_sub`;
    if (wantSubHl && !outById.has(subHlId) && iris.image.width >= 8 && iris.image.height >= 8) {
      const iw = iris.image.width;
      const ih = iris.image.height;
      const ox = Math.round(iris.x);
      const oy = Math.round(iris.y);
      const subImg = createImage(iw, ih);
      let hits = 0;

      // Sample lower 45% of iris for bright luminous rim reflection (distinct from upper main specular highlight)
      const lowerStart = Math.floor(ih * 0.55);
      for (let y = lowerStart; y < ih; y++) {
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
          if (luma >= 175) {
            const strength = clamp01((luma - 165) / 85);
            const a = Math.round(strength * 145);
            if (a < 18) continue;
            subImg.data[io] = Math.min(255, Math.round(r * 0.65 + 90));
            subImg.data[io + 1] = Math.min(255, Math.round(g * 0.65 + 90));
            subImg.data[io + 2] = Math.min(255, Math.round(b * 0.65 + 90));
            subImg.data[io + 3] = a;
            hits++;
          }
        }
      }
      if (hits >= 4) {
        const trimmed = trimTransparent(subImg);
        if (trimmed) {
          padAlphaEdges(trimmed.image, 2, 12);
          out.push({
            id: subHlId,
            name: `${sideLabel} Eye Lower Highlight`,
            nameZh: `${sideZh}眼 下高光`,
            group: 'face',
            head: true,
            depth: 0.96,
            clippingId: sclera.id,
            blendMode: 'add',
            parentId: sclera.id,
            image: trimmed.image,
            x: ox + trimmed.dx,
            y: oy + trimmed.dy,
            z: Number((iris.z + 0.06).toFixed(2)),
          });
          addedIds.push(subHlId);
        }
      }
    }
  }

  return { parts: out, addedIds };
}

/**
 * Draws an anti-aliased ellipse / superellipse shape onto `img` in pixel coordinates.
 */
function paintRoundedMouthInterior(
  w: number,
  h: number,
  colorAt: (nx: number, ny: number) => [number, number, number, number] | null,
): RawImage {
  const img = createImage(w, h);
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const rx = Math.max(1, w / 2 - 1);
  const ry = Math.max(1, h / 2 - 1);
  for (let y = 0; y < h; y++) {
    const ny = (y - cy) / ry;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const nx = (x - cx) / rx;
      const c = colorAt(nx, ny);
      if (!c || c[3] <= 0) continue;
      const o = (row + x) * 4;
      img.data[o] = c[0];
      img.data[o + 1] = c[1];
      img.data[o + 2] = c[2];
      img.data[o + 3] = c[3];
    }
  }
  return img;
}

/**
 * Stage 2 Pillar 2 — Commercial Continuous Layered Mouth:
 *  - Splits a base `mouth` / `mouth_lip` layer cleanly into `mouth_lip_upper` and `mouth_lip_lower`
 *    along the head-roll midline (lossless rest-pose composite).
 *  - Derives `mouth_cavity` (dark crimson interior) + `mouth_teeth_upper`, `mouth_teeth_lower`, and `mouth_tongue`
 *    clipped directly to `mouth_cavity` (`clippingId: 'mouth_cavity'`), enabling continuous lip-sync and mouth
 *    animation even without AI-drawn static viseme sheets.
 */
function headRollFromParts(parts: Part[], layout: Layout): number {
  const eyeCenter = (side: 'l' | 'r'): { x: number; y: number } | null => {
    const re = new RegExp(`^eye_${side}(?:_(?:sclera|iris|pupil|lashes(?:_upper|_lower)?))?$`, 'i');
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
    return x1 > x0 && y1 > y0 ? { x: (x0 + x1) / 2, y: (y0 + y1) / 2 } : null;
  };
  const eL = eyeCenter('l');
  const eR = eyeCenter('r');
  if (eL && eR) return headRollFromEyes(eL, eR);
  return layoutHeadRoll(layout);
}

const MOUTH_VARIANT_ALIGN_RE = /^(?:mouth_cavity|mouth_open|mouth_lip_open|mouth_smile|mouth_a|mouth_i|mouth_o|mouth_pout)$/i;

/**
 * Re-centers any drifted dynamic mouth variant (`mouth_cavity`, `mouth_open`, `mouth_smile`, `mouth_a/i/o`, etc.)
 * back onto the real base lips bounding box so unaligned AI variants can never float upward under the nose.
 * Also translates clipped interior children (`mouth_teeth_*`, `mouth_tongue`) by the same delta when `mouth_cavity` moves.
 */
export function alignMouthVariantsToLips(
  parts: Part[],
  layout: Layout,
  anchorBox?: { x: number; y: number; w: number; h: number },
): { parts: Part[]; movedIds: string[] } {
  let mouthBox = anchorBox ?? null;
  if (!mouthBox) {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const p of parts) {
      if (!/^(mouth|mouth_lip|mouth_closed|mouth_lip_upper|mouth_lip_lower)$/i.test(p.id)) continue;
      if (p.x < x0) x0 = p.x;
      if (p.y < y0) y0 = p.y;
      if (p.x + p.image.width > x1) x1 = p.x + p.image.width;
      if (p.y + p.image.height > y1) y1 = p.y + p.image.height;
    }
    if (x1 > x0 && y1 > y0) {
      mouthBox = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    } else {
      mouthBox = layout.mouth;
    }
  }

  const facePart = parts.find((p) => p.id === 'face' || p.id === 'face_base');
  const faceW = Math.max(layout.face.w, facePart ? facePart.image.width * 0.78 : 0);
  const cx = mouthBox.x + mouthBox.w / 2;
  const cy = mouthBox.y + mouthBox.h * 0.55;
  const maxDriftX = Math.max(mouthBox.w * 0.4, 12);
  const maxDriftY = Math.max(mouthBox.h * 0.6, 12);

  let cavityDx = 0;
  let cavityDy = 0;
  const movedIds: string[] = [];
  const next = parts.map((p) => {
    if (!MOUTH_VARIANT_ALIGN_RE.test(p.id)) return p;
    const lc = p.id.toLowerCase();
    let cur = p;
    let changed = false;

    // Proportionally downscale oversized AI open/laughing mouths (`mouth_a`, `mouth_open`, `mouth_i`, `mouth_o`)
    // so wide-open expressions stay balanced with the character's delicate face instead of dominating the lower jaw.
    if (faceW >= 40 && /^(mouth_a|mouth_open|mouth_lip_open|mouth_i|mouth_o|mouth_pout)$/.test(lc)) {
      const isRoundO = lc === 'mouth_o' || lc === 'mouth_pout';
      const maxW = isRoundO
        ? Math.max(mouthBox.w * 1.2, faceW * 0.16)
        : Math.max(mouthBox.w * 1.48, faceW * 0.25);
      const maxH = isRoundO
        ? Math.max(mouthBox.h * 1.9, faceW * 0.15)
        : Math.max(mouthBox.h * 2.5, faceW * 0.2);
      if (cur.image.width > maxW * 1.06 || cur.image.height > maxH * 1.06) {
        const scale = Math.max(0.55, Math.min(maxW / cur.image.width, maxH / cur.image.height));
        const pcx = cur.x + cur.image.width / 2;
        const pcy = cur.y + cur.image.height / 2;
        const scaled = applyScaleToLayer(cur.image, cur.x, cur.y, scale, pcx, pcy, 0, 0);
        padAlphaEdges(scaled.image, 3, 12);
        cur = { ...cur, image: scaled.image, x: scaled.x, y: scaled.y };
        changed = true;
      }
    }

    const curCx = cur.x + cur.image.width / 2;
    const curCy = cur.y + cur.image.height / 2;
    if (Math.abs(curCx - cx) > maxDriftX || Math.abs(curCy - cy) > maxDriftY) {
      const nx = Math.round(cx - cur.image.width / 2);
      const ny = Math.round(cy - cur.image.height * (lc === 'mouth_cavity' ? 0.42 : 0.48));
      if (lc === 'mouth_cavity') {
        cavityDx = nx - cur.x;
        cavityDy = ny - cur.y;
      }
      cur = { ...cur, x: nx, y: ny };
      changed = true;
    }

    if (changed) movedIds.push(p.id);
    return cur;
  });

  if (movedIds.length === 0) return { parts, movedIds };

  if (cavityDx !== 0 || cavityDy !== 0) {
    for (let i = 0; i < next.length; i++) {
      const p = next[i];
      if (p.clippingId?.toLowerCase() === 'mouth_cavity') {
        next[i] = { ...p, x: p.x + cavityDx, y: p.y + cavityDy };
      }
    }
  }
  return { parts: next, movedIds };
}

export function subdivideCommercialMouth(
  parts: Part[],
  layout: Layout,
  opts: CommercialMouthOptions = {},
): { parts: Part[]; addedIds: string[] } {
  const wantSplitLips = opts.splitLips ?? true;
  const wantInterior = opts.interiorParts ?? true;

  const byId = new Map(parts.map((p) => [p.id, p]));
  const roll = headRollFromParts(parts, layout);
  const cosR = Math.cos(roll);
  const sinR = Math.sin(roll);
  let out: Part[] = [];
  const addedIds: string[] = [];

  const mouthSource: Part | null =
    byId.get('mouth') ?? byId.get('mouth_lip') ?? byId.get('mouth_closed') ?? byId.get('mouth_lip_upper') ?? null;
  // Preserve the full pre-split mouth bounding box so cavity alignment never shifts upward onto the upper lip alone
  const mouthBox = mouthSource
    ? { h: mouthSource.image.height, w: mouthSource.image.width, x: mouthSource.x, y: mouthSource.y }
    : layout.mouth;
  const baseZ = mouthSource ? mouthSource.z : ((byId.get('face') ?? byId.get('face_base'))?.z ?? 7) + 0.6;
  const baseDepth = mouthSource?.depth ?? 0.9;

  for (const p of parts) {
    const isBaseLip = /^(mouth|mouth_lip|mouth_closed)$/i.test(p.id);
    if (!wantSplitLips || !isBaseLip || byId.has('mouth_lip_upper') || byId.has('mouth_lip_lower')) {
      out.push(p);
      continue;
    }

    if (p.image.height < 6 || p.image.width < 8) {
      out.push(p);
      continue;
    }

    const mcx = p.x + p.image.width / 2;
    const mcy = p.y + p.image.height / 2;
    const localV = (gx: number, gy: number) => -(gx - mcx) * sinR + (gy - mcy) * cosR;
    const res = partitionPartByAxis(p, 0, Math.max(1, p.image.height * 0.12), localV, false);
    if (res.first && res.second && res.first.image.width >= 4 && res.second.image.width >= 4) {
      out.push({
        ...p,
        id: 'mouth_lip_lower',
        name: 'Lower Lip',
        nameZh: '下唇',
        group: 'face',
        head: true,
        image: res.second.image,
        x: res.second.x,
        y: res.second.y,
        z: p.z,
      });
      out.push({
        ...p,
        id: 'mouth_lip_upper',
        name: 'Upper Lip',
        nameZh: '上唇',
        group: 'face',
        head: true,
        image: res.first.image,
        x: res.first.x,
        y: res.first.y,
        z: Number((p.z + 0.04).toFixed(2)),
      });
      addedIds.push('mouth_lip_upper', 'mouth_lip_lower');
    } else {
      out.push(p);
    }
  }

  // Re-center any drifted AI mouth variants (`mouth_cavity`, `mouth_open`, `mouth_smile`, `mouth_a/i/o`, etc.) onto the real lips
  out = alignMouthVariantsToLips(out, layout, mouthBox).parts;

  if (!wantInterior) return { parts: out, addedIds };

  const outById = new Map(out.map((p) => [p.id, p]));

  // Compute anatomical mouth opening rectangle centered on the full lip bounding box
  const mb = layout.mouth;
  const cx = mouthBox.x + mouthBox.w / 2;
  const cy = mouthBox.y + mouthBox.h * 0.55;
  const cavW = Math.max(16, Math.round(Math.max(mb.w * 0.92, mouthBox.w * 0.84)));
  const cavH = Math.max(12, Math.round(Math.max(mb.h * 1.9, cavW * 0.64)));
  const cavX = Math.round(cx - cavW / 2);
  const cavY = Math.round(cy - cavH * 0.36);

  let cavityPart = outById.get('mouth_cavity');
  // When complete AI open-mouth visemes (`mouth_open`) already exist, `variants.ts` sets `vis.cavity = 0`,
  // so avoid stamping redundant unrotated procedural teeth/tongue overlays on top.
  if (outById.has('mouth_open') || outById.has('mouth_lip_open')) {
    return { parts: out, addedIds };
  }
  if (!cavityPart) {
    const cavImg = paintRoundedMouthInterior(cavW, cavH, (nx, ny) => {
      // Anime open-mouth silhouette: gently arched top, rounded bottom
      const yAdj = ny < 0 ? ny * 1.15 : ny * 0.95;
      const d = Math.hypot(nx * 1.02, yAdj);
      const alpha = Math.round((1 - smoothstep(0.84, 1.0, d)) * 255);
      if (alpha <= 0) return null;
      // Rich deep anime crimson with subtle top depth shading
      const shade = clamp01(0.72 + (ny + 1) * 0.16);
      return [Math.round(132 * shade), Math.round(42 * shade), Math.round(58 * shade), alpha];
    });
    padAlphaEdges(cavImg, 2, 12);
    cavityPart = {
      id: 'mouth_cavity',
      name: 'Mouth Cavity',
      nameZh: '口腔',
      group: 'face',
      head: true,
      depth: baseDepth,
      image: cavImg,
      x: cavX,
      y: cavY,
      z: Number((baseZ - 0.18).toFixed(2)),
    };
    out.push(cavityPart);
    outById.set('mouth_cavity', cavityPart);
    addedIds.push('mouth_cavity');
  }

  const cw = cavityPart.image.width;
  const ch = cavityPart.image.height;

  // Upper teeth clipped to mouth_cavity
  if (!outById.has('mouth_teeth_upper') && !outById.has('mouth_teeth')) {
    const tW = Math.max(10, Math.round(cw * 0.86));
    const tH = Math.max(5, Math.round(ch * 0.34));
    const tImg = paintRoundedMouthInterior(tW, tH, (nx, ny) => {
      // Curved upper tooth band, flat/rounded along bottom gumline
      const arch = ny - 0.18 * (1 - nx * nx);
      const inX = 1 - smoothstep(0.86, 1.0, Math.abs(nx));
      const inY = 1 - smoothstep(0.65, 0.98, Math.abs(arch));
      const alpha = Math.round(inX * inY * 245);
      if (alpha <= 0) return null;
      const warm = clamp01(0.95 + ny * 0.04);
      return [Math.round(252 * warm), Math.round(248 * warm), Math.round(246 * warm), alpha];
    });
    padAlphaEdges(tImg, 2, 12);
    out.push({
      id: 'mouth_teeth_upper',
      name: 'Upper Teeth',
      nameZh: '上牙',
      group: 'face',
      head: true,
      depth: baseDepth,
      clippingId: 'mouth_cavity',
      parentId: 'mouth_cavity',
      image: tImg,
      x: Math.round(cavityPart.x + (cw - tW) / 2),
      y: Math.round(cavityPart.y + ch * 0.04),
      z: Number((cavityPart.z + 0.05).toFixed(2)),
    });
    addedIds.push('mouth_teeth_upper');
  }

  // Lower teeth clipped to mouth_cavity
  if (!outById.has('mouth_teeth_lower') && !outById.has('mouth_teeth')) {
    const tW = Math.max(8, Math.round(cw * 0.72));
    const tH = Math.max(4, Math.round(ch * 0.24));
    const tImg = paintRoundedMouthInterior(tW, tH, (nx, ny) => {
      const inX = 1 - smoothstep(0.84, 1.0, Math.abs(nx));
      const inY = 1 - smoothstep(0.62, 0.98, Math.abs(ny));
      const alpha = Math.round(inX * inY * 225);
      if (alpha <= 0) return null;
      return [244, 238, 236, alpha];
    });
    padAlphaEdges(tImg, 2, 12);
    out.push({
      id: 'mouth_teeth_lower',
      name: 'Lower Teeth',
      nameZh: '下牙',
      group: 'face',
      head: true,
      depth: baseDepth,
      clippingId: 'mouth_cavity',
      parentId: 'mouth_cavity',
      image: tImg,
      x: Math.round(cavityPart.x + (cw - tW) / 2),
      y: Math.round(cavityPart.y + ch - tH - ch * 0.04),
      z: Number((cavityPart.z + 0.06).toFixed(2)),
    });
    addedIds.push('mouth_teeth_lower');
  }

  // Tongue clipped to mouth_cavity
  if (!outById.has('mouth_tongue')) {
    const tgW = Math.max(10, Math.round(cw * 0.78));
    const tgH = Math.max(6, Math.round(ch * 0.48));
    const tgImg = paintRoundedMouthInterior(tgW, tgH, (nx, ny) => {
      // Soft heart/dome-shaped anime tongue rising from lower cavity
      const dome = ny + 0.25 - 0.16 * Math.abs(nx);
      const d = Math.hypot(nx * 1.04, dome * 1.08);
      const alpha = Math.round((1 - smoothstep(0.78, 0.98, d)) * 242);
      if (alpha <= 0) return null;
      const hi = clamp01(1 - Math.hypot(nx, ny + 0.2) * 0.35);
      return [
        Math.round(218 + hi * 24),
        Math.round(112 + hi * 28),
        Math.round(132 + hi * 26),
        alpha,
      ];
    });
    padAlphaEdges(tgImg, 2, 12);
    out.push({
      id: 'mouth_tongue',
      name: 'Tongue',
      nameZh: '舌头',
      group: 'face',
      head: true,
      depth: baseDepth,
      clippingId: 'mouth_cavity',
      parentId: 'mouth_cavity',
      image: tgImg,
      x: Math.round(cavityPart.x + (cw - tgW) / 2),
      y: Math.round(cavityPart.y + ch - tgH + ch * 0.04),
      z: Number((cavityPart.z + 0.03).toFixed(2)),
    });
    addedIds.push('mouth_tongue');
  }

  return { parts: out, addedIds };
}

/**
 * Stage 2 Pillar 3 — Articulated Arm Joint Segmentation:
 * Segments each rigid `arm_l` / `arm_r` layer along its natural shoulder→elbow→wrist principal axis into:
 *  - `arm_{l,r}_upper` (pivot = shoulder)
 *  - `arm_{l,r}_forearm` (pivot = elbow, `parentId: arm_{l,r}_upper`)
 *  - `arm_{l,r}_hand` (pivot = wrist, `parentId: arm_{l,r}_forearm`)
 * Uses rounded overlapping joint caps with complementary alpha feathering so bending elbow/wrist never
 * exposes white cracks while keeping the rest-pose composite 100% lossless.
 */
export function subdivideArticulatedArms(
  parts: Part[],
  layout: Layout,
  opts: ArticulatedArmOptions = {},
): { parts: Part[]; addedIds: string[] } {
  const minLengthPx = opts.minLengthPx ?? 56;
  const minAreaPx = opts.minAreaPx ?? 350;

  const byId = new Map(parts.map((p) => [p.id, p]));
  const out: Part[] = [];
  const addedIds: string[] = [];

  for (const p of parts) {
    const m = /^arm_([lr])$/i.exec(p.id);
    if (!m) {
      out.push(p);
      continue;
    }
    const side = m[1].toLowerCase() as 'l' | 'r';
    const sideLabel = side === 'l' ? 'Left' : 'Right';
    const sideZh = side === 'l' ? '左' : '右';
    const upperId = `arm_${side}_upper`;
    const forearmId = `arm_${side}_forearm`;
    const handId = `arm_${side}_hand`;
    if (byId.has(upperId) || byId.has(forearmId) || byId.has(handId)) {
      out.push(p);
      continue;
    }

    const { width: w, height: h, data } = p.image;
    const shoulder = p.pivot ?? {
      x: side === 'l' ? p.x + w * 0.88 : p.x + w * 0.12,
      y: p.y + h * 0.08,
    };

    // Sample opaque pixels to find total area and principal axis pointing from shoulder toward farthest distal cluster
    let area = 0;
    let maxDistSq = 0;
    let farX = shoulder.x;
    let farY = shoulder.y + h * 0.85;

    for (let y = 0; y < h; y++) {
      const gy = p.y + y;
      const row = y * w;
      for (let x = 0; x < w; x++) {
        if (data[(row + x) * 4 + 3] < 40) continue;
        area++;
        const gx = p.x + x;
        const dx = gx - shoulder.x;
        const dy = gy - shoulder.y;
        const dSq = dx * dx + dy * dy;
        if (dSq > maxDistSq) {
          maxDistSq = dSq;
          farX = gx;
          farY = gy;
        }
      }
    }

    const limbLen = Math.sqrt(maxDistSq);
    if (area < minAreaPx || limbLen < minLengthPx) {
      out.push(p);
      continue;
    }

    // Refine distal direction by averaging the farthest 15% of pixels (robust against single stray sleeve fringes)
    const farCutSq = maxDistSq * 0.72;
    let sumFx = 0;
    let sumFy = 0;
    let cntF = 0;
    for (let y = 0; y < h; y++) {
      const gy = p.y + y;
      const row = y * w;
      for (let x = 0; x < w; x++) {
        if (data[(row + x) * 4 + 3] < 40) continue;
        const gx = p.x + x;
        const dx = gx - shoulder.x;
        const dy = gy - shoulder.y;
        if (dx * dx + dy * dy >= farCutSq) {
          sumFx += gx;
          sumFy += gy;
          cntF++;
        }
      }
    }
    if (cntF > 0) {
      farX = sumFx / cntF;
      farY = sumFy / cntF;
    }

    const ux0 = farX - shoulder.x;
    const uy0 = farY - shoulder.y;
    const uLen = Math.max(1, Math.hypot(ux0, uy0));
    const ux = ux0 / uLen;
    const uy = uy0 / uLen;

    // Project every opaque pixel onto axis (s = 0 at shoulder, s = maxS at fingertip)
    let minS = Infinity;
    let maxS = -Infinity;
    for (let y = 0; y < h; y++) {
      const gy = p.y + y;
      const row = y * w;
      for (let x = 0; x < w; x++) {
        if (data[(row + x) * 4 + 3] < 40) continue;
        const s = (p.x + x - shoulder.x) * ux + (gy - shoulder.y) * uy;
        if (s < minS) minS = s;
        if (s > maxS) maxS = s;
      }
    }

    const span = maxS - minS;
    if (span < minLengthPx) {
      out.push(p);
      continue;
    }

    const elbowS = minS + span * 0.45;
    const wristS = minS + span * 0.78;
    const feather = Math.max(3, Math.round(span * 0.04));

    // Compute joint centers (centroid of opaque pixels near each joint plane) for natural rotation pivots
    const jointCenter = (targetS: number): { x: number; y: number } => {
      let sx = 0;
      let sy = 0;
      let cnt = 0;
      const tol = Math.max(4, span * 0.06);
      for (let y = 0; y < h; y++) {
        const gy = p.y + y;
        const row = y * w;
        for (let x = 0; x < w; x++) {
          if (data[(row + x) * 4 + 3] < 40) continue;
          const gx = p.x + x;
          const s = (gx - shoulder.x) * ux + (gy - shoulder.y) * uy;
          if (Math.abs(s - targetS) <= tol) {
            sx += gx;
            sy += gy;
            cnt++;
          }
        }
      }
      if (cnt > 0) return { x: Math.round(sx / cnt), y: Math.round(sy / cnt) };
      return {
        x: Math.round(shoulder.x + ux * targetS),
        y: Math.round(shoulder.y + uy * targetS),
      };
    };

    const elbowPivot = jointCenter(elbowS);
    const wristPivot = jointCenter(wristS);
    const axisCoord = (gx: number, gy: number) => (gx - shoulder.x) * ux + (gy - shoulder.y) * uy;

    // Split 1: upper arm (under) vs forearm+hand (over) at elbow
    const cutElbow = partitionPartByAxis(p, elbowS, feather, axisCoord, true);
    if (!cutElbow.first || !cutElbow.second) {
      out.push(p);
      continue;
    }

    // Split 2: forearm (under) vs hand (over) at wrist
    const lowerPart: Part = { ...p, image: cutElbow.second.image, x: cutElbow.second.x, y: cutElbow.second.y };
    const cutWrist = partitionPartByAxis(lowerPart, wristS, Math.max(2, Math.round(feather * 0.85)), axisCoord, true);
    if (!cutWrist.first || !cutWrist.second) {
      out.push(p);
      continue;
    }

    out.push({
      ...p,
      id: upperId,
      name: `${sideLabel} Upper Arm`,
      nameZh: `${sideZh}上臂`,
      group: 'body',
      head: false,
      pivot: shoulder,
      image: cutElbow.first.image,
      x: cutElbow.first.x,
      y: cutElbow.first.y,
      z: p.z,
    });
    out.push({
      ...p,
      id: forearmId,
      name: `${sideLabel} Forearm`,
      nameZh: `${sideZh}小臂`,
      group: 'body',
      head: false,
      parentId: upperId,
      pivot: elbowPivot,
      image: cutWrist.first.image,
      x: cutWrist.first.x,
      y: cutWrist.first.y,
      z: Number((p.z + 0.04).toFixed(2)),
    });
    out.push({
      ...p,
      id: handId,
      name: `${sideLabel} Hand`,
      nameZh: `${sideZh}手`,
      group: 'body',
      head: false,
      parentId: forearmId,
      pivot: wristPivot,
      image: cutWrist.second.image,
      x: cutWrist.second.x,
      y: cutWrist.second.y,
      z: Number((p.z + 0.08).toFixed(2)),
    });
    addedIds.push(upperId, forearmId, handId);
  }

  void layout;
  return { parts: out, addedIds };
}

/**
 * Stage 2 Pillar 3B — Articulated Leg Joint Segmentation:
 * Segments each rigid `leg_l` / `leg_r` layer along its hip→knee→ankle axis into:
 *  - `leg_{l,r}_thigh` (pivot = hip)
 *  - `leg_{l,r}_calf` (pivot = knee, `parentId: leg_{l,r}_thigh`)
 *  - `leg_{l,r}_foot` (pivot = ankle, `parentId: leg_{l,r}_calf`) on full-body legs
 * Uses overlapping feathered joint caps so rest-pose compositing stays lossless and motion never opens cracks.
 */
export function subdivideArticulatedLegs(
  parts: Part[],
  layout: Layout,
  opts: ArticulatedLegOptions = {},
): { parts: Part[]; addedIds: string[] } {
  const minLengthPx = opts.minLengthPx ?? 64;
  const minAreaPx = opts.minAreaPx ?? 400;

  const byId = new Map(parts.map((p) => [p.id, p]));
  const out: Part[] = [];
  const addedIds: string[] = [];

  for (const p of parts) {
    const m = /^leg_([lr])$/i.exec(p.id);
    if (!m) {
      out.push(p);
      continue;
    }
    const side = m[1].toLowerCase() as 'l' | 'r';
    const sideLabel = side === 'l' ? 'Left' : 'Right';
    const sideZh = side === 'l' ? '左' : '右';
    const thighId = `leg_${side}_thigh`;
    const calfId = `leg_${side}_calf`;
    const footId = `leg_${side}_foot`;
    if (byId.has(thighId) || byId.has(calfId) || byId.has(footId)) {
      out.push(p);
      continue;
    }

    const { width: w, height: h, data } = p.image;
    let area = 0;
    let topSumX = 0;
    let topSumY = 0;
    let topCnt = 0;
    let botSumX = 0;
    let botSumY = 0;
    let botCnt = 0;
    const topBand = Math.max(4, Math.floor(h * 0.14));
    const botBand = Math.min(h - 1, Math.floor(h * 0.86));

    for (let y = 0; y < h; y++) {
      const gy = p.y + y;
      const row = y * w;
      for (let x = 0; x < w; x++) {
        if (data[(row + x) * 4 + 3] < 40) continue;
        area++;
        const gx = p.x + x;
        if (y < topBand) {
          topSumX += gx;
          topSumY += gy;
          topCnt++;
        }
        if (y >= botBand) {
          botSumX += gx;
          botSumY += gy;
          botCnt++;
        }
      }
    }

    if (area < minAreaPx || h < minLengthPx || topCnt === 0 || botCnt === 0) {
      out.push(p);
      continue;
    }

    const hip = p.pivot ?? {
      x: Math.round(topSumX / topCnt),
      y: Math.round(topSumY / topCnt),
    };
    const distalX = botSumX / botCnt;
    const distalY = botSumY / botCnt;
    const ux0 = distalX - hip.x;
    const uy0 = distalY - hip.y;
    const uLen = Math.max(1, Math.hypot(ux0, uy0));
    const ux = ux0 / uLen;
    const uy = uy0 / uLen;

    let minS = Infinity;
    let maxS = -Infinity;
    for (let y = 0; y < h; y++) {
      const gy = p.y + y;
      const row = y * w;
      for (let x = 0; x < w; x++) {
        if (data[(row + x) * 4 + 3] < 40) continue;
        const s = (p.x + x - hip.x) * ux + (gy - hip.y) * uy;
        if (s < minS) minS = s;
        if (s > maxS) maxS = s;
      }
    }

    const span = maxS - minS;
    if (span < minLengthPx) {
      out.push(p);
      continue;
    }

    const jointCenter = (targetS: number): { x: number; y: number } => {
      let sx = 0;
      let sy = 0;
      let cnt = 0;
      const tol = Math.max(4, span * 0.06);
      for (let y = 0; y < h; y++) {
        const gy = p.y + y;
        const row = y * w;
        for (let x = 0; x < w; x++) {
          if (data[(row + x) * 4 + 3] < 40) continue;
          const gx = p.x + x;
          const s = (gx - hip.x) * ux + (gy - hip.y) * uy;
          if (Math.abs(s - targetS) <= tol) {
            sx += gx;
            sy += gy;
            cnt++;
          }
        }
      }
      if (cnt > 0) return { x: Math.round(sx / cnt), y: Math.round(sy / cnt) };
      return { x: Math.round(hip.x + ux * targetS), y: Math.round(hip.y + uy * targetS) };
    };

    const axisCoord = (gx: number, gy: number) => (gx - hip.x) * ux + (gy - hip.y) * uy;
    const hasFoot = span >= Math.max(minLengthPx * 1.65, layout.face.h * 1.55);
    const kneeS = minS + span * (hasFoot ? 0.46 : 0.54);
    const feather = Math.max(3, Math.round(span * 0.04));

    const cutKnee = partitionPartByAxis(p, kneeS, feather, axisCoord, true);
    if (!cutKnee.first || !cutKnee.second) {
      out.push(p);
      continue;
    }

    const kneePivot = jointCenter(kneeS);

    if (hasFoot) {
      const ankleS = minS + span * 0.82;
      const lowerPart: Part = { ...p, image: cutKnee.second.image, x: cutKnee.second.x, y: cutKnee.second.y };
      const cutAnkle = partitionPartByAxis(lowerPart, ankleS, Math.max(2, Math.round(feather * 0.85)), axisCoord, true);
      if (cutAnkle.first && cutAnkle.second) {
        const anklePivot = jointCenter(ankleS);
        out.push({
          ...p,
          id: thighId,
          name: `${sideLabel} Thigh`,
          nameZh: `${sideZh}大腿`,
          group: 'body',
          head: false,
          pivot: hip,
          image: cutKnee.first.image,
          x: cutKnee.first.x,
          y: cutKnee.first.y,
          z: p.z,
        });
        out.push({
          ...p,
          id: calfId,
          name: `${sideLabel} Calf`,
          nameZh: `${sideZh}小腿`,
          group: 'body',
          head: false,
          parentId: thighId,
          pivot: kneePivot,
          image: cutAnkle.first.image,
          x: cutAnkle.first.x,
          y: cutAnkle.first.y,
          z: Number((p.z + 0.03).toFixed(2)),
        });
        out.push({
          ...p,
          id: footId,
          name: `${sideLabel} Foot`,
          nameZh: `${sideZh}脚`,
          group: 'body',
          head: false,
          parentId: calfId,
          pivot: anklePivot,
          image: cutAnkle.second.image,
          x: cutAnkle.second.x,
          y: cutAnkle.second.y,
          z: Number((p.z + 0.06).toFixed(2)),
        });
        addedIds.push(thighId, calfId, footId);
        continue;
      }
    }

    out.push({
      ...p,
      id: thighId,
      name: `${sideLabel} Thigh`,
      nameZh: `${sideZh}大腿`,
      group: 'body',
      head: false,
      pivot: hip,
      image: cutKnee.first.image,
      x: cutKnee.first.x,
      y: cutKnee.first.y,
      z: p.z,
    });
    out.push({
      ...p,
      id: calfId,
      name: `${sideLabel} Calf`,
      nameZh: `${sideZh}小腿`,
      group: 'body',
      head: false,
      parentId: thighId,
      pivot: kneePivot,
      image: cutKnee.second.image,
      x: cutKnee.second.x,
      y: cutKnee.second.y,
      z: Number((p.z + 0.03).toFixed(2)),
    });
    addedIds.push(thighId, calfId);
  }

  return { parts: out, addedIds };
}

/**
 * Stage 2 Pillar 3C — Layered Multi-Panel Skirt Subdivision:
 * Splits a wide `skirt` into a stable upper waistband (`skirt_waist`, when tall enough) plus 3 independent
 * flowing skirt panels (`skirt_l`, `skirt_c`, `skirt_r`) with complementary alpha overlap so each panel ripples
 * out of phase on its own physics spring without opening waist seams or breaking rest-pose fidelity.
 */
export function subdivideLayeredSkirt(
  parts: Part[],
  layout: Layout,
  opts: LayeredSkirtOptions = {},
): { parts: Part[]; addedIds: string[] } {
  const minWidthPx = opts.minWidthPx ?? 60;
  const minHeightPx = opts.minHeightPx ?? 40;
  const minAreaPx = opts.minAreaPx ?? 600;
  const splitWaist = opts.splitWaist ?? true;

  const byId = new Map(parts.map((p) => [p.id, p]));
  const out: Part[] = [];
  const addedIds: string[] = [];

  for (const p of parts) {
    if (p.id !== 'skirt' || byId.has('skirt_l') || byId.has('skirt_c') || byId.has('skirt_r')) {
      out.push(p);
      continue;
    }
    const { width: w, height: h, data } = p.image;
    if (w < minWidthPx || h < minHeightPx) {
      out.push(p);
      continue;
    }
    let area = 0;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] >= 40) area++;
    }
    if (area < minAreaPx) {
      out.push(p);
      continue;
    }

    let lowerSkirt: Part = p;
    let waistPart: Part | null = null;
    if (splitWaist && h >= 72) {
      const waistY = p.y + h * 0.25;
      const vFeather = Math.max(3, Math.round(h * 0.04));
      const cutWaist = partitionPartByAxis(p, waistY, vFeather, (_gx, gy) => gy, false);
      if (cutWaist.first && cutWaist.second) {
        waistPart = {
          ...p,
          id: 'skirt_waist',
          name: 'Skirt Waist',
          nameZh: '裙腰',
          group: 'body',
          head: false,
          image: cutWaist.first.image,
          x: cutWaist.first.x,
          y: cutWaist.first.y,
          z: Number((p.z + 0.04).toFixed(2)),
        };
        lowerSkirt = {
          ...p,
          image: cutWaist.second.image,
          x: cutWaist.second.x,
          y: cutWaist.second.y,
        };
      }
    }

    const searchR = Math.max(4, Math.round(lowerSkirt.image.width * 0.08));
    const cutL = lowerSkirt.x + findHairValleyX(lowerSkirt.image, lowerSkirt.image.width * 0.34, searchR);
    const cutR = lowerSkirt.x + findHairValleyX(lowerSkirt.image, lowerSkirt.image.width * 0.66, searchR);
    const hFeather = Math.max(3, Math.round(lowerSkirt.image.width * 0.03));

    const s1 = partitionPartByAxis(lowerSkirt, cutL, hFeather, (gx) => gx, false);
    if (!s1.first || !s1.second) {
      out.push(p);
      continue;
    }
    const midRight: Part = { ...lowerSkirt, image: s1.second.image, x: s1.second.x, y: s1.second.y };
    const s2 = partitionPartByAxis(midRight, cutR, hFeather, (gx) => gx, true);
    if (!s2.first || !s2.second) {
      out.push(p);
      continue;
    }

    const parentField = waistPart ? { parentId: 'skirt_waist' as const } : {};
    out.push({
      ...p,
      id: 'skirt_l',
      name: 'Left Skirt Panel',
      nameZh: '左裙摆',
      group: 'body',
      head: false,
      ...parentField,
      image: s1.first.image,
      x: s1.first.x,
      y: s1.first.y,
      z: Number((p.z - 0.03).toFixed(2)),
    });
    out.push({
      ...p,
      id: 'skirt_r',
      name: 'Right Skirt Panel',
      nameZh: '右裙摆',
      group: 'body',
      head: false,
      ...parentField,
      image: s2.second.image,
      x: s2.second.x,
      y: s2.second.y,
      z: Number((p.z - 0.02).toFixed(2)),
    });
    out.push({
      ...p,
      id: 'skirt_c',
      name: 'Center Skirt Panel',
      nameZh: '中裙摆',
      group: 'body',
      head: false,
      ...parentField,
      image: s2.first.image,
      x: s2.first.x,
      y: s2.first.y,
      z: p.z,
    });
    if (waistPart) {
      out.push(waistPart);
      addedIds.push('skirt_waist');
    }
    addedIds.push('skirt_l', 'skirt_c', 'skirt_r');
  }

  void layout;
  return { parts: out, addedIds };
}

/**
 * Finds the column `x` near `targetX` (within `[targetX - searchR, targetX + searchR]`) that minimizes
 * vertical opaque coverage — i.e., a natural valley between hair bangs locks.
 */
function findHairValleyX(img: RawImage, targetLocalX: number, searchR: number): number {
  const { width: w, height: h, data } = img;
  const x0 = Math.max(2, Math.floor(targetLocalX - searchR));
  const x1 = Math.min(w - 3, Math.ceil(targetLocalX + searchR));
  let bestX = Math.max(2, Math.min(w - 3, Math.round(targetLocalX)));
  let bestScore = Infinity;
  // Weight lower half of bangs heavily since lock tips separate cleanly near the bottom
  const yStart = Math.floor(h * 0.35);
  for (let x = x0; x <= x1; x++) {
    let colCount = 0;
    for (let y = yStart; y < h; y++) {
      if (data[(y * w + x) * 4 + 3] > 32) colCount++;
    }
    // Slight preference for staying close to targetX when coverage is flat
    const penalty = Math.abs(x - targetLocalX) * 0.15;
    const score = colCount + penalty;
    if (score < bestScore) {
      bestScore = score;
      bestX = x;
    }
  }
  return bestX;
}

/**
 * Stage 2 Pillar 4 — Multi-Strand Fine Hair Subdivision:
 *  - Splits `front_hair` into 3 independent bang locks (`front_hair_l`, `front_hair_c`, `front_hair_r`) along silhouette valleys.
 *  - Splits tall `hair_side_l` / `hair_side_r` locks into upper + hanging lower tips (`hair_side_l_low`, `hair_side_r_low`).
 *  - Splits wide `back_hair_low` into 3 fanned locks (`back_hair_low_l`, `back_hair_low_c`, `back_hair_low_r`).
 */
export function subdivideFineHairStrands(
  parts: Part[],
  layout: Layout,
  opts: FineHairStrandOptions = {},
): { parts: Part[]; addedIds: string[] } {
  const splitBangs = opts.splitBangs ?? true;
  const splitSideTips = opts.splitSideTips ?? true;
  const splitHairTips = opts.splitHairTips ?? true;
  const splitBackFan = opts.splitBackFan ?? true;

  const byId = new Map(parts.map((p) => [p.id, p]));
  const out: Part[] = [];
  const addedIds: string[] = [];

  for (const p of parts) {
    // 1. Front hair bangs -> left / center (`front_hair`) / right independent locks
    if (splitBangs && p.id === 'front_hair' && !byId.has('front_hair_l') && !byId.has('front_hair_r')) {
      if (p.image.width >= Math.max(48, layout.face.w * 0.72) && p.image.height >= 24) {
        const searchR = Math.max(4, Math.round(p.image.width * 0.09));
        const cutL = p.x + findHairValleyX(p.image, p.image.width * 0.34, searchR);
        const cutR = p.x + findHairValleyX(p.image, p.image.width * 0.66, searchR);
        const feather = Math.max(2, Math.round(p.image.width * 0.02));

        const splitLeft = partitionPartByAxis(p, cutL, feather, (gx) => gx, false);
        if (splitLeft.first && splitLeft.second) {
          const midRightPart: Part = { ...p, image: splitLeft.second.image, x: splitLeft.second.x, y: splitLeft.second.y };
          const splitRight = partitionPartByAxis(midRightPart, cutR, feather, (gx) => gx, true);
          if (splitRight.first && splitRight.second) {
            out.push({
              ...p,
              id: 'front_hair_l',
              name: 'Left Bangs',
              nameZh: '左刘海',
              group: 'hair',
              head: true,
              image: splitLeft.first.image,
              x: splitLeft.first.x,
              y: splitLeft.first.y,
              z: p.z,
            });
            out.push({
              ...p,
              id: 'front_hair_r',
              name: 'Right Bangs',
              nameZh: '右刘海',
              group: 'hair',
              head: true,
              image: splitRight.second.image,
              x: splitRight.second.x,
              y: splitRight.second.y,
              z: Number((p.z + 0.02).toFixed(2)),
            });
            out.push({
              ...p,
              id: 'front_hair',
              name: 'Center Bangs',
              nameZh: '中刘海',
              group: 'hair',
              head: true,
              image: splitRight.first.image,
              x: splitRight.first.x,
              y: splitRight.first.y,
              z: Number((p.z + 0.04).toFixed(2)),
            });
            addedIds.push('front_hair_l', 'front_hair_r');
            continue;
          }
        }
      }
    }

    // 2. Tall side hair -> upper + lower hanging tip
    const sideMatch = /^hair_side_([lr])$/i.exec(p.id);
    if (splitSideTips && sideMatch) {
      const side = sideMatch[1].toLowerCase();
      const lowId = `hair_side_${side}_low`;
      if (!byId.has(lowId) && p.image.height >= Math.max(54, layout.face.h * 0.85)) {
        const splitY = p.y + p.image.height * 0.56;
        const feather = Math.max(3, Math.round(p.image.height * 0.05));
        const res = partitionPartByAxis(p, splitY, feather, (_gx, gy) => gy, false);
        if (res.first && res.second) {
          out.push({
            ...p,
            id: lowId,
            name: side === 'l' ? 'Left Side Hair Tip' : 'Right Side Hair Tip',
            nameZh: side === 'l' ? '左侧发梢' : '右侧发梢',
            group: 'hair',
            head: true,
            parentId: p.id,
            image: res.second.image,
            x: res.second.x,
            y: res.second.y,
            z: Number((p.z - 0.04).toFixed(2)),
          });
          out.push({
            ...p,
            image: res.first.image,
            x: res.first.x,
            y: res.first.y,
          });
          addedIds.push(lowId);
          continue;
        }
      }
    }

    // 2B. Tall dedicated hair tip (`hair_tip_l` / `hair_tip_r`) -> upper tip + lower tip end for 2-stage whiplash physics
    const tipMatch = /^hair_tip_([lr])$/i.exec(p.id);
    if (splitHairTips && tipMatch) {
      const side = tipMatch[1].toLowerCase();
      const lowId = `hair_tip_${side}_low`;
      if (!byId.has(lowId) && p.image.height >= Math.max(56, layout.face.h * 0.72)) {
        const splitY = p.y + p.image.height * 0.54;
        const feather = Math.max(3, Math.round(p.image.height * 0.05));
        const res = partitionPartByAxis(p, splitY, feather, (_gx, gy) => gy, false);
        if (res.first && res.second) {
          out.push({
            ...p,
            id: lowId,
            name: side === 'l' ? 'Left Hair Tip End' : 'Right Hair Tip End',
            nameZh: side === 'l' ? '左发梢末端' : '右发梢末端',
            group: 'hair',
            head: true,
            parentId: p.id,
            image: res.second.image,
            x: res.second.x,
            y: res.second.y,
            z: Number((p.z - 0.04).toFixed(2)),
          });
          out.push({
            ...p,
            image: res.first.image,
            x: res.first.x,
            y: res.first.y,
          });
          addedIds.push(lowId);
          continue;
        }
      }
    }

    // 3A. Long whole `back_hair` without an existing `back_hair_low` (e.g. Nano Banana Fine/Ultra):
    // separate upper crown/behind-head mass from lower hanging back hair and fan lower into 3 swinging locks.
    if (
      splitBackFan &&
      p.id === 'back_hair' &&
      !byId.has('back_hair_low') &&
      !byId.has('back_hair_low_l') &&
      !byId.has('back_hair_low_r') &&
      p.image.width >= Math.max(60, layout.face.w * 0.9) &&
      p.y + p.image.height > layout.neckY + layout.face.h * 0.45 &&
      p.image.height >= Math.max(80, layout.face.h * 1.15)
    ) {
      const splitY = Math.max(p.y + p.image.height * 0.42, Math.min(p.y + p.image.height * 0.62, layout.neckY + layout.face.h * 0.14));
      const vFeather = Math.max(3, Math.round(p.image.height * 0.04));
      const vSplit = partitionPartByAxis(p, splitY, vFeather, (_gx, gy) => gy, false);
      if (vSplit.first && vSplit.second && vSplit.second.image.width >= Math.max(60, layout.face.w * 0.85) && vSplit.second.image.height >= 32) {
        const lowerPart: Part = { ...p, image: vSplit.second.image, x: vSplit.second.x, y: vSplit.second.y };
        const cutL = lowerPart.x + lowerPart.image.width * 0.34;
        const cutR = lowerPart.x + lowerPart.image.width * 0.66;
        const hFeather = Math.max(3, Math.round(lowerPart.image.width * 0.03));
        const s1 = partitionPartByAxis(lowerPart, cutL, hFeather, (gx) => gx, false);
        if (s1.first && s1.second) {
          const rest: Part = { ...lowerPart, image: s1.second.image, x: s1.second.x, y: s1.second.y };
          const s2 = partitionPartByAxis(rest, cutR, hFeather, (gx) => gx, true);
          if (s2.first && s2.second) {
            out.push({
              ...p,
              id: 'back_hair_low_l',
              name: 'Left Back Hair Tips',
              nameZh: '左后发梢',
              group: 'hair',
              head: true,
              parentId: 'back_hair',
              image: s1.first.image,
              x: s1.first.x,
              y: s1.first.y,
              z: Number((p.z - 0.03).toFixed(2)),
            });
            out.push({
              ...p,
              id: 'back_hair_low_r',
              name: 'Right Back Hair Tips',
              nameZh: '右后发梢',
              group: 'hair',
              head: true,
              parentId: 'back_hair',
              image: s2.second.image,
              x: s2.second.x,
              y: s2.second.y,
              z: Number((p.z - 0.02).toFixed(2)),
            });
            out.push({
              ...p,
              id: 'back_hair_low',
              name: 'Center Back Hair Tips',
              nameZh: '中后发梢',
              group: 'hair',
              head: true,
              parentId: 'back_hair',
              image: s2.first.image,
              x: s2.first.x,
              y: s2.first.y,
              z: Number((p.z - 0.01).toFixed(2)),
            });
            out.push({
              ...p,
              image: vSplit.first.image,
              x: vSplit.first.x,
              y: vSplit.first.y,
            });
            addedIds.push('back_hair_low_l', 'back_hair_low', 'back_hair_low_r');
            continue;
          }
        }
      }
    }

    // 3B. Wide back_hair_low -> 3 fanned back-hair tip locks (`back_hair_low_l`, canonical `back_hair_low`, `back_hair_low_r`)
    if (
      splitBackFan &&
      p.id === 'back_hair_low' &&
      !byId.has('back_hair_low_l') &&
      !byId.has('back_hair_low_r') &&
      p.image.width >= Math.max(60, layout.face.w * 0.9) &&
      p.image.height >= 36
    ) {
      const cutL = p.x + p.image.width * 0.34;
      const cutR = p.x + p.image.width * 0.66;
      const feather = Math.max(3, Math.round(p.image.width * 0.03));
      const s1 = partitionPartByAxis(p, cutL, feather, (gx) => gx, false);
      if (s1.first && s1.second) {
        const rest: Part = { ...p, image: s1.second.image, x: s1.second.x, y: s1.second.y };
        const s2 = partitionPartByAxis(rest, cutR, feather, (gx) => gx, true);
        if (s2.first && s2.second) {
          out.push({
            ...p,
            id: 'back_hair_low_l',
            name: 'Left Back Hair Tips',
            nameZh: '左后发梢',
            group: 'hair',
            head: true,
            parentId: 'back_hair',
            image: s1.first.image,
            x: s1.first.x,
            y: s1.first.y,
            z: Number((p.z - 0.02).toFixed(2)),
          });
          out.push({
            ...p,
            id: 'back_hair_low_r',
            name: 'Right Back Hair Tips',
            nameZh: '右后发梢',
            group: 'hair',
            head: true,
            parentId: 'back_hair',
            image: s2.second.image,
            x: s2.second.x,
            y: s2.second.y,
            z: Number((p.z - 0.01).toFixed(2)),
          });
          out.push({
            ...p,
            id: 'back_hair_low',
            name: 'Center Back Hair Tips',
            nameZh: '中后发梢',
            group: 'hair',
            head: true,
            parentId: 'back_hair',
            image: s2.first.image,
            x: s2.first.x,
            y: s2.first.y,
            z: p.z,
          });
          addedIds.push('back_hair_low_l', 'back_hair_low_r');
          continue;
        }
      }
    }

    out.push(p);
  }

  return { parts: out, addedIds };
}

/** Paints a glossy anime teardrop onto a small RGBA image. */
function renderTeardrop(size: number, rgb: [number, number, number]): RawImage {
  const w = Math.max(12, Math.round(size * 0.72));
  const h = Math.max(16, Math.round(size));
  const img = createImage(w, h);
  for (let y = 0; y < h; y++) {
    const ny = (y / Math.max(1, h - 1)) * 2 - 1; // -1 top tip .. +1 bottom round
    for (let x = 0; x < w; x++) {
      const nx = (x / Math.max(1, w - 1)) * 2 - 1;
      // Teardrop width narrows smoothly toward top tip
      const widthScale = ny < 0.2 ? Math.max(0.06, ((ny + 1) / 1.2) * 0.92) : Math.sqrt(Math.max(0, 1 - Math.pow((ny - 0.2) / 0.8, 2)));
      const d = Math.abs(nx) / Math.max(0.05, widthScale);
      const edgeA = 1 - smoothstep(0.78, 1.0, d);
      const topA = smoothstep(-1.0, -0.82, ny);
      const a = Math.round(edgeA * topA * 228);
      if (a <= 0) continue;
      // Specular inner glint
      const glint = 1 - smoothstep(0.08, 0.34, Math.hypot(nx + 0.22, ny - 0.12));
      const rim = smoothstep(0.62, 0.92, d);
      const o = (y * w + x) * 4;
      img.data[o] = Math.min(255, Math.round(rgb[0] * (1 - rim * 0.28) + glint * 140));
      img.data[o + 1] = Math.min(255, Math.round(rgb[1] * (1 - rim * 0.2) + glint * 110));
      img.data[o + 2] = Math.min(255, Math.round(rgb[2] * (1 - rim * 0.1) + glint * 60));
      img.data[o + 3] = a;
    }
  }
  padAlphaEdges(img, 2, 12);
  return img;
}

/** Paints a classic anime 4-corner curved anger vein symbol (`💢`). */
function renderAngerMark(size: number): RawImage {
  const s = Math.max(18, Math.round(size));
  const img = createImage(s, s);
  const cx = (s - 1) / 2;
  const cy = (s - 1) / 2;
  const half = s * 0.42;
  const stroke = Math.max(1.8, s * 0.095);
  const gap = s * 0.14;
  const curveR = s * 0.28;

  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      // Fold symmetrically into first quadrant
      const ax = Math.abs(x - cx);
      const ay = Math.abs(y - cy);
      if (ax > half || ay > half) continue;
      // Quarter-circle arc centered at (gap + curveR, gap + curveR) curving away from origin
      const dArc = Math.abs(Math.hypot(ax - (gap + curveR), ay - (gap + curveR)) - curveR);
      // Trim arc smoothly outside the inner corner quadrant
      const inArcBox = ax <= gap + curveR + stroke && ay <= gap + curveR + stroke;
      if (!inArcBox) continue;
      const a = Math.round((1 - smoothstep(stroke * 0.55, stroke * 1.15, dArc)) * 245);
      if (a <= 0) continue;
      const o = (y * s + x) * 4;
      img.data[o] = 242;
      img.data[o + 1] = 68;
      img.data[o + 2] = 86;
      img.data[o + 3] = a;
    }
  }
  padAlphaEdges(img, 2, 12);
  return img;
}

/** Paints two crisp 4-point anime sparkle stars (`✦`). */
function renderSparklePair(size: number): RawImage {
  const w = Math.max(24, Math.round(size * 1.3));
  const h = Math.max(20, Math.round(size));
  const img = createImage(w, h);
  const stars = [
    { cx: w * 0.36, cy: h * 0.46, r: size * 0.44 },
    { cx: w * 0.78, cy: h * 0.28, r: size * 0.24 },
  ];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let best = 0;
      for (const st of stars) {
        const dx = Math.abs(x - st.cx) / Math.max(1, st.r);
        const dy = Math.abs(y - st.cy) / Math.max(1, st.r);
        // 4-point astroid SDF: (dx^0.55 + dy^0.55) <= 1
        const d = Math.pow(dx, 0.55) + Math.pow(dy, 0.55);
        const a = 1 - smoothstep(0.75, 1.05, d);
        if (a > best) best = a;
      }
      const alpha = Math.round(best * 245);
      if (alpha <= 0) continue;
      const o = (y * w + x) * 4;
      img.data[o] = 255;
      img.data[o + 1] = Math.round(236 + best * 19);
      img.data[o + 2] = Math.round(168 + best * 87);
      img.data[o + 3] = alpha;
    }
  }
  padAlphaEdges(img, 2, 12);
  return img;
}

/** Paints a soft glossy anime floating heart (`♥`). */
function renderHeart(size: number): RawImage {
  const s = Math.max(18, Math.round(size));
  const img = createImage(s, s);
  for (let y = 0; y < s; y++) {
    const ny = 1 - (y / Math.max(1, s - 1)) * 2; // +1 top .. -1 bottom
    for (let x = 0; x < s; x++) {
      const nx = (x / Math.max(1, s - 1)) * 2 - 1;
      const sx = nx * 1.25;
      const sy = ny * 1.25 + 0.12;
      // Implicit heart equation: (x^2 + y^2 - 1)^3 - x^2 * y^3 <= 0
      const q = sx * sx + sy * sy - 1;
      const f = q * q * q - sx * sx * sy * sy * sy;
      const a = Math.round((1 - smoothstep(-0.08, 0.14, f)) * 238);
      if (a <= 0) continue;
      const glint = 1 - smoothstep(0.1, 0.42, Math.hypot(nx + 0.28, ny - 0.3));
      const o = (y * s + x) * 4;
      img.data[o] = 255;
      img.data[o + 1] = Math.min(255, Math.round(118 + glint * 115));
      img.data[o + 2] = Math.min(255, Math.round(158 + glint * 85));
      img.data[o + 3] = a;
    }
  }
  padAlphaEdges(img, 2, 12);
  return img;
}

/**
 * Stage 2 Pillar 5 — Expression FX Parts:
 * Generates crisp procedural anime expression overlays (`fx_tears_l/r`, `fx_sweat`, `fx_anger`,
 * `fx_sparkle`, `fx_heart`, `fx_gloom`) anchored to the character's face & eye boxes.
 * All are marked as dynamic variants (alpha=0 at rest, hidden by default in Cubism PSD) and
 * automatically driven by expressions & sliders (`ParamFxTear`, `ParamFxSweat`, `ParamFxAnger`,
 * `ParamFxSparkle`, `ParamFxHeart`, `ParamFxGloom`).
 */
export function deriveExpressionFxLayers(
  parts: Part[],
  layout: Layout,
  opts: ExpressionFxOptions = {},
): { parts: Part[]; addedIds: string[] } {
  if (opts.enabled === false) return { parts, addedIds: [] };
  const allow = opts.kinds ? new Set<FxKind>(opts.kinds) : null;
  const want = (k: FxKind) => !allow || allow.has(k);
  const byId = new Map(parts.map((p) => [p.id, p]));
  const out = [...parts];
  const addedIds: string[] = [];

  const face = byId.get('face') ?? byId.get('face_base');
  const maxHeadZ = parts.reduce((m, p) => (p.head ? Math.max(m, p.z) : m), 12);
  const fxZ = Number((maxHeadZ + 1.2).toFixed(2));
  const fw = Math.max(32, layout.face.w);
  const fh = Math.max(32, layout.face.h);
  const fx = layout.face.x;
  const fy = layout.face.y;

  // 1. Tears (`fx_tears_l`, `fx_tears_r`) anchored beneath outer lower corners of eyeL / eyeR
  const tearSize = Math.max(14, Math.round(Math.max(layout.eyeL.h, layout.eyeR.h) * 0.82));
  if (want('tear') && !byId.has('fx_tears_l')) {
    const img = renderTeardrop(tearSize, [156, 218, 255]);
    out.push({
      id: 'fx_tears_l',
      name: 'Left Tear',
      nameZh: '左眼泪滴',
      group: 'fx',
      head: true,
      depth: 1.02,
      image: img,
      x: Math.round(layout.eyeL.x + layout.eyeL.w * 0.08 - img.width / 2),
      y: Math.round(layout.eyeL.y + layout.eyeL.h * 0.78),
      z: fxZ,
    });
    addedIds.push('fx_tears_l');
  }
  if (want('tear') && !byId.has('fx_tears_r')) {
    const img = renderTeardrop(tearSize, [156, 218, 255]);
    out.push({
      id: 'fx_tears_r',
      name: 'Right Tear',
      nameZh: '右眼泪滴',
      group: 'fx',
      head: true,
      depth: 1.02,
      image: img,
      x: Math.round(layout.eyeR.x + layout.eyeR.w * 0.92 - img.width / 2),
      y: Math.round(layout.eyeR.y + layout.eyeR.h * 0.78),
      z: fxZ,
    });
    addedIds.push('fx_tears_r');
  }

  // 2. Sweat drop (`fx_sweat`) at upper-right temple
  if (want('sweat') && !byId.has('fx_sweat')) {
    const img = renderTeardrop(Math.max(18, Math.round(fw * 0.2)), [132, 206, 255]);
    out.push({
      id: 'fx_sweat',
      name: 'Sweat Drop',
      nameZh: '汗滴',
      group: 'fx',
      head: true,
      depth: 1.24,
      image: img,
      x: Math.round(fx + fw * 0.88 - img.width / 2),
      y: Math.round(fy + fh * 0.14),
      z: Number((fxZ + 0.05).toFixed(2)),
    });
    addedIds.push('fx_sweat');
  }

  // 3. Anger cross-vein (`fx_anger`) at upper-left forehead / temple
  if (want('anger') && !byId.has('fx_anger')) {
    const img = renderAngerMark(Math.max(20, Math.round(fw * 0.22)));
    out.push({
      id: 'fx_anger',
      name: 'Anger Mark',
      nameZh: '怒筋标记',
      group: 'fx',
      head: true,
      depth: 1.26,
      image: img,
      x: Math.round(fx + fw * 0.14 - img.width / 2),
      y: Math.round(fy + fh * 0.08),
      z: Number((fxZ + 0.1).toFixed(2)),
    });
    addedIds.push('fx_anger');
  }

  // 4. Floating Sparkles (`fx_sparkle`, blendMode: 'add') flanking upper-right face
  if (want('sparkle') && !byId.has('fx_sparkle')) {
    const img = renderSparklePair(Math.max(24, Math.round(fw * 0.28)));
    out.push({
      id: 'fx_sparkle',
      name: 'Sparkle FX',
      nameZh: '闪光特效',
      group: 'fx',
      head: true,
      depth: 1.28,
      blendMode: 'add',
      image: img,
      x: Math.round(fx + fw * 0.96 - img.width * 0.35),
      y: Math.round(fy + fh * 0.24),
      z: Number((fxZ + 0.15).toFixed(2)),
    });
    addedIds.push('fx_sparkle');
  }

  // 5. Floating Heart (`fx_heart`) beside upper-left head
  if (want('heart') && !byId.has('fx_heart')) {
    const img = renderHeart(Math.max(20, Math.round(fw * 0.24)));
    out.push({
      id: 'fx_heart',
      name: 'Heart FX',
      nameZh: '爱心特效',
      group: 'fx',
      head: true,
      depth: 1.28,
      image: img,
      x: Math.round(fx - img.width * 0.35),
      y: Math.round(fy + fh * 0.2),
      z: Number((fxZ + 0.2).toFixed(2)),
    });
    addedIds.push('fx_heart');
  }

  // 6. Forehead Gloom Shadow (`fx_gloom`, multiply, clipped to `face`)
  if (want('gloom') && !byId.has('fx_gloom') && face && face.image.width >= 16 && face.image.height >= 16) {
    const gw = face.image.width;
    const gh = Math.max(8, Math.round(face.image.height * 0.58));
    const gImg = createImage(gw, gh);
    for (let y = 0; y < gh; y++) {
      const t = 1 - smoothstep(0.05, 1.0, y / Math.max(1, gh - 1));
      const a = Math.round(t * 175);
      if (a <= 0) continue;
      const row = y * gw;
      for (let x = 0; x < gw; x++) {
        if (face.image.data[(row + x) * 4 + 3] < 24) continue;
        const o = (row + x) * 4;
        gImg.data[o] = 56;
        gImg.data[o + 1] = 62;
        gImg.data[o + 2] = 112;
        gImg.data[o + 3] = a;
      }
    }
    const trimmed = trimTransparent(gImg);
    if (trimmed) {
      padAlphaEdges(trimmed.image, 2, 8);
      out.push({
        id: 'fx_gloom',
        name: 'Gloom Shadow',
        nameZh: '黑脸阴影',
        group: 'fx',
        head: true,
        depth: (face.depth ?? 0.5) + 0.04,
        clippingId: face.id,
        blendMode: 'multiply',
        parentId: face.id,
        image: trimmed.image,
        x: face.x + trimmed.dx,
        y: face.y + trimmed.dy,
        z: Number((face.z + 0.22).toFixed(2)),
      });
      addedIds.push('fx_gloom');
    }
  }

  return { parts: out, addedIds };
}

/** Returns true if a model currently has the procedural expression FX layer(s) for `kind` mounted. */
export function hasExpressionFx(parts: readonly Pick<Part, 'id'>[], kind: FxKind): boolean {
  const ids = FX_PART_IDS[kind];
  const existing = new Set(parts.map((p) => p.id.toLowerCase()));
  return ids.some((id) => existing.has(id));
}

/**
 * Adds or removes one procedural expression FX add-on (`tear`, `sweat`, `anger`, `sparkle`, `heart`, `gloom`)
 * on a live model's parts array with zero GPU/API cost.
 */
export function toggleExpressionFx(parts: Part[], layout: Layout, kind: FxKind, enabled: boolean): Part[] {
  const targetIds = new Set(FX_PART_IDS[kind]);
  if (!enabled) {
    return parts.filter((p) => !targetIds.has(p.id.toLowerCase()));
  }
  const { parts: next } = deriveExpressionFxLayers(parts, layout, { enabled: true, kinds: [kind] });
  return next;
}

/**
 * Unified Stage 2 Commercial Recursive Subdivision Pipeline:
 * Expands a clean Stage 1 / hybrid backbone stack (~25–35 layers) into a 50–85 layer commercial-grade
 * Live2D rig with multi-layer clipped eyes, continuous layered mouth (cavity/teeth/tongue/upper-lower lips),
 * articulated arms (upper/forearm/hand), and multi-strand fine hair locks.
 * Non-artwork procedural expression FX (`opts.fx`) are OFF by default and added on demand in the editor.
 */
export function applyCommercialStage2(
  parts: Part[],
  layout: Layout,
  source: RawImage,
  opts: CommercialStage2Options = {},
): CommercialStage2Result {
  let cur = parts;
  const stats: CommercialStage2Stats = {
    armParts: [],
    eyeParts: [],
    fxParts: [],
    hairParts: [],
    legParts: [],
    mouthParts: [],
    skirtParts: [],
  };

  if (opts.eyes !== false) {
    const res = subdivideCommercialEyes(cur, layout, source, opts.eyes ?? {});
    cur = res.parts;
    stats.eyeParts.push(...res.addedIds);
  }
  if (opts.mouth !== false) {
    const res = subdivideCommercialMouth(cur, layout, opts.mouth ?? {});
    cur = res.parts;
    stats.mouthParts.push(...res.addedIds);
  }
  if (opts.arms !== false) {
    const res = subdivideArticulatedArms(cur, layout, opts.arms ?? {});
    cur = res.parts;
    stats.armParts.push(...res.addedIds);
  }
  if (opts.legs !== false) {
    const res = subdivideArticulatedLegs(cur, layout, opts.legs ?? {});
    cur = res.parts;
    stats.legParts.push(...res.addedIds);
  }
  if (opts.skirt !== false) {
    const backRes = separateBackSkirt(cur, layout, { source });
    cur = backRes.parts;
    if (backRes.addedBackSkirt) stats.skirtParts.push('skirt_back');
    const res = subdivideLayeredSkirt(cur, layout, opts.skirt ?? {});
    cur = res.parts;
    stats.skirtParts.push(...res.addedIds);
  }
  if (opts.fineHair !== false) {
    const res = subdivideFineHairStrands(cur, layout, opts.fineHair ?? {});
    cur = res.parts;
    stats.hairParts.push(...res.addedIds);
  }
  if (opts.fx && opts.fx.enabled !== false) {
    const res = deriveExpressionFxLayers(cur, layout, opts.fx);
    cur = res.parts;
    stats.fxParts.push(...res.addedIds);
  }

  return { parts: cur, stats };
}
