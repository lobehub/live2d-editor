import { bboxOfMask, clampBox, cropImage, createImage, downscale, fillSoft, inpaint } from './image.ts';
import type { Box, Layout, Part, PartId, RawImage } from './types.ts';

/** order matters: index+1 is the id written into the ownership map */
export const PART_IDS: PartId[] = [
  'back_hair',
  'twintail_l',
  'twintail_r',
  'body',
  'face',
  'eye_l',
  'eye_r',
  'mouth',
  'front_hair',
];

export const PART_Z: Record<PartId, number> = {
  back_hair: 1,
  twintail_l: 2,
  twintail_r: 2,
  body: 3,
  face: 7,
  eye_l: 9,
  eye_r: 9,
  mouth: 9,
  front_hair: 11,
};

export const PART_NAMES: Record<PartId, string> = {
  back_hair: 'Back hair',
  twintail_l: 'Twintail L',
  twintail_r: 'Twintail R',
  body: 'Body',
  face: 'Face',
  eye_l: 'Eye L',
  eye_r: 'Eye R',
  mouth: 'Mouth',
  front_hair: 'Front hair',
};

/** colours used by the mask overlay in the split inspector (RGB) */
export const PART_COLORS: Record<PartId, [number, number, number]> = {
  back_hair: [120, 90, 220],
  twintail_l: [80, 160, 255],
  twintail_r: [60, 210, 230],
  body: [255, 170, 60],
  face: [255, 120, 150],
  eye_l: [70, 230, 120],
  eye_r: [150, 240, 60],
  mouth: [255, 60, 60],
  front_hair: [200, 90, 255],
};

// ---------------------------------------------------------------------------
// colour helpers
// ---------------------------------------------------------------------------

export function isSkin(r: number, g: number, b: number): boolean {
  if (r < 130) return false;
  if (r >= g && g > b) {
    const d = r - b;
    // very pale rosy/porcelain anime skin has subtle red-over-green warmth (r-g >= 6 and pinker than cream/beige fabric)
    const porcelain = r >= 195 && r - g >= 6 && r - g > (g - b) * 1.5;
    if (d < (porcelain ? 8 : 14) || d > 130) return false;
    const gr = g / r;
    return gr > 0.62 && gr < 0.975;
  }
  // pale cool/rosy anime skin under lavender or neutral lighting (red still strictly leads, low saturation)
  if (r >= 150 && r > g && r > b && b >= g) {
    const rg = r - g;
    const rb = r - b;
    const bg = b - g;
    return rg >= 6 && rg <= 30 && rb >= 2 && bg <= 9;
  }
  return false;
}

function hsv(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, max === 0 ? 0 : d / max, max / 255];
}

function isVividPink(r: number, g: number, b: number): boolean {
  const [h, s, v] = hsv(r, g, b);
  return s > 0.5 && v > 0.55 && (h > 300 || h < 10);
}

// ---------------------------------------------------------------------------
// foreground
// ---------------------------------------------------------------------------

/**
 * Foreground mask (`1` = character, `0` = background).
 * Uses alpha when present; for opaque illustrations, clusters border colors (supporting both single-color
 * backdrops and bimodal/framed backgrounds such as dark posters padded onto white canvases), flood-fills from
 * the borders while protecting pale legs at the bottom-center, clears flat enclosed backdrop pockets (e.g.
 * akimbo arm loops), and drops tiny disconnected corner watermark specks.
 */
export function extractForeground(img: RawImage): Uint8Array {
  const { width: w, height: h, data } = img;
  const mask = new Uint8Array(w * h);
  let transparent = 0;
  for (let i = 0; i < w * h; i++) if (data[i * 4 + 3] < 250) transparent++;
  if (transparent > w * h * 0.02) {
    for (let i = 0; i < w * h; i++) mask[i] = data[i * 4 + 3] > 24 ? 1 : 0;
    return mask;
  }

  // 1. Cluster border pixels (top, left, right, plus outer 15% of bottom so standing legs do not skew the palette)
  const bins = new Map<string, { n: number; sb: number; sg: number; sr: number }>();
  let borderTotal = 0;
  const sample = (x: number, y: number) => {
    const o = (y * w + x) * 4;
    const r = data[o];
    const g = data[o + 1];
    const b = data[o + 2];
    const k = `${r >> 4},${g >> 4},${b >> 4}`;
    let c = bins.get(k);
    if (!c) {
      c = { n: 0, sb: 0, sg: 0, sr: 0 };
      bins.set(k, c);
    }
    c.n++;
    c.sr += r;
    c.sg += g;
    c.sb += b;
    borderTotal++;
  };
  for (let x = 0; x < w; x++) sample(x, 0);
  for (let y = 1; y < h - 1; y++) {
    sample(0, y);
    sample(w - 1, y);
  }
  const bMargin = Math.max(1, Math.round(w * 0.15));
  for (let x = 0; x < bMargin; x++) sample(x, h - 1);
  for (let x = w - bMargin; x < w; x++) sample(x, h - 1);

  const rawBins = [...bins.values()]
    .map((c) => ({ b: c.sb / c.n, g: c.sg / c.n, n: c.n, r: c.sr / c.n }))
    .sort((a, b) => b.n - a.n);

  const merged: { b: number; g: number; n: number; r: number }[] = [];
  for (const bin of rawBins) {
    const hit = merged.find((m) => Math.hypot(bin.r - m.r, bin.g - m.g, bin.b - m.b) < 34);
    if (hit) {
      const tot = hit.n + bin.n;
      hit.r = (hit.r * hit.n + bin.r * bin.n) / tot;
      hit.g = (hit.g * hit.n + bin.g * bin.n) / tot;
      hit.b = (hit.b * hit.n + bin.b * bin.n) / tot;
      hit.n = tot;
    } else {
      merged.push({ ...bin });
    }
  }
  merged.sort((a, b) => b.n - a.n);

  const bgClusters: { b: number; g: number; n: number; r: number }[] = [];
  for (const c of merged) {
    if (bgClusters.length === 0 || (bgClusters.length < 3 && c.n / Math.max(1, borderTotal) >= 0.12)) {
      if (bgClusters.every((e) => Math.hypot(c.r - e.r, c.g - e.g, c.b - e.b) >= 42)) {
        bgClusters.push(c);
      }
    }
  }
  if (bgClusters.length === 0) return mask;

  const tol = bgClusters.length > 1 ? 34 : 38;
  const matches = (idx: number, c: { b: number; g: number; r: number }, maxDist: number): boolean => {
    const o = idx * 4;
    return Math.hypot(data[o] - c.r, data[o + 1] - c.g, data[o + 2] - c.b) < maxDist;
  };

  // 2. Flood-fill each dominant background cluster independently from the 4 borders so a dark backdrop
  // adjacent to pale skin or white fur can never jump across into an unrelated bright border cluster.
  const bg = new Uint8Array(w * h);
  const bgClusterArea = new Int32Array(bgClusters.length);
  const stack = new Int32Array(w * h);
  for (let k = 0; k < bgClusters.length; k++) {
    const c = bgClusters[k];
    const visited = new Uint8Array(w * h);
    let sp = 0;
    const seed = (x: number, y: number, skipSkin = false) => {
      const i = y * w + x;
      if (bg[i] || visited[i]) return;
      const o = i * 4;
      if (skipSkin && isSkin(data[o], data[o + 1], data[o + 2])) return;
      if (matches(i, c, tol)) {
        visited[i] = 1;
        bg[i] = 1;
        bgClusterArea[k]++;
        stack[sp++] = i;
      }
    };
    for (let x = 0; x < w; x++) {
      seed(x, 0);
      // Avoid seeding upward through pale skin/leg highlights touching the bottom-center border
      seed(x, h - 1, x > w * 0.12 && x < w * 0.88);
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
  }

  // 2b. Clean 1-2px anti-aliased transition seams sandwiched between dual background colors (e.g. white frame | black poster)
  if (bgClusters.length > 1) {
    const seamBg = new Uint8Array(bg);
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const i = row + x;
        if (bg[i]) continue;
        let bgN = 0;
        if (bg[i - 1]) bgN++;
        if (bg[i + 1]) bgN++;
        if (bg[i - w]) bgN++;
        if (bg[i + w]) bgN++;
        if (bgN >= 3) seamBg[i] = 1;
      }
    }
    bg.set(seamBg);
  }

  // 3. Detect enclosed neutral backdrop pockets (e.g. akimbo arm loop, hair gaps, leg gaps)
  const majorBg = bgClusters
    .map((c, k) => ({ area: bgClusterArea[k], c, k }))
    .filter((x) => x.area >= w * h * 0.08);
  if (majorBg.length > 0) {
    const seen = new Uint8Array(w * h);
    const minPocket = Math.max(64, Math.round(w * h * 0.00025));
    for (const { c } of majorBg) {
      const chroma = Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b);
      if (chroma > 28) continue;
      for (let start = 0; start < w * h; start++) {
        if (bg[start] || seen[start]) continue;
        const o0 = start * 4;
        if (Math.hypot(data[o0] - c.r, data[o0 + 1] - c.g, data[o0 + 2] - c.b) > 12) continue;
        let qh = 0;
        const comp: number[] = [];
        seen[start] = 1;
        stack[qh++] = start;
        let sr = 0;
        let sg = 0;
        let sb = 0;
        while (qh > 0) {
          const i = stack[--qh];
          comp.push(i);
          const o = i * 4;
          sr += data[o];
          sg += data[o + 1];
          sb += data[o + 2];
          const x = i % w;
          const y = (i / w) | 0;
          const tryN = (ni: number) => {
            if (bg[ni] || seen[ni]) return;
            const no = ni * 4;
            if (Math.hypot(data[no] - c.r, data[no + 1] - c.g, data[no + 2] - c.b) <= 12) {
              seen[ni] = 1;
              stack[qh++] = ni;
            }
          };
          if (x > 0) tryN(i - 1);
          if (x < w - 1) tryN(i + 1);
          if (y > 0) tryN(i - w);
          if (y < h - 1) tryN(i + w);
        }
        if (comp.length >= minPocket) {
          const mr = sr / comp.length;
          const mg = sg / comp.length;
          const mb = sb / comp.length;
          if (Math.hypot(mr - c.r, mg - c.g, mb - c.b) <= 6) {
            for (const idx of comp) bg[idx] = 1;
          }
        }
      }
    }
  }

  for (let i = 0; i < w * h; i++) mask[i] = bg[i] ? 0 : 1;

  // 4. Drop tiny disconnected corner watermark/signature specks (< 0.4% of main character area)
  const seenFg = new Uint8Array(w * h);
  const fgComps: number[][] = [];
  for (let start = 0; start < w * h; start++) {
    if (!mask[start] || seenFg[start]) continue;
    let qh = 0;
    const pixels: number[] = [];
    seenFg[start] = 1;
    stack[qh++] = start;
    while (qh > 0) {
      const i = stack[--qh];
      pixels.push(i);
      const x = i % w;
      const y = (i / w) | 0;
      const tryN = (ni: number) => {
        if (mask[ni] && !seenFg[ni]) {
          seenFg[ni] = 1;
          stack[qh++] = ni;
        }
      };
      if (x > 0) tryN(i - 1);
      if (x < w - 1) tryN(i + 1);
      if (y > 0) tryN(i - w);
      if (y < h - 1) tryN(i + w);
    }
    fgComps.push(pixels);
  }
  if (fgComps.length > 1) {
    fgComps.sort((a, b) => b.length - a.length);
    const mainArea = fgComps[0].length;
    for (let k = 1; k < fgComps.length; k++) {
      const comp = fgComps[k];
      let minX = w;
      let maxX = 0;
      let minY = h;
      let maxY = 0;
      for (const idx of comp) {
        const x = idx % w;
        const y = (idx / w) | 0;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      const inCorner =
        (maxX < w * 0.25 || minX > w * 0.75) &&
        (maxY < h * 0.25 || minY > h * 0.75);
      const limit = inCorner ? Math.max(64, mainArea * 0.015) : Math.max(64, mainArea * 0.004);
      if (comp.length < limit) {
        for (const idx of comp) mask[idx] = 0;
      }
    }
  }

  return mask;
}

