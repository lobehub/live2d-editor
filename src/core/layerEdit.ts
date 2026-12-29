import { createImage } from './image.ts';
import { padAlphaEdges } from './splitRefine.ts';
import type { BlendMode, Part, RawImage } from './types.ts';
import { trimTransparent } from './zip.ts';

export interface PartPropsPatch {
  blendMode?: BlendMode;
  clippingId?: string | null;
  /** Head-turn parallax depth override in [-0.5, 2.0]; `null` resets to automatic depth. */
  depth?: number | null;
  /** Explicit bone attachment (`true` = head, `false` = body); `null` resets to automatic. */
  head?: boolean | null;
  name?: string;
  /** Custom rotation pivot in canvas pixels; `null` resets to automatic anchor. */
  pivot?: { x: number; y: number } | null;
}

export type BrushMode = 'restore' | 'heal' | 'erase' | 'color';

export interface BrushPoint {
  x: number;
  y: number;
}

export interface BrushStroke {
  color?: [number, number, number];
  hardness?: number;
  mode: BrushMode;
  points: BrushPoint[];
  radius: number;
  strength?: number;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

function sortedWithIndex(parts: Part[]): { idx: number; part: Part }[] {
  return parts
    .map((part, idx) => ({ idx, part }))
    .sort((a, b) => a.part.z - b.part.z || a.idx - b.idx);
}

/** Moves a layer one step up (higher Z, closer to front) or down (lower Z, closer to back). */
export function reorderPartZ(parts: Part[], partId: string, direction: 'up' | 'down'): Part[] | null {
  const ordered = sortedWithIndex(parts);
  const pos = ordered.findIndex((item) => item.part.id === partId);
  if (pos < 0) return null;
  const swapPos = direction === 'up' ? pos + 1 : pos - 1;
  if (swapPos < 0 || swapPos >= ordered.length) return null;

  const a = ordered[pos];
  const b = ordered[swapPos];
  let newZa = b.part.z;
  let newZb = a.part.z;
  if (newZa === newZb) {
    if (direction === 'up') {
      newZa = Number((b.part.z + 0.05).toFixed(3));
    } else {
      newZa = Number((b.part.z - 0.05).toFixed(3));
    }
  }

  const next = [...parts];
  next[a.idx] = { ...a.part, z: newZa };
  next[b.idx] = { ...b.part, z: newZb };
  return next;
}

/** Returns true if binding `partId`'s clipping mask to `targetClipId` would create a self-loop or cycle. */
export function wouldCreateClipCycle(parts: Part[], partId: string, targetClipId: string): boolean {
  if (partId === targetClipId) return true;
  const byId = new Map(parts.map((p) => [p.id, p]));
  const seen = new Set<string>([partId]);
  let cur: string | undefined = targetClipId;
  while (cur) {
    if (seen.has(cur)) return true;
    seen.add(cur);
    cur = byId.get(cur)?.clippingId;
  }
  return false;
}

/** Updates a layer's blend mode, clipping mask target, or display name with cycle validation. */
export function updatePartProps(parts: Part[], partId: string, patch: PartPropsPatch): Part[] | null {
  const idx = parts.findIndex((p) => p.id === partId);
  if (idx < 0) return null;
  const cur = parts[idx];
  const nextPart: Part = { ...cur };
  let changed = false;

  if (patch.blendMode !== undefined) {
    const curMode = cur.blendMode ?? 'normal';
    if (patch.blendMode !== curMode) {
      if (patch.blendMode === 'normal') delete nextPart.blendMode;
      else nextPart.blendMode = patch.blendMode;
      changed = true;
    }
  }

  if (patch.clippingId !== undefined) {
    const target = patch.clippingId ? patch.clippingId.trim() : null;
    if (target) {
      if (!parts.some((p) => p.id === target) || wouldCreateClipCycle(parts, partId, target)) return null;
      if (cur.clippingId !== target) {
        nextPart.clippingId = target;
        changed = true;
      }
    } else if (cur.clippingId) {
      delete nextPart.clippingId;
      changed = true;
    }
  }

  if (patch.name !== undefined) {
    const trimmed = patch.name.trim();
    if (trimmed && trimmed !== cur.name) {
      nextPart.name = trimmed;
      nextPart.nameZh = trimmed;
      changed = true;
    }
  }

  if (patch.depth !== undefined) {
    if (patch.depth === null) {
      if (cur.depth !== undefined) {
        delete nextPart.depth;
        changed = true;
      }
    } else if (Number.isFinite(patch.depth)) {
      const clampedDepth = Math.round(clamp(patch.depth, -0.5, 2.0) * 100) / 100;
      if (cur.depth !== clampedDepth) {
        nextPart.depth = clampedDepth;
        changed = true;
      }
    }
  }

  if (patch.head !== undefined) {
    if (patch.head === null) {
      if (cur.head !== undefined) {
        delete nextPart.head;
        changed = true;
      }
    } else if (cur.head !== patch.head) {
      nextPart.head = patch.head;
      changed = true;
    }
  }

  if (patch.pivot !== undefined) {
    if (patch.pivot === null) {
      if (cur.pivot !== undefined) {
        delete nextPart.pivot;
        changed = true;
      }
    } else if (Number.isFinite(patch.pivot.x) && Number.isFinite(patch.pivot.y)) {
      const px = Math.round(patch.pivot.x * 10) / 10;
      const py = Math.round(patch.pivot.y * 10) / 10;
      if (!cur.pivot || cur.pivot.x !== px || cur.pivot.y !== py) {
        nextPart.pivot = { x: px, y: py };
        changed = true;
      }
    }
  }

  if (!changed) return null;
  const out = [...parts];
  out[idx] = nextPart;
  return out;
}

/** Finds the visual neighbor directly underneath `partId` in Z order, suitable for Merge Down. */
export function findMergeDownTarget(parts: Part[], partId: string): Part | null {
  const ordered = sortedWithIndex(parts);
  const pos = ordered.findIndex((item) => item.part.id === partId);
  if (pos <= 0) return null;
  return ordered[pos - 1].part;
}

function blendChannel(src: number, dst: number, mode: BlendMode): number {
  if (mode === 'multiply') return (src * dst) / 255;
  if (mode === 'add') return Math.min(255, src + dst);
  return src;
}

/**
 * Composites `topId` onto `bottomId` in canvas space (honoring `top`'s blendMode), trims and pads alpha edges,
 * removes `topId`, and remaps any clipping/parent references from `topId` to `bottomId`.
 */
export function mergeParts(parts: Part[], topId: string, bottomId: string): Part[] | null {
  if (topId === bottomId) return null;
  const top = parts.find((p) => p.id === topId);
  const bottom = parts.find((p) => p.id === bottomId);
  if (!top || !bottom) return null;

  const x0 = Math.min(Math.round(top.x), Math.round(bottom.x));
  const y0 = Math.min(Math.round(top.y), Math.round(bottom.y));
  const x1 = Math.max(Math.round(top.x) + top.image.width, Math.round(bottom.x) + bottom.image.width);
  const y1 = Math.max(Math.round(top.y) + top.image.height, Math.round(bottom.y) + bottom.image.height);
  const w = Math.max(1, x1 - x0);
  const h = Math.max(1, y1 - y0);

  const out = createImage(w, h);
  const od = out.data;

  // Copy bottom pixels directly
  const bx = Math.round(bottom.x) - x0;
  const by = Math.round(bottom.y) - y0;
  for (let y = 0; y < bottom.image.height; y++) {
    const dy = by + y;
    for (let x = 0; x < bottom.image.width; x++) {
      const dx = bx + x;
      const so = (y * bottom.image.width + x) * 4;
      const doff = (dy * w + dx) * 4;
      od[doff] = bottom.image.data[so];
      od[doff + 1] = bottom.image.data[so + 1];
      od[doff + 2] = bottom.image.data[so + 2];
      od[doff + 3] = bottom.image.data[so + 3];
    }
  }

  // Composite top over bottom respecting blendMode
  const mode: BlendMode = top.blendMode ?? 'normal';
  const tx = Math.round(top.x) - x0;
  const ty = Math.round(top.y) - y0;
  for (let y = 0; y < top.image.height; y++) {
    const dy = ty + y;
    for (let x = 0; x < top.image.width; x++) {
      const dx = tx + x;
      const so = (y * top.image.width + x) * 4;
      const sa = top.image.data[so + 3] / 255;
      if (sa <= 0) continue;
      const doff = (dy * w + dx) * 4;
      const da = od[doff + 3] / 255;
      const sr = top.image.data[so];
      const sg = top.image.data[so + 1];
      const sb = top.image.data[so + 2];

      if (mode === 'add') {
        const oa = Math.min(1, sa + da * (1 - sa));
        if (oa <= 0) continue;
        od[doff] = Math.round(Math.min(255, od[doff] * da + sr * sa));
        od[doff + 1] = Math.round(Math.min(255, od[doff + 1] * da + sg * sa));
        od[doff + 2] = Math.round(Math.min(255, od[doff + 2] * da + sb * sa));
        od[doff + 3] = Math.round(oa * 255);
      } else {
        const br = da > 0 ? blendChannel(sr, od[doff], mode) : sr;
        const bg = da > 0 ? blendChannel(sg, od[doff + 1], mode) : sg;
        const bb = da > 0 ? blendChannel(sb, od[doff + 2], mode) : sb;
        const oa = sa + da * (1 - sa);
        if (oa <= 0) continue;
        od[doff] = Math.round((br * sa + od[doff] * da * (1 - sa)) / oa);
        od[doff + 1] = Math.round((bg * sa + od[doff + 1] * da * (1 - sa)) / oa);
        od[doff + 2] = Math.round((bb * sa + od[doff + 2] * da * (1 - sa)) / oa);
        od[doff + 3] = Math.round(oa * 255);
      }
    }
  }

  const trimmed = trimTransparent(out);
  if (!trimmed) return null;
  padAlphaEdges(trimmed.image);

  const mergedBottom: Part = {
    ...bottom,
    image: trimmed.image,
    x: x0 + trimmed.dx,
    y: y0 + trimmed.dy,
  };

  return parts
    .filter((p) => p.id !== topId)
    .map((p) => {
      if (p.id === bottomId) return mergedBottom;
      const remapClip = p.clippingId === topId ? (p.id === bottomId ? undefined : bottomId) : p.clippingId;
      const remapParent = p.parentId === topId ? (p.id === bottomId ? undefined : bottomId) : p.parentId;
      if (remapClip === p.clippingId && remapParent === p.parentId) return p;
      const next: Part = { ...p };
      if (remapClip) next.clippingId = remapClip;
      else delete next.clippingId;
      if (remapParent) next.parentId = remapParent;
      else delete next.parentId;
      return next;
    });
}

/** Deletes a layer (refusing if it is the last remaining layer) and cleans up dangling clipping/parent refs. */
export function deletePart(parts: Part[], partId: string): Part[] | null {
  if (parts.length <= 1 || !parts.some((p) => p.id === partId)) return null;
  return parts
    .filter((p) => p.id !== partId)
    .map((p) => {
      if (p.clippingId !== partId && p.parentId !== partId) return p;
      const next: Part = { ...p };
      if (next.clippingId === partId) delete next.clippingId;
      if (next.parentId === partId) delete next.parentId;
      return next;
    });
}

/** Stamps a soft radial dab mask along the polyline in ROI coordinates. */
function rasterizeStrokeMask(
  points: BrushPoint[],
  roiX: number,
  roiY: number,
  w: number,
  h: number,
  radius: number,
  hardness: number,
): Float32Array {
  const mask = new Float32Array(w * h);
  const r = clamp(radius, 1, 120);
  const hard = clamp(hardness, 0, 1);
  const inner = r * hard;
  const span = Math.max(0.001, r - inner);
  const rCeil = Math.ceil(r);

  const stamp = (cx: number, cy: number) => {
    const x0 = Math.max(0, Math.floor(cx - rCeil));
    const y0 = Math.max(0, Math.floor(cy - rCeil));
    const x1 = Math.min(w - 1, Math.ceil(cx + rCeil));
    const y1 = Math.min(h - 1, Math.ceil(cy + rCeil));
    for (let py = y0; py <= y1; py++) {
      const dy = py - cy;
      const row = py * w;
      for (let px = x0; px <= x1; px++) {
        const dx = px - cx;
        const dist = Math.hypot(dx, dy);
        if (dist >= r) continue;
        let weight = 1;
        if (dist > inner) {
          const t = 1 - (dist - inner) / span;
          weight = t * t * (3 - 2 * t);
        }
        const idx = row + px;
        if (weight > mask[idx]) mask[idx] = weight;
      }
    }
  };

  const step = Math.max(1, r * 0.25);
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const lx = p.x - roiX;
    const ly = p.y - roiY;
    if (i === 0) {
      stamp(lx, ly);
      continue;
    }
    const prev = points[i - 1];
    const plx = prev.x - roiX;
    const ply = prev.y - roiY;
    const dist = Math.hypot(lx - plx, ly - ply);
    const steps = Math.max(1, Math.ceil(dist / step));
    for (let s = 1; s <= steps; s++) {
      const f = s / steps;
      stamp(plx + (lx - plx) * f, ply + (ly - ply) * f);
    }
  }
  return mask;
}

