import { evaluateProductionQA, type ProductionQAReport } from './productionQA.ts';
import { assemblePsdLayers, readPsd, type SeeThroughSidecar } from './psd.ts';
import { autoHealProductionQA } from './qaAutoHeal.ts';
import { evaluateCompositeQA, isDynamicVariantId, type CompositeQAReport } from './splitRefine.ts';
import type { Box, Layout, Part, RawImage } from './types.ts';

export interface ExistingRigSnapshot {
  parts: readonly Part[];
  layout: Layout;
  canvas: { width: number; height: number };
  source?: RawImage | null;
}

export interface SyncRefinedPsdOptions {
  /** Current Studio model snapshot to preserve tuned layout/pivots/metadata and compute a layer-level diff. */
  existing?: ExistingRigSnapshot | null;
  /** Optional See-through `*.psd.json` depth sidecar. */
  sidecar?: SeeThroughSidecar | null;
  /** When true, runs zero-cost closed-loop QA auto-heal after import (default false so artist pixels stay bit-exact). */
  autoHeal?: boolean;
}

export interface PsdSyncSummary {
  totalLayers: number;
  matchedLayers: string[];
  updatedLayers: string[];
  addedLayers: string[];
  removedLayers: string[];
  skippedHiddenLayers: string[];
  preservedPivots: number;
  preservedClippings: number;
  preservedBlendModes: number;
  expressionVariants: number;
  hasReferenceGuide: boolean;
  layoutPreserved: boolean;
  autoHealed: boolean;
  qaBefore: ProductionQAReport;
  qaAfter: ProductionQAReport;
  compositeQA: CompositeQAReport | null;
}

export interface SyncRefinedPsdResult {
  parts: Part[];
  canvas: { width: number; height: number };
  layout: Layout;
  referenceGuide: RawImage | null;
  warnings: string[];
  summary: PsdSyncSummary;
}

function scaleBox(b: Box, sx: number, sy: number): Box {
  return { h: b.h * sy, w: b.w * sx, x: b.x * sx, y: b.y * sy };
}

function scaleLayoutXY(layout: Layout, sx: number, sy: number): Layout {
  return {
    axisX: layout.axisX * sx,
    bounds: scaleBox(layout.bounds, sx, sy),
    eyeL: scaleBox(layout.eyeL, sx, sy),
    eyeR: scaleBox(layout.eyeR, sx, sy),
    face: scaleBox(layout.face, sx, sy),
    mouth: scaleBox(layout.mouth, sx, sy),
    neckY: layout.neckY * sy,
  };
}

/** Fast byte-exact RGBA image comparison (compares visible pixels; ignores RGB where alpha === 0). */
function visiblePixelsEqual(a: RawImage, b: RawImage): boolean {
  if (a.width !== b.width || a.height !== b.height) return false;
  const da = a.data;
  const db = b.data;
  const len = da.length;
  for (let i = 0; i < len; i += 4) {
    const aa = da[i + 3];
    const ab = db[i + 3];
    if (aa !== ab) return false;
    if (aa === 0) continue;
    if (da[i] !== db[i] || da[i + 1] !== db[i + 1] || da[i + 2] !== db[i + 2]) return false;
  }
  return true;
}

function partChanged(prev: Part, next: Part, prevRank: number, nextRank: number): boolean {
  if (Math.round(prev.x) !== Math.round(next.x) || Math.round(prev.y) !== Math.round(next.y)) return true;
  if ((prev.clippingId ?? '') !== (next.clippingId ?? '')) return true;
  if ((prev.blendMode ?? 'normal') !== (next.blendMode ?? 'normal')) return true;
  if (prevRank !== nextRank) return true;
  return !visiblePixelsEqual(prev.image, next.image);
}

/**
 * Bidirectional PSD round-trip sync engine:
 * Imports an externally refined PSD (Cubism 5 Standard, Studio export, Photoshop/CSP, or See-through V3),
 * preserves tuned rig metadata (layout, pivots, parallax depth, labels) from the active character when compatible,
 * computes an exact layer-level diff (`updated` / `added` / `removed`), and evaluates live 5-axis Production QA
 * (including static composite PSNR/IoU against the embedded `Reference_Guide` when present).
 */