/**
 * Normalizes an opaque illustration with a dark, colored, framed, or corner-watermarked background onto a
 * clean pure-white `#ffffff` backdrop (with a 1px anti-aliased boundary feather) so AI layer splitters
 * receive a studio-clean reference sheet. Returns the original image untouched when it already has alpha
 * transparency or a clean plain white background.
 */
export function cleanReferenceBackground(img: RawImage): { changed: boolean; image: RawImage } {
  const { width: w, height: h, data } = img;
  let transparent = 0;
  for (let i = 0; i < w * h; i++) if (data[i * 4 + 3] < 250) transparent++;
  if (transparent > w * h * 0.02) return { changed: false, image: img };

  const fg = extractForeground(img);
  let fgCount = 0;
  let bgNonWhite = 0;
  let bgTotal = 0;
  for (let i = 0; i < w * h; i++) {
    if (fg[i]) {
      fgCount++;
    } else {
      bgTotal++;
      const o = i * 4;
      if (data[o] < 240 || data[o + 1] < 240 || data[o + 2] < 240) bgNonWhite++;
    }
  }
  const fgRatio = fgCount / Math.max(1, w * h);
  // Skip edge-to-edge portraits where background removal would risk clipping real artwork,
  // or inputs whose background is already pure white.
  if (fgRatio < 0.08 || fgRatio > 0.90 || bgTotal === 0 || bgNonWhite / bgTotal < 0.02) {
    return { changed: false, image: img };
  }

  const out = createImage(w, h);
  const od = out.data;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      const o = i * 4;
      if (!fg[i]) {
        od[o] = 255;
        od[o + 1] = 255;
        od[o + 2] = 255;
        od[o + 3] = 255;
        continue;
      }
      // Softly blend 1px outer silhouette pixels touching dark/colored background onto white to suppress halos
      let bgN = 0;
      if (x > 0 && !fg[i - 1]) bgN++;
      if (x + 1 < w && !fg[i + 1]) bgN++;
      if (y > 0 && !fg[i - w]) bgN++;
      if (y + 1 < h && !fg[i + w]) bgN++;
      if (bgN > 0) {
        const wFg = 1 - bgN * 0.14;
        od[o] = Math.round(data[o] * wFg + 255 * (1 - wFg));
        od[o + 1] = Math.round(data[o + 1] * wFg + 255 * (1 - wFg));
        od[o + 2] = Math.round(data[o + 2] * wFg + 255 * (1 - wFg));
        od[o + 3] = 255;
      } else {
        od[o] = data[o];
        od[o + 1] = data[o + 1];
        od[o + 2] = data[o + 2];
        od[o + 3] = 255;
      }
    }
  }
  return { changed: true, image: out };
}

/**
 * Produces a transparent RGBA foreground cutout of an opaque character illustration (removing solid white,
 * dark, colored, bimodal/framed backdrops, enclosed backdrop pockets, and corner signatures) while keeping
 * exact canvas dimensions so normalised `[0..1000]` analysis boxes remain aligned.
 * Boundary pixels are softly feathered and colour-decontaminated from interior neighbours to avoid dark/white fringes.
 */
export function extractForegroundCutout(img: RawImage): { changed: boolean; image: RawImage } {
  const { width: w, height: h, data } = img;
  let transparent = 0;
  for (let i = 0; i < w * h; i++) if (data[i * 4 + 3] < 250) transparent++;
  if (transparent > w * h * 0.02) return { changed: false, image: img };

  const fg = extractForeground(img);
  let fgCount = 0;
  for (let i = 0; i < w * h; i++) if (fg[i]) fgCount++;
  const fgRatio = fgCount / Math.max(1, w * h);
  if (fgRatio < 0.08 || fgRatio > 0.92) {
    return { changed: false, image: img };
  }

  // Mark interior foreground pixels (all 4-neighbours are foreground) for halo-free boundary colour decontamination.
  const interior = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const i = row + x;
      if (fg[i] && fg[i - 1] && fg[i + 1] && fg[i - w] && fg[i + w]) interior[i] = 1;
    }
  }

  const out = createImage(w, h);
  const od = out.data;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      const o = i * 4;
      if (!fg[i]) {
        od[o] = 0;
        od[o + 1] = 0;
        od[o + 2] = 0;
        od[o + 3] = 0;
        continue;
      }
      let bgN = 0;
      if (x > 0 && !fg[i - 1]) bgN++;
      if (x + 1 < w && !fg[i + 1]) bgN++;
      if (y > 0 && !fg[i - w]) bgN++;
      if (y + 1 < h && !fg[i + w]) bgN++;
      if (bgN > 0) {
        // Sample clean interior foreground neighbours so dark/white backdrop bleed does not form a rim halo.
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let sn = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          const nRow = ny * w;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= w) continue;
            const ni = nRow + nx;
            if (interior[ni]) {
              const no = ni * 4;
              sr += data[no];
              sg += data[no + 1];
              sb += data[no + 2];
              sn++;
            }
          }
        }
        if (sn > 0) {
          od[o] = Math.round(sr / sn);
          od[o + 1] = Math.round(sg / sn);
          od[o + 2] = Math.round(sb / sn);
        } else {
          od[o] = data[o];
          od[o + 1] = data[o + 1];
          od[o + 2] = data[o + 2];
        }
        od[o + 3] = Math.max(0, Math.round(255 * (1 - bgN * 0.2)));
      } else {
        od[o] = data[o];
        od[o + 1] = data[o + 1];
        od[o + 2] = data[o + 2];
        od[o + 3] = 255;
      }
    }
  }
  return { changed: true, image: out };
}