/**
 * Inward BFS color/alpha fill + harmonic Laplacian smoothing inside a heal brush stroke so small holes
 * and occluded gaps blend smoothly with the surrounding skin, hair, or clothing.
 */
function healRegionInPlace(img: RawImage, mask: Float32Array, strength: number): void {
  const { width: w, height: h, data } = img;
  const n = w * h;
  const target = new Uint8Array(n);
  const filled = new Uint8Array(n);
  const hr = new Float32Array(n);
  const hg = new Float32Array(n);
  const hb = new Float32Array(n);
  const ha = new Float32Array(n);

  let targetCount = 0;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    if (mask[i] >= 0.15) {
      target[i] = 1;
      targetCount++;
    } else if (data[o + 3] >= 24) {
      filled[i] = 1;
      hr[i] = data[o];
      hg[i] = data[o + 1];
      hb[i] = data[o + 2];
      ha[i] = data[o + 3];
    }
  }
  if (targetCount === 0) return;

  // Multi-ring BFS inward fill from surrounding opaque perimeter
  const nextFlag = new Uint8Array(n);
  const nr = new Float32Array(n);
  const ng = new Float32Array(n);
  const nb = new Float32Array(n);
  const na = new Float32Array(n);

  for (let iter = 0; iter < 64; iter++) {
    let changed = false;
    nextFlag.fill(0);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const idx = row + x;
        if (!target[idx] || filled[idx]) continue;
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
            sr += hr[ni];
            sg += hg[ni];
            sb += hb[ni];
            sa += ha[ni];
            cnt++;
          }
        }
        if (cnt === 0) continue;
        nr[idx] = sr / cnt;
        ng[idx] = sg / cnt;
        nb[idx] = sb / cnt;
        na[idx] = sa / cnt;
        nextFlag[idx] = 1;
        changed = true;
      }
    }
    if (!changed) break;
    for (let i = 0; i < n; i++) {
      if (!nextFlag[i]) continue;
      hr[i] = nr[i];
      hg[i] = ng[i];
      hb[i] = nb[i];
      ha[i] = na[i];
      filled[i] = 1;
    }
  }

  // Two quick Laplacian smoothing passes inside healed target pixels to eliminate BFS seam lines
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const idx = row + x;
        if (!target[idx] || !filled[idx]) continue;
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let sa = 0;
        let cnt = 0;
        const neighbors = [idx - 1, idx + 1, idx - w, idx + w];
        for (const ni of neighbors) {
          if (!filled[ni]) continue;
          sr += hr[ni];
          sg += hg[ni];
          sb += hb[ni];
          sa += ha[ni];
          cnt++;
        }
        if (cnt > 0) {
          nr[idx] = sr / cnt;
          ng[idx] = sg / cnt;
          nb[idx] = sb / cnt;
          na[idx] = sa / cnt;
        }
      }
    }
    for (let i = 0; i < n; i++) {
      if (target[i] && filled[i]) {
        hr[i] = nr[i];
        hg[i] = ng[i];
        hb[i] = nb[i];
        ha[i] = na[i];
      }
    }
  }

  for (let i = 0; i < n; i++) {
    if (!target[i] || !filled[i]) continue;
    const wgt = clamp(mask[i] * strength, 0, 1);
    const o = i * 4;
    const curA = data[o + 3];
    if (curA < 8) {
      data[o] = Math.round(hr[i]);
      data[o + 1] = Math.round(hg[i]);
      data[o + 2] = Math.round(hb[i]);
      data[o + 3] = Math.round(ha[i] * wgt);
    } else {
      data[o] = Math.round(data[o] * (1 - wgt) + hr[i] * wgt);
      data[o + 1] = Math.round(data[o + 1] * (1 - wgt) + hg[i] * wgt);
      data[o + 2] = Math.round(data[o + 2] * (1 - wgt) + hb[i] * wgt);
      data[o + 3] = Math.round(Math.max(curA, curA * (1 - wgt) + ha[i] * wgt));
    }
  }
}