export function syncRefinedPsd(
  psdBytes: Uint8Array,
  opts: SyncRefinedPsdOptions = {},
): SyncRefinedPsdResult {
  const doc = readPsd(psdBytes);
  const assembled = assemblePsdLayers(doc, opts.sidecar);
  const { canvas, warnings } = assembled;
  const existing = opts.existing ?? null;

  const existingById = new Map<string, Part>();
  const existingRankById = new Map<string, number>();
  if (existing) {
    const sortedExisting = [...existing.parts].sort((a, b) => a.z - b.z);
    for (let i = 0; i < sortedExisting.length; i++) {
      existingById.set(sortedExisting[i].id, sortedExisting[i]);
      existingRankById.set(sortedExisting[i].id, i);
    }
  }

  const sx = existing && existing.canvas.width > 0 ? canvas.width / existing.canvas.width : 1;
  const sy = existing && existing.canvas.height > 0 ? canvas.height / existing.canvas.height : 1;
  const aspectCompatible = !existing || Math.abs(sx - sy) / Math.max(1e-6, Math.max(sx, sy)) <= 0.15;

  let preservedPivots = 0;
  const matchedLayers: string[] = [];
  const updatedLayers: string[] = [];
  const addedLayers: string[] = [];

  const sortedIncoming = [...assembled.parts].sort((a, b) => a.z - b.z);
  const mergedParts: Part[] = sortedIncoming.map((incoming, nextRank) => {
    const prev = existingById.get(incoming.id);
    if (!prev) {
      addedLayers.push(incoming.id);
      return incoming;
    }
    matchedLayers.push(incoming.id);

    const nextPivot =
      prev.pivot && aspectCompatible
        ? { x: prev.pivot.x * sx, y: prev.pivot.y * sy }
        : incoming.pivot;
    if (prev.pivot && aspectCompatible) preservedPivots++;

    const merged: Part = {
      ...incoming,
      // Preserve Studio display names & parallax depth unless the incoming sidecar set a depth override
      depth: incoming.depth ?? prev.depth,
      group: prev.group ?? incoming.group,
      head: prev.head !== undefined ? prev.head : incoming.head,
      name: prev.name || incoming.name,
      ...(prev.nameZh ? { nameZh: prev.nameZh } : incoming.nameZh ? { nameZh: incoming.nameZh } : {}),
      ...(nextPivot ? { pivot: nextPivot } : {}),
    };

    const prevRank = existingRankById.get(incoming.id) ?? -1;
    if (partChanged(prev, merged, prevRank, nextRank)) {
      updatedLayers.push(incoming.id);
    }
    return merged;
  });

  const incomingIds = new Set(mergedParts.map((p) => p.id));
  const removedLayers: string[] = [];
  if (existing) {
    for (const p of existing.parts) {
      if (!incomingIds.has(p.id)) removedLayers.push(p.id);
    }
  }

  // Decide whether to preserve the character's tuned layout (scaled if canvas resized) or adopt PSD-derived layout.
  // Keep tuned layout when aspect ratio matches AND the face box hasn't been relocated significantly in Photoshop.
  let layout = assembled.layout;
  let layoutPreserved = false;
  if (existing && aspectCompatible && existing.layout.face.w > 0 && existing.layout.face.h > 0) {
    const scaledExisting = scaleLayoutXY(existing.layout, sx, sy);
    const facePart = mergedParts.find((p) => p.id === 'face' || p.id === 'face_base');
    let faceMovedFar = false;
    if (facePart) {
      const fCx = facePart.x + facePart.image.width / 2;
      const fCy = facePart.y + facePart.image.height / 2;
      const eCx = scaledExisting.face.x + scaledExisting.face.w / 2;
      const eCy = scaledExisting.face.y + scaledExisting.face.h / 2;
      const shift = Math.hypot(fCx - eCx, fCy - eCy);
      if (shift > Math.max(scaledExisting.face.w, scaledExisting.face.h) * 0.25) {
        faceMovedFar = true;
      }
    }
    if (!faceMovedFar) {
      layout = scaledExisting;
      layoutPreserved = true;
    }
  }

  // Resolve reference artwork for static composite fidelity QA (prefer embedded Reference_Guide, else existing source)
  const referenceGuide = assembled.referenceGuide ?? null;
  const qaReference =
    referenceGuide && referenceGuide.width === canvas.width && referenceGuide.height === canvas.height
      ? referenceGuide
      : existing?.source && existing.source.width === canvas.width && existing.source.height === canvas.height
        ? existing.source
        : null;

  const evalComposite = (parts: readonly Part[]): CompositeQAReport | null => {
    if (!qaReference) return null;
    try {
      const inputs = parts.map((p) => ({
        id: p.id,
        image: p.image,
        x: p.x,
        y: p.y,
        z: p.z,
        ...(p.clippingId ? { clippingId: p.clippingId } : {}),
        ...(p.blendMode && p.blendMode !== 'normal' ? { blendMode: p.blendMode } : {}),
      }));
      return evaluateCompositeQA(inputs, qaReference);
    } catch {
      return null;
    }
  };

  let finalParts = mergedParts;
  let compositeQA = evalComposite(finalParts);
  const qaBefore = evaluateProductionQA(finalParts, layout, canvas, { compositeQA });
  let qaAfter = qaBefore;
  let autoHealed = false;

  if (opts.autoHeal) {
    const healed = autoHealProductionQA(finalParts, layout, canvas, {
      compositeQA,
      source: qaReference,
    });
    if (healed.changedPartIds.length > 0) {
      finalParts = healed.parts;
      compositeQA = evalComposite(finalParts);
      qaAfter = evaluateProductionQA(finalParts, layout, canvas, { compositeQA });
      autoHealed = true;
    }
  }

  let preservedClippings = 0;
  let preservedBlendModes = 0;
  let expressionVariants = 0;
  for (const p of finalParts) {
    if (p.clippingId) preservedClippings++;
    if (p.blendMode && p.blendMode !== 'normal') preservedBlendModes++;
    if (isDynamicVariantId(p.id)) expressionVariants++;
  }

  return {
    canvas,
    layout,
    parts: finalParts,
    referenceGuide,
    summary: {
      addedLayers,
      autoHealed,
      compositeQA,
      expressionVariants,
      hasReferenceGuide: !!referenceGuide,
      layoutPreserved,
      matchedLayers,
      preservedBlendModes,
      preservedClippings,
      preservedPivots,
      qaAfter,
      qaBefore,
      removedLayers,
      skippedHiddenLayers: assembled.skippedHiddenLayers ?? [],
      totalLayers: finalParts.length,
      updatedLayers,
    },
    warnings,
  };
}