// ---------------------------------------------------------------------------
// layout detection
// ---------------------------------------------------------------------------

interface Comp {
  area: number;
  box: Box;
  cx: number;
  cy: number;
  /** a guaranteed pixel index inside this component (so re-flooding never grabs an unrelated speck in its bbox) */
  seed: number;
}

/** connected components over `mask`; neighbourhood radius `r` (1 = 8-connected, 2 = bridges 1px gaps) */
function components(mask: Uint8Array, w: number, h: number, r: number, region?: Box): Comp[] {
  const rx0 = region ? region.x : 0;
  const ry0 = region ? region.y : 0;
  const rx1 = region ? region.x + region.w : w;
  const ry1 = region ? region.y + region.h : h;
  const seen = new Uint8Array(w * h);
  const out: Comp[] = [];
  for (let y0 = ry0; y0 < ry1; y0++) {
    for (let x0 = rx0; x0 < rx1; x0++) {
      const s = y0 * w + x0;
      if (!mask[s] || seen[s]) continue;
      const stack = [s];
      seen[s] = 1;
      let area = 0;
      let sx = 0;
      let sy = 0;
      let minX = x0;
      let maxX = x0;
      let minY = y0;
      let maxY = y0;
      while (stack.length) {
        const i = stack.pop()!;
        const x = i % w;
        const y = (i / w) | 0;
        area++;
        sx += x;
        sy += y;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        for (let dy = -r; dy <= r; dy++) {
          for (let dx = -r; dx <= r; dx++) {
            const xx = x + dx;
            const yy = y + dy;
            if (xx < rx0 || yy < ry0 || xx >= rx1 || yy >= ry1) continue;
            const j = yy * w + xx;
            if (mask[j] && !seen[j]) {
              seen[j] = 1;
              stack.push(j);
            }
          }
        }
      }
      out.push({ area, box: { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 }, cx: sx / area, cy: sy / area, seed: s });
    }
  }
  return out;
}

function padBox(b: Box, px: number, py: number): Box {
  return { x: b.x - b.w * px, y: b.y - b.h * py, w: b.w * (1 + 2 * px), h: b.h * (1 + 2 * py) };
}

function scaleBox(b: Box, k: number): Box {
  return { x: b.x * k, y: b.y * k, w: b.w * k, h: b.h * k };
}

/** Proportion-based fallback boxes for the face features. */
export function fallbackFeatureBoxes(face: Box, axisX: number): Pick<Layout, 'eyeL' | 'eyeR' | 'mouth'> {
  const ew = face.w * 0.26;
  const eh = face.h * 0.2;
  const ey = face.y + face.h * 0.5 - eh / 2;
  return {
    eyeL: { x: axisX - face.w * 0.22 - ew / 2, y: ey, w: ew, h: eh },
    eyeR: { x: axisX + face.w * 0.22 - ew / 2, y: ey, w: ew, h: eh },
    mouth: { x: axisX - face.w * 0.11, y: face.y + face.h * 0.78, w: face.w * 0.22, h: face.h * 0.1 },
  };
}