/**
 * Applies a single surgical brush stroke (`erase`, `restore` from source, `heal` hole-fill, or `color`)
 * in canvas coordinates onto `part`, automatically expanding bounds when painting outside the current bbox
 * and trimming/padding alpha edges on output.
 */
export function applyBrushStroke(
  part: Part,
  stroke: BrushStroke,
  source?: RawImage | null,
  canvasSize?: { height: number; width: number },
): Part {
  if (stroke.points.length === 0) return part;
  const radius = clamp(stroke.radius, 1, 120);
  const hardness = clamp(stroke.hardness ?? 0.7, 0, 1);
  const strength = clamp(stroke.strength ?? 1, 0.05, 1);

  const px0 = Math.round(part.x);
  const py0 = Math.round(part.y);
  const px1 = px0 + part.image.width;
  const py1 = py0 + part.image.height;

  const canExpand = stroke.mode !== 'erase';
  let minX = px0;
  let minY = py0;
  let maxX = px1;
  let maxY = py1;

  if (canExpand) {
    const pad = Math.ceil(radius) + 2;
    for (const pt of stroke.points) {
      if (pt.x - pad < minX) minX = Math.floor(pt.x - pad);
      if (pt.y - pad < minY) minY = Math.floor(pt.y - pad);
      if (pt.x + pad > maxX) maxX = Math.ceil(pt.x + pad);
      if (pt.y + pad > maxY) maxY = Math.ceil(pt.y + pad);
    }
    const maxW = canvasSize?.width ?? source?.width;
    const maxH = canvasSize?.height ?? source?.height;
    if (maxW !== undefined && maxH !== undefined) {
      minX = Math.max(0, minX);
      minY = Math.max(0, minY);
      maxX = Math.min(maxW, maxX);
      maxY = Math.min(maxH, maxY);
    }
  }

  const w = Math.max(1, maxX - minX);
  const h = Math.max(1, maxY - minY);
  const work = createImage(w, h);
  const wd = work.data;

  // Copy existing part image into working ROI
  const ox = px0 - minX;
  const oy = py0 - minY;
  for (let y = 0; y < part.image.height; y++) {
    const dy = oy + y;
    if (dy < 0 || dy >= h) continue;
    for (let x = 0; x < part.image.width; x++) {
      const dx = ox + x;
      if (dx < 0 || dx >= w) continue;
      const so = (y * part.image.width + x) * 4;
      const doff = (dy * w + dx) * 4;
      wd[doff] = part.image.data[so];
      wd[doff + 1] = part.image.data[so + 1];
      wd[doff + 2] = part.image.data[so + 2];
      wd[doff + 3] = part.image.data[so + 3];
    }
  }

  const mask = rasterizeStrokeMask(stroke.points, minX, minY, w, h, radius, hardness);

  if (stroke.mode === 'erase') {
    for (let i = 0; i < w * h; i++) {
      const m = mask[i];
      if (m <= 0) continue;
      const o = i * 4;
      if (wd[o + 3] === 0) continue;
      wd[o + 3] = Math.round(wd[o + 3] * (1 - m * strength));
    }
  } else if (stroke.mode === 'restore' && source) {
    const sw = source.width;
    const sh = source.height;
    const sd = source.data;
    for (let y = 0; y < h; y++) {
      const sy = minY + y;
      if (sy < 0 || sy >= sh) continue;
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const m = mask[row + x];
        if (m <= 0) continue;
        const sx = minX + x;
        if (sx < 0 || sx >= sw) continue;
        const so = (sy * sw + sx) * 4;
        const sa = sd[so + 3];
        if (sa < 8) continue;
        const wgt = clamp(m * strength, 0, 1);
        const doff = (row + x) * 4;
        const curA = wd[doff + 3];
        if (curA < 8) {
          wd[doff] = sd[so];
          wd[doff + 1] = sd[so + 1];
          wd[doff + 2] = sd[so + 2];
          wd[doff + 3] = Math.round(sa * wgt);
        } else {
          wd[doff] = Math.round(wd[doff] * (1 - wgt) + sd[so] * wgt);
          wd[doff + 1] = Math.round(wd[doff + 1] * (1 - wgt) + sd[so + 1] * wgt);
          wd[doff + 2] = Math.round(wd[doff + 2] * (1 - wgt) + sd[so + 2] * wgt);
          wd[doff + 3] = Math.round(Math.max(curA, curA * (1 - wgt) + sa * wgt));
        }
      }
    }
  } else if (stroke.mode === 'heal') {
    healRegionInPlace(work, mask, strength);
  } else if (stroke.mode === 'color') {
    const [cr, cg, cb] = stroke.color ?? [240, 220, 210];
    for (let i = 0; i < w * h; i++) {
      const m = mask[i];
      if (m <= 0) continue;
      const sa = clamp(m * strength, 0, 1);
      const o = i * 4;
      const da = wd[o + 3] / 255;
      const oa = sa + da * (1 - sa);
      if (oa <= 0) continue;
      wd[o] = Math.round((cr * sa + wd[o] * da * (1 - sa)) / oa);
      wd[o + 1] = Math.round((cg * sa + wd[o + 1] * da * (1 - sa)) / oa);
      wd[o + 2] = Math.round((cb * sa + wd[o + 2] * da * (1 - sa)) / oa);
      wd[o + 3] = Math.round(oa * 255);
    }
  }

  const trimmed = trimTransparent(work);
  if (!trimmed) {
    // Keep at least a 1x1 transparent placeholder instead of throwing if user erased everything
    return { ...part, image: createImage(1, 1) };
  }
  padAlphaEdges(trimmed.image);
  return {
    ...part,
    image: trimmed.image,
    x: minX + trimmed.dx,
    y: minY + trimmed.dy,
  };
}