/** Locate eyes and mouth from non-skin blobs inside `face` (in analysis-image coordinates), falling back to proportions. */
function detectFaceFeatures(
  a: RawImage,
  fg: Uint8Array,
  skin: Uint8Array,
  face: Box,
): Pick<Layout, 'eyeL' | 'eyeR' | 'mouth'> {
  const aw = a.width;
  const ah = a.height;
  const data = a.data;
  const axisX = face.x + face.w / 2;
  const nonSkin = new Uint8Array(aw * ah);
  const y0 = Math.max(0, Math.floor(face.y));
  const y1 = Math.min(ah, Math.ceil(face.y + face.h));
  const x0 = Math.max(0, Math.floor(face.x));
  const x1 = Math.min(aw, Math.ceil(face.x + face.w));
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = y * aw + x;
      if (fg[i] && !skin[i]) nonSkin[i] = 1;
    }
  }

  // Strip bangs / side-hair entering from the top or side edges of `face` via color-bounded flood-fill
  // (protecting bright sclera and cool/vivid iris pixels) so bangs touching upper eyelashes never swallow the eyes.
  const hair = new Uint8Array(aw * ah);
  const isScleraPx = (o: number) => {
    const r = data[o];
    const g = data[o + 1];
    const b = data[o + 2];
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    return luma > 175 && Math.max(r, g, b) - Math.min(r, g, b) < 35;
  };
  const isVividIrisPx = (o: number) => {
    const r = data[o];
    const g = data[o + 1];
    const b = data[o + 2];
    return Math.max(r, g, b) - Math.min(r, g, b) > 38 && (b > r + 15 || g > r + 15);
  };
  const hQueue: number[] = [];
  const hSeedR: number[] = [];
  const hSeedG: number[] = [];
  const hSeedB: number[] = [];
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const onTop = y <= y0 + 2;
      const onSide = x <= x0 + 1 || x >= x1 - 2;
      const i = y * aw + x;
      if ((onTop || onSide) && nonSkin[i] && !isScleraPx(i * 4) && !isVividIrisPx(i * 4)) {
        hair[i] = 1;
        hQueue.push(i);
        hSeedR.push(data[i * 4]);
        hSeedG.push(data[i * 4 + 1]);
        hSeedB.push(data[i * 4 + 2]);
      }
    }
  }
  let qh = 0;
  while (qh < hQueue.length) {
    const i = hQueue[qh];
    const sr = hSeedR[qh];
    const sg = hSeedG[qh];
    const sb = hSeedB[qh];
    qh++;
    const x = i % aw;
    const y = (i / aw) | 0;
    const curO = i * 4;
    const tryDir = (nx: number, ny: number) => {
      if (nx < x0 || nx >= x1 || ny < y0 || ny >= y1) return;
      const ni = ny * aw + nx;
      if (hair[ni] || !nonSkin[ni]) return;
      const no = ni * 4;
      if (isScleraPx(no) || isVividIrisPx(no)) return;
      const dSeed = Math.hypot(data[no] - sr, data[no + 1] - sg, data[no + 2] - sb);
      const dStep = Math.hypot(data[no] - data[curO], data[no + 1] - data[curO + 1], data[no + 2] - data[curO + 2]);
      if (dSeed < 48 && dStep < 28) {
        hair[ni] = 1;
        hQueue.push(ni);
        hSeedR.push(sr);
        hSeedG.push(sg);
        hSeedB.push(sb);
      }
    };
    tryDir(x - 1, y);
    tryDir(x + 1, y);
    tryDir(x, y - 1);
    tryDir(x, y + 1);
  }

  const featMask = new Uint8Array(aw * ah);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = y * aw + x;
      if (nonSkin[i] && !hair[i]) featMask[i] = 1;
    }
  }

  const region: Box = { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
  const minBlobArea = Math.max(6, face.w * face.h * 0.0015);
  const rawBlobs = components(nonSkin, aw, ah, 2, region).filter((c) => {
    const b = c.box;
    const touchesSide = b.x <= face.x + 1 || b.x + b.w >= face.x + face.w - 1;
    const strand = touchesSide && b.h > face.h * 0.45;
    return !strand && b.y > face.y + 1 && c.area >= minBlobArea;
  });
  const strippedBlobs = components(featMask, aw, ah, 1, region).filter((c) => {
    const b = c.box;
    const touchesSide = b.x <= face.x + 1 || b.x + b.w >= face.x + face.w - 1;
    const strand = touchesSide && b.h > face.h * 0.45;
    return !strand && c.area >= minBlobArea;
  });

  // Measure eye-like contrast (dark lash/pupil + bright sclera or vivid iris) inside a blob's neighborhood
  const eyeContrast = (c: Comp): { hasContrast: boolean; score: number } => {
    const bx0 = Math.max(x0, Math.floor(c.box.x) - 1);
    const by0 = Math.max(y0, Math.floor(c.box.y) - 1);
    const bx1 = Math.min(x1, Math.ceil(c.box.x + c.box.w) + 1);
    const by1 = Math.min(y1, Math.ceil(c.box.y + c.box.h) + 1);
    let minLuma = 255;
    let maxLuma = 0;
    let vividCnt = 0;
    let scleraCnt = 0;
    for (let y = by0; y < by1; y++) {
      for (let x = bx0; x < bx1; x++) {
        const i = y * aw + x;
        if (!featMask[i] && !nonSkin[i]) continue;
        const o = i * 4;
        const luma = 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
        if (luma < minLuma) minLuma = luma;
        if (luma > maxLuma) maxLuma = luma;
        if (isVividIrisPx(o)) vividCnt++;
        if (isScleraPx(o)) scleraCnt++;
      }
    }
    const aspect = c.box.w / Math.max(1, c.box.h);
    const goodShape = aspect >= 0.6 && aspect <= 3.2 && c.box.w <= face.w * 0.45 && c.box.h <= face.h * 0.35;
    const hasContrast = goodShape && minLuma < 125 && (vividCnt >= 2 || (scleraCnt >= 2 && maxLuma - minLuma >= 65));
    const bonus = (vividCnt >= 2 ? 2.4 : 1) * (scleraCnt >= 2 ? 1.8 : 1) * (goodShape ? 1 : 0.25);
    return { hasContrast, score: Math.sqrt(c.area) * bonus };
  };

  const rel = (c: Comp) => (c.cy - face.y) / Math.max(1, face.h);

  // Pair-based eye picker handles tilted heads, blunt bangs, and 3/4 views where eyes shift off the geometric midpoint
  let eL: Comp | undefined;
  let eR: Comp | undefined;
  const pairPool = strippedBlobs
    .filter((c) => rel(c) >= 0.04 && rel(c) <= 0.72)
    .map((c) => ({ c, ...eyeContrast(c) }))
    .filter((x) => x.hasContrast);

  if (pairPool.length >= 2) {
    let bestPairScore = 0;
    for (let i = 0; i < pairPool.length; i++) {
      for (let j = i + 1; j < pairPool.length; j++) {
        const left = pairPool[i].c.cx < pairPool[j].c.cx ? pairPool[i] : pairPool[j];
        const right = left === pairPool[i] ? pairPool[j] : pairPool[i];
        const dx = right.c.cx - left.c.cx;
        const dy = Math.abs(right.c.cy - left.c.cy);
        if (dx < face.w * 0.16 || dx > face.w * 0.76) continue;
        if (dy > dx * 0.92) continue;
        const areaRatio = Math.min(left.c.area, right.c.area) / Math.max(left.c.area, right.c.area);
        const tiltPenalty = 1 - Math.min(0.45, (dy / Math.max(1, dx)) * 0.4);
        const pairScore = left.score * right.score * (0.4 + 0.6 * areaRatio) * tiltPenalty;
        if (pairScore > bestPairScore) {
          bestPairScore = pairScore;
          eL = left.c;
          eR = right.c;
        }
      }
    }
  }

  // Fallback to symmetric axis-split eye picker (preserves flat/synthetic cartoon detection)
  if (!eL || !eR) {
    const eyeCands = rawBlobs.filter((c) => rel(c) > 0.3 && rel(c) < 0.75);
    const pick = (left: boolean) =>
      eyeCands
        .filter((c) => (left ? c.cx < axisX - face.w * 0.08 : c.cx > axisX + face.w * 0.08))
        .sort((p, q) => q.area - p.area)[0];
    eL ??= pick(true);
    eR ??= pick(false);
  }

  const fb = fallbackFeatureBoxes(face, axisX);
  const inFace = (b: Box): Box => {
    const bx0 = Math.max(b.x, face.x);
    const by0 = Math.max(b.y, face.y);
    const bx1 = Math.min(b.x + b.w, face.x + face.w);
    const by1 = Math.min(b.y + b.h, face.y + face.h);
    return { x: bx0, y: by0, w: Math.max(1, bx1 - bx0), h: Math.max(1, by1 - by0) };
  };
  const eyeBox = (c: Comp | undefined, fallback: Box) => (c ? inFace(padBox(c.box, 0.12, 0.2)) : fallback);

  // Locate mouth along the downward face normal perpendicular to the detected eye line when both eyes exist
  let mouthC: Comp | undefined;
  if (eL && eR) {
    const vx = eR.cx - eL.cx;
    const vy = eR.cy - eL.cy;
    const span = Math.hypot(vx, vy);
    if (span >= face.w * 0.16) {
      const mx = (eL.cx + eR.cx) / 2;
      const my = (eL.cy + eR.cy) / 2;
      // Unit downward normal perpendicular to eye vector (vx, vy)
      const nx = -vy / span;
      const ny = vx / span;
      const ux = vx / span;
      const uy = vy / span;
      const expectedDist = span * 0.74;
      const mouthPool = [...strippedBlobs, ...rawBlobs];
      let bestMouthScore = 0;
      for (const c of mouthPool) {
        if (c === eL || c === eR) continue;
        if (rel(c) > 0.88) continue;
        const dx = c.cx - mx;
        const dy = c.cy - my;
        const down = dx * nx + dy * ny;
        const lat = Math.abs(dx * ux + dy * uy);
        if (down < span * 0.42 || down > span * 1.18) continue;
        if (lat > span * 0.36) continue;
        if (c.box.w > span * 0.8 || c.box.h > span * 0.5) continue;
        const distScore = 1 / (1 + Math.abs(down - expectedDist) / Math.max(1, span * 0.25) + lat / Math.max(1, span * 0.2));
        const sc = distScore * Math.sqrt(Math.min(c.area, span * span * 0.15));
        if (sc > bestMouthScore) {
          bestMouthScore = sc;
          mouthC = c;
        }
      }
    }
  }
  if (!mouthC) {
    mouthC = rawBlobs
      .filter((c) => rel(c) > 0.7 && Math.abs(c.cx - axisX) < face.w * 0.25)
      .sort((p, q) => q.area - p.area)[0];
  }

  return {
    eyeL: eyeBox(eL, fb.eyeL),
    eyeR: eyeBox(eR, fb.eyeR),
    mouth: mouthC ? inFace(padBox(mouthC.box, 0.25, 0.6)) : fb.mouth,
  };
}

/**
 * Detect face, eyes, mouth and the neck line from a single illustration.
 * Works on a <=512px analysis copy and maps the result back to full resolution.
 */
export function detectLayout(src: RawImage, fgFull?: Uint8Array): Layout | null {
  const fullFg = fgFull ?? extractForeground(src);
  const boundsFull = bboxOfMask(fullFg, src.width, src.height);
  if (!boundsFull) return null;

  const { image: a, scale } = downscale(src, 512);
  const aw = a.width;
  const ah = a.height;
  const fg = scale === 1 ? fullFg : extractForeground(a);
  const bounds = bboxOfMask(fg, aw, ah);
  if (!bounds) return null;

  const skin = new Uint8Array(aw * ah);
  for (let i = 0; i < aw * ah; i++) {
    if (fg[i] && isSkin(a.data[i * 4], a.data[i * 4 + 1], a.data[i * 4 + 2])) skin[i] = 1;
  }
  // restrict the face search to the upper 70% of the character, favouring upper-head central skin over lower hands/chest
  const searchBottom = bounds.y + bounds.h * 0.7;
  const search: Box = { x: 0, y: 0, w: aw, h: Math.ceil(searchBottom) };
  const midX = bounds.x + bounds.w / 2;
  const faceScore = (c: Comp) => {
    const topRel = (c.box.y - bounds.y) / Math.max(1, bounds.h);
    const cyRel = (c.cy - bounds.y) / Math.max(1, bounds.h);
    const yWeight = topRel <= 0.35 ? 1 : Math.max(0.08, 1 - (topRel - 0.35) * 2.5);
    const cyWeight = cyRel <= 0.45 ? 1 : Math.max(0.15, 1 - (cyRel - 0.45) * 2);
    const xDist = Math.abs(c.cx - midX) / Math.max(1, bounds.w);
    const xWeight = Math.max(0.3, 1 - xDist * 1.2);
    return c.area ** 0.75 * yWeight * cyWeight * xWeight;
  };
  const comps = components(skin, aw, ah, 1, search)
    .filter((c) => c.area > aw * ah * 0.002)
    .sort((p, q) => faceScore(q) - faceScore(p));
  let best = comps[0];
  if (!best) {
    return fallbackLayout(boundsFull);
  }
  // Raised hands + exposed chest can have 2-4x more skin area than a bangs-shaded face while still sitting inside the upper 45%.
  // When a substantial, horizontally centred skin component sits clearly above `best` (and below the crown/hat top edge), prefer it.
  {
    const bestTopRel = (best.box.y - bounds.y) / Math.max(1, bounds.h);
    const bestCyRel = (best.cy - bounds.y) / Math.max(1, bounds.h);
    const upperFace = comps
      .filter((c) => {
        if (c === best) return false;
        const topRel = (c.box.y - bounds.y) / Math.max(1, bounds.h);
        const cyRel = (c.cy - bounds.y) / Math.max(1, bounds.h);
        const xDist = Math.abs(c.cx - midX) / Math.max(1, bounds.w);
        const clearlyAbove = c.box.y + c.box.h <= best.cy && bestCyRel - cyRel >= 0.12;
        const substantial = c.area >= Math.max(aw * ah * 0.004, best.area * 0.18);
        return topRel >= 0.06 && topRel < bestTopRel && cyRel <= 0.34 && xDist <= 0.18 && clearlyAbove && substantial;
      })
      .sort((p, q) => faceScore(q) - faceScore(p))[0];
    if (upperFace) best = upperFace;
  }

  // row widths of that component → widest row, chin cut-off
  const cb = best.box;
  const inComp = new Uint8Array(aw * ah);
  {
    // re-flood from the component's own seed so a hole at (cx, cy) never jumps to a stray speck in cb
    const stack: number[] = [best.seed];
    inComp[best.seed] = 1;
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % aw;
      const y = (i / aw) | 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= aw || yy >= ah) continue;
          const j = yy * aw + xx;
          if (skin[j] && !inComp[j]) {
            inComp[j] = 1;
            stack.push(j);
          }
        }
      }
    }
  }
  const rowW: number[] = [];
  const rowCnt: number[] = [];
  for (let y = cb.y; y < cb.y + cb.h; y++) {
    // span keeps eyes/mouth holes from looking narrow; filled pixel count catches neck/finger pinches below the chin
    let lo = -1;
    let hi = -1;
    let cnt = 0;
    for (let x = cb.x; x < cb.x + cb.w; x++) {
      if (inComp[y * aw + x]) {
        if (lo < 0) lo = x;
        hi = x;
        cnt++;
      }
    }
    rowW[y - cb.y] = lo < 0 ? 0 : hi - lo + 1;
    rowCnt[y - cb.y] = cnt;
  }
  const smoothCnt = rowCnt.map((_, r) => {
    let sum = 0;
    let n = 0;
    for (let k = Math.max(0, r - 1); k <= Math.min(rowCnt.length - 1, r + 1); k++) {
      sum += rowCnt[k];
      n++;
    }
    return sum / n;
  });
  // look for the cheek peak only inside the upper head band, so hands/chest merged below the chin never outrank the face
  const headWindow = Math.min(cb.h, Math.ceil(bounds.h * 0.16));
  let maxW = 0;
  let maxRow = 0;
  let maxCnt = 0;
  let cheekRow = 0;
  for (let r = 0; r < headWindow; r++) {
    if (rowW[r] > maxW) {
      maxW = rowW[r];
      maxRow = r;
    }
    if (smoothCnt[r] > maxCnt) {
      maxCnt = smoothCnt[r];
      cheekRow = r;
    }
  }
  let bottom: number;
  const mergedLowerBody = cb.h > Math.max(bounds.h * 0.25, maxW * 1.45);
  if (mergedLowerBody) {
    // face skin connected into hands or chest: scan down from the cheek peak and stop at the first neck/chin pinch
    const scanEnd = Math.min(cb.h, Math.ceil(bounds.h * 0.24));
    let bottomRel = scanEnd;
    let narrowRun = 0;
    let pinchStart = -1;
    for (let r = cheekRow + 1; r < scanEnd; r++) {
      if (smoothCnt[r] < maxCnt * 0.5 || rowW[r] < maxW * 0.48) {
        if (narrowRun === 0) pinchStart = r;
        narrowRun++;
        if (narrowRun >= 3) {
          bottomRel = pinchStart;
          break;
        }
      } else {
        narrowRun = 0;
      }
    }
    bottom = cb.y + bottomRel;
  } else {
    // normal head (+ neck) component: scan the whole component for its widest row, then find the chin above the neck
    for (let r = headWindow; r < cb.h; r++) {
      if (rowW[r] > maxW) {
        maxW = rowW[r];
        maxRow = r;
      }
    }
    let bottomRel = maxRow + 1;
    for (let r = cb.h - 1; r > maxRow; r--) {
      if (rowW[r] >= maxW * 0.5) {
        bottomRel = r + 1;
        break;
      }
    }
    bottom = cb.y + bottomRel;
  }
  let minX = aw;
  let maxX = 0;
  for (let y = cb.y; y < bottom; y++) {
    for (let x = cb.x; x < cb.x + cb.w; x++) {
      if (inComp[y * aw + x]) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
    }
  }
  const face: Box = { x: minX, y: cb.y, w: maxX - minX + 1, h: bottom - cb.y };
  const axisX = face.x + face.w / 2;
  const feats = detectFaceFeatures(a, fg, skin, face);
  const layout: Layout = {
    bounds: scaleBox(bounds, 1 / scale),
    axisX: axisX / scale,
    face: scaleBox(face, 1 / scale),
    eyeL: scaleBox(feats.eyeL, 1 / scale),
    eyeR: scaleBox(feats.eyeR, 1 / scale),
    mouth: scaleBox(feats.mouth, 1 / scale),
    neckY: (face.y + face.h) / scale,
  };
  return sanitizeLayout(layout, src.width, src.height);
}

export interface FullLayerSample {
  id: string;
  image: RawImage;
  /** When set, `image` is a trimmed part positioned at `(x, y)` in `src` pixels; otherwise `image` spans the full canvas of `src`. */
  x?: number;
  y?: number;
}

export interface ResolveFaceLayoutOptions {
  /** Current layout from local detection (or a restored project manifest). */
  existing: Layout;
  /** Optional vision-model face layout to cross-check against full-canvas anchors. */
  vision?: Layout | null;
  /** When true, keep `existing` unless it is anatomically corrupted (e.g. below `bodyMinY` or dominated by torso/arms). */
  locked?: boolean;
}

interface LayerAnchorInfo {
  a: RawImage;
  aw: number;
  ah: number;
  scale: number;
  fg: Uint8Array;
  bounds: Box;
  fhBox: Box;
  headX0: number;
  headX1: number;
  bodyMinY: number;
  bodyMaxY: number;
  uncov: Uint8Array;
  nonFaceCovered: Uint8Array;
}

const HAIR_FRAME_IDS = new Set(['front_hair', 'hair_side_l', 'hair_side_r']);
const NON_FACE_ANCHOR_IDS = new Set(['body', 'arm_l', 'arm_r', 'skirt', 'leg_l', 'leg_r', 'chest_bow', 'waist_ornament', 'tail']);

function analyzeLayerAnchors(src: RawImage, layers: FullLayerSample[], fgFull?: Uint8Array): LayerAnchorInfo | null {
  const hasFront = layers.some((l) => l.id === 'front_hair');
  const hasBody = layers.some((l) => l.id === 'body');
  if (!hasFront || !hasBody) return null;

  const fullFg = fgFull ?? extractForeground(src);
  if (!bboxOfMask(fullFg, src.width, src.height)) return null;

  const { image: a, scale } = downscale(src, 512);
  const aw = a.width;
  const ah = a.height;
  const fg = scale === 1 ? fullFg : extractForeground(a);
  const bounds = bboxOfMask(fg, aw, ah);
  if (!bounds) return null;

  const covered = new Uint8Array(aw * ah);
  const nonFaceCovered = new Uint8Array(aw * ah);
  const alphaThr = 128;
  const backHairTol = 28;
  const fgLayerTol = 46;

  const fhRowCnt = new Int32Array(ah);
  const fhColCnt = new Int32Array(aw);
  const hfColCnt = new Int32Array(aw);
  const bodyRowCnt = new Int32Array(ah);
  let bodyTotal = 0;
  let fhTotal = 0;

  for (const layer of layers) {
    const { id, image } = layer;
    const lw = image.width;
    const lh = image.height;
    const ld = image.data;
    const trimmed = layer.x !== undefined && layer.y !== undefined;
    const lx0 = layer.x ?? 0;
    const ly0 = layer.y ?? 0;
    const isBackHair = id === 'back_hair';
    const isFrontHair = id === 'front_hair';
    const isHairFrame = HAIR_FRAME_IDS.has(id);
    const isBody = id === 'body';
    const isNonFace = NON_FACE_ANCHOR_IDS.has(id);
    const tol = isBackHair ? backHairTol : fgLayerTol;

    for (let y = 0; y < ah; y++) {
      let ly: number;
      if (trimmed) {
        ly = Math.floor(y / scale - ly0);
        if (ly < 0 || ly >= lh) continue;
      } else {
        ly = Math.min(lh - 1, Math.floor((y * lh) / ah));
      }
      const lRow = ly * lw;
      const aRow = y * aw;
      for (let x = 0; x < aw; x++) {
        let lx: number;
        if (trimmed) {
          lx = Math.floor(x / scale - lx0);
          if (lx < 0 || lx >= lw) continue;
        } else {
          lx = Math.min(lw - 1, Math.floor((x * lw) / aw));
        }
        const lo = (lRow + lx) * 4;
        if (ld[lo + 3] < alphaThr) continue;

        const idx = aRow + x;
        const ao = idx * 4;
        // A layer only truly explains/covers a source pixel when its RGB agrees with `src`;
        // hallucinated dark cavity fills (e.g. solid-black `front_hair` painted over a pale face)
        // or inpainted `back_hair` behind the head must NOT erase the real face from the residual mask.
        const diff = (Math.abs(ld[lo] - a.data[ao]) + Math.abs(ld[lo + 1] - a.data[ao + 1]) + Math.abs(ld[lo + 2] - a.data[ao + 2])) / 3;
        if (diff >= tol) continue;

        covered[idx] = 1;
        if (isNonFace) nonFaceCovered[idx] = 1;
        if (isFrontHair) {
          fhRowCnt[y]++;
          fhColCnt[x]++;
          fhTotal++;
        }
        if (isHairFrame) {
          hfColCnt[x]++;
        }
        if (isBody) {
          bodyRowCnt[y]++;
          bodyTotal++;
        }
      }
    }
  }

  if (fhTotal < 12 || bodyTotal < 12) return null;

  // Compute robust row/column bounds ignoring isolated 1-2px AI stray specks
  const minBandPx = Math.max(2, Math.round(bounds.w * 0.025));
  const robustSpan = (counts: Int32Array, thr: number): [number, number] | null => {
    let lo = counts.length;
    let hi = -1;
    for (let i = 0; i < counts.length; i++) {
      if (counts[i] >= thr) {
        if (i < lo) lo = i;
        if (i > hi) hi = i;
      }
    }
    if (hi >= lo) return [lo, hi];
    for (let i = 0; i < counts.length; i++) {
      if (counts[i] > 0) {
        if (i < lo) lo = i;
        if (i > hi) hi = i;
      }
    }
    return hi >= lo ? [lo, hi] : null;
  };

  const fhX = robustSpan(fhColCnt, minBandPx);
  const fhY = robustSpan(fhRowCnt, minBandPx);
  const bodyY = robustSpan(bodyRowCnt, Math.max(3, Math.round(bounds.w * 0.035)));
  if (!fhX || !fhY || !bodyY) return null;

  const fhBox: Box = { x: fhX[0], y: fhY[0], w: fhX[1] - fhX[0] + 1, h: fhY[1] - fhY[0] + 1 };
  const hfX = robustSpan(hfColCnt, minBandPx);
  const headX0 = hfX ? hfX[0] : fhBox.x;
  const headX1 = hfX ? hfX[1] : fhBox.x + fhBox.w - 1;
  const bodyMinY = bodyY[0];
  const bodyMaxY = bodyY[1];

  const uncov = new Uint8Array(aw * ah);
  for (let i = 0; i < aw * ah; i++) if (fg[i] && !covered[i]) uncov[i] = 1;

  return { a, aw, ah, scale, fg, bounds, fhBox, headX0, headX1, bodyMinY, bodyMaxY, uncov, nonFaceCovered };
}

function checkFaceAgainstAnchor(face: Box, anchor: LayerAnchorInfo): { belowBody: boolean; nonFaceDominated: boolean; valid: boolean } {
  const { aw, ah, scale, fg, bounds, fhBox, headX0, headX1, bodyMinY, uncov, nonFaceCovered } = anchor;
  const fx = face.x * scale;
  const fy = face.y * scale;
  const fw = face.w * scale;
  const fh = face.h * scale;
  const fcx = fx + fw / 2;
  const fcy = fy + fh / 2;
  const headW = Math.max(1, headX1 - headX0 + 1);
  const headCx = (headX0 + headX1) / 2;

  const belowBody = fy >= bodyMinY - fh * 0.05 || fcy > bodyMinY + Math.max(bounds.h * 0.04, fh * 0.15);
  const outsideHair =
    fcy < fhBox.y - fhBox.h * 0.15 ||
    fy > fhBox.y + fhBox.h + Math.max(bounds.h * 0.08, fh * 0.45) ||
    Math.abs(fcx - headCx) > Math.max(headW * 0.65, bounds.w * 0.25);

  const x0 = Math.max(0, Math.floor(fx));
  const y0 = Math.max(0, Math.floor(fy));
  const x1 = Math.min(aw, Math.ceil(fx + fw));
  const y1 = Math.min(ah, Math.ceil(fy + fh));
  let fgInFace = 0;
  let nonFaceInFace = 0;
  let uncovInFace = 0;
  for (let y = y0; y < y1; y++) {
    const row = y * aw;
    for (let x = x0; x < x1; x++) {
      const idx = row + x;
      if (!fg[idx]) continue;
      fgInFace++;
      if (nonFaceCovered[idx]) nonFaceInFace++;
      if (uncov[idx]) uncovInFace++;
    }
  }
  const area = Math.max(1, (x1 - x0) * (y1 - y0));
  const nonFaceDominated = fgInFace > 0 && nonFaceInFace / fgInFace > 0.55 && uncovInFace / fgInFace < 0.22;
  const emptyUncov = uncovInFace / area < 0.06;
  return {
    belowBody,
    nonFaceDominated,
    valid: !belowBody && !outsideHair && !nonFaceDominated && !emptyUncov,
  };
}

function localizeFaceFromAnchor(anchor: LayerAnchorInfo, srcW: number, srcH: number): Layout | null {
  const { a, aw, ah, scale, fg, bounds, fhBox, headX0, headX1, bodyMinY, bodyMaxY, uncov } = anchor;

  const headW = Math.max(1, headX1 - headX0 + 1);
  const headCx = (headX0 + headX1) / 2;
  const bodyH = Math.max(1, bodyMaxY - bodyMinY + 1);
  // The face sits in the head above the torso (`bodyMinY`), never entirely below `bodyMinY` in a chest/hands gap.
  const neckLimit = Math.min(bodyMinY + Math.max(bounds.h * 0.05, bodyH * 0.08), bounds.y + bounds.h * 0.42);
  const headBandMid = fhBox.y + Math.min(fhBox.h * 0.55, bounds.h * 0.16);
  const yAnchor = Math.max(fhBox.y + bounds.h * 0.04, Math.min(bodyMinY - bounds.h * 0.05, headBandMid));

  const minArea = Math.max(24, aw * ah * 0.0015);
  const comps = components(uncov, aw, ah, 2).filter((c) => c.area >= minArea);
  if (comps.length === 0) return null;

  const score = (c: Comp): number => {
    const xOff = Math.abs(c.cx - headCx) / headW;
    if (xOff > 0.65) return 0;
    // Reject any candidate whose top already starts at/below `bodyMinY` (between hands / on the chest)
    if (c.box.y >= bodyMinY || c.cy < fhBox.y - fhBox.h * 0.1 || c.cy > neckLimit) return 0;
    const xWeight = Math.max(0.1, 1 - xOff * 1.1);
    const yDist = Math.abs(c.cy - yAnchor) / Math.max(1, bounds.h);
    const yWeight = Math.max(0.15, 1 - yDist * 2.5);
    return c.area ** 0.8 * xWeight * yWeight;
  };

  let best: Comp | null = null;
  let bestScore = 0;
  for (const c of comps) {
    const s = score(c);
    if (s > bestScore) {
      bestScore = s;
      best = c;
    }
  }
  if (!best) return null;

  // Merge sibling uncovered pieces in the same head pocket (e.g. a centre bang strand splitting the face in two)
  let minX = best.box.x;
  let maxX = best.box.x + best.box.w - 1;
  let minY = best.box.y;
  let maxY = best.box.y + best.box.h - 1;
  const maxMergedW = Math.min(bounds.w * 0.55, best.box.w * 1.85);
  for (const c of comps) {
    if (c === best || c.area < best.area * 0.25) continue;
    if (c.cy > neckLimit || c.cx < headX0 || c.cx > headX1) continue;
    const horizGap = c.box.x > maxX ? c.box.x - maxX : c.box.x + c.box.w - 1 < minX ? minX - (c.box.x + c.box.w - 1) : 0;
    const vertOverlap = c.box.y <= maxY && c.box.y + c.box.h - 1 >= minY;
    const nextMinX = Math.min(minX, c.box.x);
    const nextMaxX = Math.max(maxX, c.box.x + c.box.w - 1);
    if (horizGap <= best.box.w * 0.22 && vertOverlap && nextMaxX - nextMinX + 1 <= maxMergedW) {
      minX = nextMinX;
      maxX = nextMaxX;
      if (c.box.y < minY) minY = c.box.y;
      if (c.box.y + c.box.h - 1 > maxY) maxY = c.box.y + c.box.h - 1;
    }
  }

  let fw = maxX - minX + 1;
  let fh = maxY - minY + 1;
  if (fw < bounds.w * 0.08 || fh < bounds.h * 0.06 || fw > bounds.w * 0.85 || fh > bounds.h * 0.48) return null;

  // Bangs hide the upper forehead, so extend the top edge modestly upward into the hair crown band
  const foreheadPad = Math.round(fh * 0.14);
  const topY = Math.max(fhBox.y, minY - foreheadPad);
  const botY = minY < bodyMinY ? Math.min(maxY + 1, bodyMinY + Math.round(fh * 0.25)) : maxY + 1;
  const face: Box = { x: minX, y: topY, w: fw, h: Math.max(1, botY - topY) };
  const axisX = face.x + face.w / 2;

  const skin = new Uint8Array(aw * ah);
  for (let i = 0; i < aw * ah; i++) {
    if (fg[i] && isSkin(a.data[i * 4], a.data[i * 4 + 1], a.data[i * 4 + 2])) skin[i] = 1;
  }
  const feats = detectFaceFeatures(a, fg, skin, face);
  const layout: Layout = {
    bounds: scaleBox(bounds, 1 / scale),
    axisX: axisX / scale,
    face: scaleBox(face, 1 / scale),
    eyeL: scaleBox(feats.eyeL, 1 / scale),
    eyeR: scaleBox(feats.eyeR, 1 / scale),
    mouth: scaleBox(feats.mouth, 1 / scale),
    neckY: (face.y + face.h) / scale,
  };
  return sanitizeLayout(layout, srcW, srcH);
}

/**
 * Localizes the face from the residual foreground pixels left uncovered by already-generated full-canvas layers
 * (`front_hair`, `body`, `arm_l`, `arm_r`, `back_hair`, etc.). Unlike colour-only `detectLayout`, this works even when
 * the face has very pale/cool/shadowed or non-human skin or when raised hands/chest have far larger skin area than the face.
 * Returns `null` when both `front_hair` and `body` are not available or no plausible face pocket is found.
 */
export function localizeFaceFromLayers(src: RawImage, layers: FullLayerSample[], fgFull?: Uint8Array): Layout | null {
  const anchor = analyzeLayerAnchors(src, layers, fgFull);
  if (!anchor) return null;
  return localizeFaceFromAnchor(anchor, src.width, src.height);
}

/**
 * Checks whether an existing face box (e.g. a saved `manifest.layout` on a reopened work) is anatomically
 * corrupted against the RGB-verified full-canvas anchors (sitting below `bodyMinY` or dominated by torso/arms).
 */
export function isFaceLayoutCorrupted(
  src: RawImage,
  layers: FullLayerSample[],
  face: Box,
  fgFull?: Uint8Array,
): boolean {
  const anchor = analyzeLayerAnchors(src, layers, fgFull);
  if (!anchor) return false;
  const check = checkFaceAgainstAnchor(face, anchor);
  return check.belowBody || check.nonFaceDominated;
}

/**
 * Cross-checks candidate face layouts (`vision` from a vision LLM, `layerRefined` from uncovered full-canvas residual,
 * and `existing` from local detection or a saved manifest) against the RGB-verified full-canvas anchors (`front_hair`,
 * `hair_side_*`, `body`, `arm_*`). Prevents a hallucinated vision box or a corrupted saved chest/hands layout from
 * hijacking close-up crops while preserving valid tuned layouts.
 */
export function resolveFaceLayoutFromLayers(
  src: RawImage,
  layers: FullLayerSample[],
  opts: ResolveFaceLayoutOptions,
  fgFull?: Uint8Array,
): Layout | null {
  const anchor = analyzeLayerAnchors(src, layers, fgFull);
  if (!anchor) return null;

  const existingCheck = checkFaceAgainstAnchor(opts.existing.face, anchor);
  if (opts.locked && !existingCheck.belowBody && !existingCheck.nonFaceDominated) {
    return null;
  }

  if (opts.vision) {
    const vCheck = checkFaceAgainstAnchor(opts.vision.face, anchor);
    const existingArea = Math.max(1, opts.existing.face.w * opts.existing.face.h);
    const visionArea = opts.vision.face.w * opts.vision.face.h;
    const shrankDown =
      existingCheck.valid &&
      opts.vision.face.y > opts.existing.face.y + opts.existing.face.h * 0.55 &&
      visionArea < existingArea * 0.45;
    if (vCheck.valid && !shrankDown) {
      return sanitizeLayout(opts.vision, src.width, src.height);
    }
  }

  const layerRefined = localizeFaceFromAnchor(anchor, src.width, src.height);
  if (layerRefined) {
    const lCheck = checkFaceAgainstAnchor(layerRefined.face, anchor);
    const jumpedDown = layerRefined.face.y > opts.existing.face.y + opts.existing.face.h * 0.5;
    const existingArea = Math.max(1, opts.existing.face.w * opts.existing.face.h);
    const layerArea = layerRefined.face.w * layerRefined.face.h;
    // Never let uncovered background stripes/text bloat an already anchor-valid head box
    const bloated =
      existingCheck.valid &&
      (layerArea > existingArea * 1.65 || layerRefined.face.w > opts.existing.face.w * 1.35 || layerRefined.face.h > opts.existing.face.h * 1.45);
    if (lCheck.valid && !(existingCheck.valid && (jumpedDown || bloated))) {
      // If a patterned background inflated the uncovered component, prefer an anchor-valid fresh detectLayout when much tighter
      const boundsW = anchor.bounds.w / anchor.scale;
      if (!existingCheck.valid && layerRefined.face.w > boundsW * 0.45) {
        const fresh = detectLayout(src, fgFull);
        if (fresh && checkFaceAgainstAnchor(fresh.face, anchor).valid && fresh.face.w * fresh.face.h < layerArea * 0.65) {
          return fresh;
        }
      }
      return layerRefined;
    }
  }

  if (opts.locked && (existingCheck.belowBody || existingCheck.nonFaceDominated)) {
    const fresh = detectLayout(src, fgFull);
    if (fresh && checkFaceAgainstAnchor(fresh.face, anchor).valid) {
      return fresh;
    }
  }

  return null;
}

function fallbackLayout(bounds: Box): Layout {
  const axisX = bounds.x + bounds.w / 2;
  const fw = bounds.w * 0.42;
  const face: Box = { x: axisX - fw / 2, y: bounds.y + bounds.h * 0.08, w: fw, h: bounds.h * 0.2 };
  return { bounds, axisX, face, ...fallbackFeatureBoxes(face, axisX), neckY: face.y + face.h };
}

/** make sure every box is inside the image and has positive size */
export function sanitizeLayout(l: Layout, width: number, height: number): Layout {
  const cb = (b: Box) => clampBox(b, width, height);
  return {
    bounds: cb(l.bounds),
    axisX: l.axisX,
    face: cb(l.face),
    eyeL: cb(l.eyeL),
    eyeR: cb(l.eyeR),
    mouth: cb(l.mouth),
    neckY: Math.max(1, Math.min(height - 1, Math.round(l.neckY))),
  };
}

// ---------------------------------------------------------------------------
// part building
// ---------------------------------------------------------------------------

export interface SplitResult {
  parts: Part[];
  /** per-pixel part index+1 (0 = background) */
  owner: Uint8Array;
  width: number;
  height: number;
  layout: Layout;
}

const inBox = (b: Box, x: number, y: number) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h;

function smooth(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

/** Split an illustration into parts from a (possibly hand-adjusted) layout. */
export function buildParts(img: RawImage, layoutIn: Layout): SplitResult {
  const { width: W, height: H, data } = img;
  const layout = sanitizeLayout(layoutIn, W, H);
  const fg = extractForeground(img);
  const { face, eyeL, eyeR, mouth, axisX, neckY } = layout;
  const fw = face.w;
  const fh = face.h;
  const chinExtra = Math.round(fh * 0.12);

  const px = (x: number, y: number): [number, number, number] => {
    const o = (y * W + x) * 4;
    return [data[o], data[o + 1], data[o + 2]];
  };

  // hair colour: non-skin pixels at the top of the head
  let hr = 0;
  let hg = 0;
  let hb = 0;
  let hn = 0;
  for (let y = layout.bounds.y; y < Math.min(H, face.y + fh * 0.2); y++) {
    for (let x = Math.max(0, face.x - fw * 0.4); x < Math.min(W, face.x + fw * 1.4); x++) {
      const i = y * W + x;
      if (!fg[i]) continue;
      const [r, g, b] = px(x, y);
      if (isSkin(r, g, b)) continue;
      hr += r;
      hg += g;
      hb += b;
      hn++;
    }
  }
  const hair = hn > 20 ? [hr / hn, hg / hn, hb / hn] : null;
  const hairlike = (r: number, g: number, b: number) => {
    if (isSkin(r, g, b)) return false;
    if (isVividPink(r, g, b)) return true;
    if (!hair) return true;
    const dr = r - hair[0];
    const dg = g - hair[1];
    const db = b - hair[2];
    return Math.sqrt(dr * dr + dg * dg + db * db) < 40 || (r + g + b) / 3 < 55;
  };

  // per-column fringe line inside the face box: first run of >=4 skin pixels from the top
  const fringe = new Int32Array(W).fill(neckY);
  for (let x = face.x; x < face.x + fw; x++) {
    let run = 0;
    for (let y = face.y; y < neckY; y++) {
      const i = y * W + x;
      const [r, g, b] = px(x, y);
      if (fg[i] && isSkin(r, g, b)) {
        run++;
        if (run >= 4) {
          fringe[x] = y - 3;
          break;
        }
      } else run = 0;
    }
  }

  const owner = new Uint8Array(W * H);
  const tailCand = new Uint8Array(W * H);
  const idx = (id: PartId) => PART_IDS.indexOf(id) + 1;
  const earMargin = Math.round(fw * 0.08);
  const spanX0 = face.x - fw * 0.2;
  const spanX1 = face.x + fw * 1.2;
  // half width of the head (face + side hair) measured at eye level; beyond it hair counts as twintail
  const halves = [0.3, 0.5, 0.7].map((f) => {
    const y = Math.min(H - 1, Math.round(face.y + fh * f));
    let r = Math.round(axisX);
    while (r < W - 1 && fg[y * W + r]) r++;
    let l = Math.round(axisX);
    while (l > 0 && fg[y * W + l]) l--;
    return Math.min(r - axisX, axisX - l);
  });
  halves.sort((a, b) => a - b);
  const tailDist = Math.max(fw * 0.55, Math.min(fw * 0.9, halves[1] + 3));
  const tailTop = face.y + fh * 0.1;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!fg[i]) continue;
      const [r, g, b] = px(x, y);
      const skinPx = isSkin(r, g, b);
      const inFaceCols = x >= face.x && x < face.x + fw;
      const aboveFringe = inFaceCols && y < fringe[x] && !skinPx;
      let id: PartId;

      if (inBox(eyeL, x, y) && !aboveFringe) id = 'eye_l';
      else if (inBox(eyeR, x, y) && !aboveFringe) id = 'eye_r';
      else if (inBox(mouth, x, y) && !aboveFringe) id = 'mouth';
      else if (y < neckY + chinExtra && inFaceCols && y >= face.y && !aboveFringe && (y < neckY || skinPx)) {
        id = 'face';
      } else if (y < neckY && skinPx && x >= face.x - earMargin && x < face.x + fw + earMargin) {
        id = 'face';
      } else if (y < neckY) {
        // hair family above the chin line
        const side = x < axisX ? 'twintail_l' : 'twintail_r';
        if (Math.abs(x - axisX) > tailDist && y >= tailTop) id = side;
        else if (x >= spanX0 && x < spanX1 && y < neckY) id = 'front_hair';
        else id = 'back_hair';
      } else {
        // below the neck line
        const side = x < axisX ? 'twintail_l' : 'twintail_r';
        if (Math.abs(x - axisX) > tailDist && !skinPx && hairlike(r, g, b)) {
          // only becomes a twintail if connected to the hair above (see flood below)
          tailCand[i] = 1;
          id = side === 'twintail_l' ? 'body' : 'body';
        } else id = 'body';
      }
      owner[i] = idx(id);
    }
  }
  {
    const kl = idx('twintail_l');
    const kr = idx('twintail_r');
    const queue: number[] = [];
    for (let i = 0; i < W * H; i++) if (owner[i] === kl || owner[i] === kr) queue.push(i);
    while (queue.length) {
      const i = queue.pop()!;
      const x = i % W;
      const y = (i / W) | 0;
      const nb = [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1];
      for (const j of nb) {
        if (j >= 0 && tailCand[j]) {
          tailCand[j] = 0;
          owner[j] = (j % W) < axisX ? kl : kr;
          queue.push(j);
        }
      }
    }
  }

  // ---- assemble layers -----------------------------------------------------
  const parts: Part[] = [];
  const make = (id: PartId, hole: Uint8Array | null, feather?: Box, solid?: [number, number, number]) => {
    const k = idx(id);
    const union = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) union[i] = owner[i] === k || (hole && hole[i] && fg[i]) ? 1 : 0;
    const box = bboxOfMask(union, W, H);
    if (!box) return;
    const layer = createImage(box.w, box.h);
    const holeCrop = new Uint8Array(box.w * box.h);
    for (let y = 0; y < box.h; y++) {
      for (let x = 0; x < box.w; x++) {
        const si = (y + box.y) * W + (x + box.x);
        const di = y * box.w + x;
        if (owner[si] === k) {
          layer.data.set(data.subarray(si * 4, si * 4 + 4), di * 4);
        } else if (hole && hole[si] && fg[si]) {
          holeCrop[di] = 1;
        }
      }
    }
    if (hole && solid) fillSoft(layer, holeCrop, solid);
    else if (hole) inpaint(layer, holeCrop);
    if (feather) {
      const m = Math.max(2, Math.min(feather.w, feather.h) * 0.22);
      for (let y = 0; y < box.h; y++) {
        for (let x = 0; x < box.w; x++) {
          const gx = x + box.x;
          const gy = y + box.y;
          const d = Math.min(gx - feather.x, feather.x + feather.w - 1 - gx, gy - feather.y, feather.y + feather.h - 1 - gy);
          const o = (y * box.w + x) * 4 + 3;
          layer.data[o] = layer.data[o] * smooth(d / m);
        }
      }
    }
    parts.push({ id, name: PART_NAMES[id], image: layer, x: box.x, y: box.y, z: PART_Z[id] });
  };

  const holeOf = (pred: (i: number, x: number, y: number) => boolean) => {
    const m = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (pred(y * W + x, x, y)) m[y * W + x] = 1;
    return m;
  };
  const kEyeL = idx('eye_l');
  const kEyeR = idx('eye_r');
  const kMouth = idx('mouth');
  const kFace = idx('face');
  const kFront = idx('front_hair');
  const kBack = idx('back_hair');

  // face base: eyes/mouth removed, hair-covered parts filled with skin
  const faceHole = holeOf((i, x, y) => {
    const o = owner[i];
    if (o === kEyeL || o === kEyeR || o === kMouth) return true;
    return o === kFront && x >= face.x && x < face.x + fw && y >= face.y && y < neckY;
  });
  // back hair: everything of the head silhouette that is in front of it
  const backHole = holeOf((i, _x, y) => {
    const o = owner[i];
    return o !== kBack && o !== 0 && y < neckY + chinExtra && (o === kFace || o === kFront || o === kEyeL || o === kEyeR || o === kMouth);
  });
  // body: neck area hidden by the chin
  const bodyHole = holeOf(
    (i, x, y) => owner[i] === kFace && y > neckY - fh * 0.2 && Math.abs(x - axisX) < fw * 0.4,
  );

  // flat skin tone for the hidden parts of the face base (median of visible skin pixels)
  const skinSamples: number[][] = [[], [], []];
  for (let y = face.y; y < Math.min(H, neckY); y += 2) {
    for (let x = face.x; x < face.x + fw; x += 2) {
      const i = y * W + x;
      if (owner[i] !== kFace) continue;
      const [r, g, b] = px(x, y);
      if (!isSkin(r, g, b)) continue;
      skinSamples[0].push(r);
      skinSamples[1].push(g);
      skinSamples[2].push(b);
    }
  }
  const med = (a: number[]) => (a.length ? a.sort((p, q) => p - q)[a.length >> 1] : 235);
  const skinColor: [number, number, number] = [med(skinSamples[0]), med(skinSamples[1]), med(skinSamples[2])];

  for (const id of PART_IDS) {
    if (id === 'face') make(id, faceHole, undefined, skinColor);
    else if (id === 'back_hair') make(id, backHole);
    else if (id === 'body') make(id, bodyHole);
    else if (id === 'eye_l') make(id, null, eyeL);
    else if (id === 'eye_r') make(id, null, eyeR);
    else if (id === 'mouth') make(id, null, mouth);
    else make(id, null);
  }
  return { parts, owner, width: W, height: H, layout };
}

/** Run the full local pipeline: foreground → layout → parts. */
export function autoSplit(img: RawImage): SplitResult | null {
  const layout = detectLayout(img);
  if (!layout) return null;
  return buildParts(img, layout);
}

/** Render the ownership map as a translucent colour overlay (RGBA image) for the inspector. */
export function ownershipOverlay(owner: Uint8Array, width: number, height: number): RawImage {
  const out = createImage(width, height);
  for (let i = 0; i < width * height; i++) {
    const k = owner[i];
    if (!k) continue;
    const c = PART_COLORS[PART_IDS[k - 1]];
    out.data[i * 4] = c[0];
    out.data[i * 4 + 1] = c[1];
    out.data[i * 4 + 2] = c[2];
    out.data[i * 4 + 3] = 150;
  }
  return out;
}

export { cropImage };
