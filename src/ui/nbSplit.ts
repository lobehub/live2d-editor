import { analyzeSplitParts, createImageTopic, detectFaceLayout, detectParts, fetchGeneratedBlob, generateImage, uploadReference } from '../platform/index.ts';
import { applyCommercialStage2, type CommercialStage2Stats } from '../core/commercialSplit.ts';
import {
  appendSingleLayerOutpaintAddendum,
  buildEdgeOutpaintPrompt,
  compositeOutpaintedImage,
  computeOutpaintLayout,
  computeSingleLayerExpandGeom,
  CROPPED_EDGES,
  type CroppedEdge,
  detectCroppedEdges,
  detectLayerClippedEdges,
  detectMaskCroppedEdges,
  type EdgeCropReport,
  eligibleCroppedEdgesForLayer,
  expandCanvasToFitParts,
  mergeEdgeCropWithSuitability,
  prepareOutpaintCanvas,
} from '../core/edgeOutpaint.ts';
import { deriveProceduralLayers, extractResidualAccessories, subdivideHairLayers } from '../core/hybridSplit.ts';
import { autoHealProductionQA } from '../core/qaAutoHeal.ts';
import {
  buildSpriteSheetPrompt,
  computeSpriteSheetGeometry,
  sliceSpriteSheet,
  spriteCellCaption,
  type SpriteBatchPlanItem,
  type SpriteSheetGeometry,
} from '../core/spriteSheet.ts';
import { cleanReferenceBackground, isFaceLayoutCorrupted, resolveFaceLayoutFromLayers, sanitizeLayout, type FullLayerSample } from '../core/segmentation.ts';
import {
  alignEyeScleraToPeers,
  anchorArmShoulderPivots,
  carveDuplicateLimbsFromBody,
  cleanFaceBrowResidue,
  cleanFaceFeatureResidue,
  type CompositeQAReport,
  ensureEyeIrisesInSclera,
  evaluateCompositeQA,
  extendArmUnderBody,
  extendHairRootsUnderParent,
  extendLegUnderSkirt,
  extendNeckUnderFace,
  extendShoulderCapUnderTorso,
  facialFeatureBoxesOf,
  harmonizeFaceVariantsToFace,
  healSkirtHemCreaseOnLegs,
  isLayerMisplaced,
  isRearBodyGarmentLabel,
  type OcclusionConflict,
  promoteOccludingArmSegments,
  recoverMissingNeckFromSource,
  refinePlacedLayer,
  restoreVisibleSourcePixels,
  sanitizeClosedEyeVariants,
  sanitizeEyeHighlightsInSclera,
  sanitizeNeckLayerOrder,
  separateBackSkirt,
  solveOcclusionDag,
  splitLeftRightCC,
  stripOpaqueFlatBackdrop,
  type SourceForegroundMask,
} from '../core/splitRefine.ts';
import type { PartManifest } from '../core/zip.ts';
import {
  CLOSEUPS,
  detectedFaceToLayout,
  type DetectedPart,
  fallbackSplitAnalysis,
  isCustomLayer,
  type CloseupGeom,
  type CloseupId,
  type CloseupSpec,
  closeupGeom,
  closeupToModel,
  type CropId,
  expandRect,
  FACE_COVER_LIMIT,
  LAYER_PREFIX,
  type LayerId,
  LAYERS,
  nearestRatio,
  opaqueShare,
  layerResolution,
  paddedSize,
  scaleLayout,
  type Ratio,
  type Rect,
  type SplitArtworkAnalysis,
  type SplitSubdivisionOptions,
  type Tier,
  tierPrompt,
  ULTRA_DEFAULT,
  unionRect,
} from '../lib/splitPlan.ts';
import { blobToRaw, rawToCanvas } from './imageio.ts';
import { type Model, splitLocal } from './model.ts';
import type { Layout, Part, RawImage } from '../core/types.ts';

const MAX_REFERENCE_BYTES = 3.8 * 1024 * 1024;

const toBlob = (c: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> =>
  new Promise((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error('encode failed'))), type, quality));

/** The picture on a white canvas of exactly a ratio the model takes, small enough to upload, plus unpadded edge-crop detection. */
export async function prepareReference(source: Blob): Promise<{ blob: Blob; edgeCrop: EdgeCropReport; height: number; ratio: ReturnType<typeof nearestRatio>; srcRect: Rect; width: number }> {
  const bmp = await createImageBitmap(source);
  const ratio = nearestRatio(bmp.width, bmp.height);
  const { canvasH, canvasW, scale } = paddedSize(bmp.width, bmp.height, ratio);
  const c = document.createElement('canvas');
  c.width = canvasW;
  c.height = canvasH;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, canvasW, canvasH);
  const w = bmp.width * scale;
  const h = bmp.height * scale;
  // Normalize opaque dark/framed/watermarked inputs onto a clean studio white background before padding
  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = Math.max(1, Math.round(w));
  srcCanvas.height = Math.max(1, Math.round(h));
  const sg = srcCanvas.getContext('2d', { willReadFrequently: true })!;
  sg.imageSmoothingQuality = 'high';
  sg.drawImage(bmp, 0, 0, srcCanvas.width, srcCanvas.height);
  bmp.close();
  const srcImg = sg.getImageData(0, 0, srcCanvas.width, srcCanvas.height);
  const srcRaw: RawImage = { data: srcImg.data, height: srcCanvas.height, width: srcCanvas.width };
  let edgeCrop = detectCroppedEdges(srcRaw);
  const cleaned = cleanReferenceBackground(srcRaw);
  if (cleaned.changed) {
    sg.putImageData(new ImageData(new Uint8ClampedArray(cleaned.image.data), cleaned.image.width, cleaned.image.height), 0, 0);
    if (edgeCrop.fullBleed || !edgeCrop.clipped) {
      const cleanedCrop = detectCroppedEdges(cleaned.image);
      if (cleanedCrop.clipped) edgeCrop = cleanedCrop;
    }
  }
  const offX = Math.round((canvasW - srcCanvas.width) / 2);
  const offY = Math.round((canvasH - srcCanvas.height) / 2);
  g.drawImage(srcCanvas, offX, offY);
  let blob = await toBlob(c, 'image/png');
  if (blob.size > MAX_REFERENCE_BYTES) blob = await toBlob(c, 'image/jpeg', 0.92);
  return { blob, edgeCrop, height: canvasH, ratio, srcRect: { h: srcCanvas.height, w: srcCanvas.width, x: offX, y: offY }, width: canvasW };
}

export type OutpaintTransportStage = 'preparing' | 'uploading' | 'running' | 'downloading' | 'compositing';

export interface OutpaintEdgesResult {
  addedForegroundPixels: number;
  alignedMae: number;
  blob: Blob;
  usedPixelLock: boolean;
}

/**
 * Expands the canvas along the detected clipped frame edge(s) (`left`, `right`, `top`), calls Nano Banana 3 (2K)
 * once to seamlessly complete the cropped silhouette (e.g. cut-off arm/sleeve/hair/hat), and pixel-lock composites
 * the untouched original interior so facial features and art style stay 100% faithful.
 */
export async function outpaintCroppedEdges(
  source: Blob,
  edges: readonly CroppedEdge[],
  signal: AbortSignal,
  onStatus?: (stage: OutpaintTransportStage) => void,
): Promise<OutpaintEdgesResult> {
  onStatus?.('preparing');
  const raw = await blobToRaw(source, 2048);
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

  const detected = detectCroppedEdges(raw);
  const layout = computeOutpaintLayout(raw.width, raw.height, edges, {
    bottomTouched: detected.bottomTouched,
    maxSide: 2048,
  });
  const { canvas, cleanedOriginal } = prepareOutpaintCanvas(raw, layout);
  const paddedCanvasEl = rawToCanvas(canvas);
  let paddedBlob = await toBlob(paddedCanvasEl, 'image/png');
  if (paddedBlob.size > MAX_REFERENCE_BYTES) paddedBlob = await toBlob(paddedCanvasEl, 'image/jpeg', 0.92);
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

  onStatus?.('uploading');
  const ext = paddedBlob.type === 'image/png' ? 'png' : 'jpg';
  const refUrl = await uploadReference(paddedBlob, `live2d-outpaint-source.${ext}`);
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

  onStatus?.('running');
  const prompt = buildEdgeOutpaintPrompt(layout.edges, { bottomFlush: layout.bottomFlush });
  const img = await generateImage(
    {
      aspectRatio: layout.ratio,
      imageUrls: [refUrl],
      prompt,
      resolution: '2K',
    },
    {
      onStatus: () => {
        if (!signal.aborted) onStatus?.('running');
      },
      signal,
    },
  );
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

  onStatus?.('downloading');
  const genBlob = await fetchGeneratedBlob(img.url);
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

  onStatus?.('compositing');
  const genRaw = await blobToRaw(genBlob, 2048);
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

  const composited = compositeOutpaintedImage(cleanedOriginal, genRaw, layout);
  const outCanvas = rawToCanvas(composited.image);
  let outBlob = await toBlob(outCanvas, 'image/png');
  if (outBlob.size > MAX_REFERENCE_BYTES) outBlob = await toBlob(outCanvas, 'image/jpeg', 0.92);

  return {
    addedForegroundPixels: composited.addedForegroundPixels,
    alignedMae: composited.alignedMae,
    blob: outBlob,
    usedPixelLock: composited.usedPixelLock,
  };
}

/** A close-up of `rect` on a white canvas of `ratio`, enlarged to fit, ready to upload as a reference picture. */
async function cropCloseup(raw: RawImage, rect: Rect, ratio: Ratio): Promise<{ blob: Blob; geom: CloseupGeom }> {
  const geom = closeupGeom(rect, ratio);
  const c = document.createElement('canvas');
  c.width = geom.canvasW;
  c.height = geom.canvasH;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.imageSmoothingQuality = 'high';
  g.drawImage(rawToCanvas(raw), rect.x, rect.y, rect.w, rect.h, geom.ox, geom.oy, rect.w * geom.u, rect.h * geom.u);
  let blob = await toBlob(c, 'image/png');
  if (blob.size > MAX_REFERENCE_BYTES) blob = await toBlob(c, 'image/jpeg', 0.92);
  return { blob, geom };
}

export type SplitLayerId = string;

/** What is known about the picture before anything is drawn: its reference canvas, the local split and the close-up crops. */
export interface SplitCtx {
  crops: Map<CropId, { blob: Blob; geom: CloseupGeom }>;
  /** Deterministic pixel-level cropped frame edge report measured on the unpadded original source. */
  edgeCrop?: EdgeCropReport;
  /** Temporarily expanded white reference canvases keyed by edge list for single-layer cropped-edge completion. */
  expandedRefs?: Map<string, { blob: Blob; geom: CloseupGeom }>;
  local: Model;
  /** True when the caller supplied a tuned layout (e.g. a saved work/sample), so auto-refinement must not override it. */
  lockedLayout: boolean;
  raw: RawImage;
  ref: { blob: Blob; height: number; ratio: Ratio; srcRect?: Rect; width: number };
  /** reference pictures already uploaded (one upload each, shared by every layer that needs it) */
  uploads: Map<string, Promise<string>>;
  topic?: Promise<string>;
  /** optional vision-model face/eye/mouth layout detection started in parallel with full-canvas anchor layers */
  visionLayout?: Promise<Layout | null>;
}

const CROP_RATIO: Record<CropId, Ratio> = { eyes: '16:9', face: '3:4' };

async function buildCrops(raw: RawImage, lay: Layout): Promise<Map<CropId, { blob: Blob; geom: CloseupGeom }>> {
  const rects = {
    eyes: expandRect(unionRect(lay.eyeL, lay.eyeR), 0.25, 1.2, raw.width, raw.height),
    face: expandRect(lay.face, 0.3, 0.3, raw.width, raw.height),
  };
  const crops = new Map<CropId, { blob: Blob; geom: CloseupGeom }>();
  for (const id of ['face', 'eyes'] as CropId[]) crops.set(id, await cropCloseup(raw, rects[id], CROP_RATIO[id]));
  return crops;
}

/** Everything that can fail without costing anything: decode the picture, find the face, cut the close-ups. */
export async function prepareSplit(source: Blob, layout?: Partial<Layout>): Promise<SplitCtx> {
  const ref = await prepareReference(source);
  const raw = await blobToRaw(ref.blob, 2048);
  const local = splitLocal('source', raw);
  // a layout given in pixels of the source picture replaces the one found in it (local detection is unreliable on pale hair).
  // The source is assumed to have a supported ratio already, so the reference canvas is just the source scaled.
  if (layout) {
    const src = await createImageBitmap(source);
    const k = raw.width / src.width;
    src.close();
    const box = (r: Rect): Rect => ({ h: r.h * k, w: r.w * k, x: r.x * k, y: r.y * k });
    const l = local.layout;
    if (layout.face) l.face = box(layout.face);
    if (layout.eyeL) l.eyeL = box(layout.eyeL);
    if (layout.eyeR) l.eyeR = box(layout.eyeR);
    if (layout.mouth) l.mouth = box(layout.mouth);
    l.axisX = layout.axisX !== undefined ? layout.axisX * k : l.face.x + l.face.w / 2;
    l.neckY = layout.neckY !== undefined ? layout.neckY * k : l.face.y + l.face.h;
  }
  const crops = await buildCrops(raw, local.layout);
  return { crops, edgeCrop: ref.edgeCrop, local, lockedLayout: !!layout, raw, ref, uploads: new Map() };
}

/** Returns the close-up geometry that will be used to draw `id`, or undefined for full-canvas layers. */
export const cropGeomOf = (ctx: SplitCtx, id: SplitLayerId): CloseupGeom | undefined => {
  if (id in LAYERS || isCustomLayer(id)) return undefined;
  return ctx.crops.get(CLOSEUPS[id as CloseupId].crop)?.geom;
};

/**
 * Kicks off vision-model face/eye/mouth localisation on the full reference picture in parallel with Wave 1
 * full-canvas generations (reuses the same upload, adds zero extra wait, and silently resolves to null if unavailable).
 */
export function startVisionFaceLayout(ctx: SplitCtx): void {
  if (ctx.lockedLayout || ctx.visionLayout) return;
  ctx.visionLayout = (async () => {
    try {
      const url = await referenceUrl(ctx, 'full');
      const det = await detectFaceLayout(url);
      if (!det) return null;
      const mapped = detectedFaceToLayout(det, ctx.raw.width, ctx.raw.height, ctx.local.layout.bounds);
      return mapped ? sanitizeLayout(mapped, ctx.raw.width, ctx.raw.height) : null;
    } catch {
      return null;
    }
  })();
}

/**
 * Rejects an unanchored vision-model face box that jumps downward out of an already valid upper-head layout
 * into the chest/hands area (or shrinks into a tiny lower pocket).
 */
function isSuspiciousVisionJump(existing: Layout, vision: Layout): boolean {
  const bounds = existing.bounds;
  const existingCy = existing.face.y + existing.face.h / 2;
  const existingCyRel = (existingCy - bounds.y) / Math.max(1, bounds.h);
  if (existingCyRel > 0.36) return false;
  const visionCy = vision.face.y + vision.face.h / 2;
  const jumpedDown = vision.face.y > existing.face.y + existing.face.h * 0.6;
  const existingArea = Math.max(1, existing.face.w * existing.face.h);
  const visionArea = vision.face.w * vision.face.h;
  const tinyLowerPocket = visionCy > existingCy + existing.face.h * 0.5 && visionArea < existingArea * 0.5;
  return jumpedDown || tinyLowerPocket;
}

/**
 * Refines `ctx.local.layout` and re-cuts the `face` / `eyes` close-up crops before drawing face/eye/mouth close-ups.
 * Cross-checks any vision-model face layout against the RGB-verified full-canvas anchor layers (`front_hair`, `body`,
 * `arm_l`, `arm_r`, `back_hair`) and falls back to the anchor-verified head opening so a hallucinated vision box or
 * corrupted saved chest/hands layout can never drag face/eye close-ups into the torso/hands.
 */
export async function refineSplitCrops(ctx: SplitCtx, done: Map<SplitLayerId, DoneLayer>): Promise<boolean> {
  const hasAnchors = done.has('front_hair') && done.has('body');
  if (ctx.lockedLayout && !hasAnchors) return false;
  if (!ctx.lockedLayout) startVisionFaceLayout(ctx);
  let vision = ctx.visionLayout ? await ctx.visionLayout.catch(() => null) : null;
  let refined: Layout | null = null;
  if (hasAnchors) {
    const maxSide = 512;
    const s = Math.min(1, maxSide / Math.max(ctx.raw.width, ctx.raw.height));
    const aw = Math.max(1, Math.round(ctx.raw.width * s));
    const ah = Math.max(1, Math.round(ctx.raw.height * s));
    const canvas = document.createElement('canvas');
    canvas.width = aw;
    canvas.height = ah;
    const g = canvas.getContext('2d', { willReadFrequently: true })!;
    const samples: FullLayerSample[] = [];
    for (const [id, entry] of done) {
      if (!(id in LAYERS) && !isCustomLayer(id)) continue;
      const bmp = await createImageBitmap(entry.file);
      g.clearRect(0, 0, aw, ah);
      g.drawImage(bmp, 0, 0, aw, ah);
      bmp.close();
      const img = g.getImageData(0, 0, aw, ah);
      samples.push({ id, image: { data: new Uint8ClampedArray(img.data), height: ah, width: aw } });
    }
    const wasLocked = ctx.lockedLayout;
    if (wasLocked) {
      if (!isFaceLayoutCorrupted(ctx.raw, samples, ctx.local.layout.face)) return false;
      ctx.lockedLayout = false;
      startVisionFaceLayout(ctx);
      vision = ctx.visionLayout ? await ctx.visionLayout.catch(() => null) : null;
    }
    refined = resolveFaceLayoutFromLayers(ctx.raw, samples, {
      existing: ctx.local.layout,
      locked: wasLocked,
      vision,
    });
    if (wasLocked && !refined) ctx.lockedLayout = true;
  } else if (vision && !isSuspiciousVisionJump(ctx.local.layout, vision)) {
    refined = vision;
  }
  if (!refined) return false;
  ctx.local.layout = refined;
  ctx.crops = await buildCrops(ctx.raw, refined);
  ctx.uploads.delete('face');
  ctx.uploads.delete('eyes');
  return true;
}

/** What a layer is, in words: the part of its prompt a person can edit. */
export const layerDefaultPrompt = (
  id: SplitLayerId,
  tierId: Tier['id'] = 'standard',
  extras: DetectedPart[] = [],
  activeUltraLayers: readonly LayerId[] = ULTRA_DEFAULT,
): string => tierPrompt(id, tierId, extras, activeUltraLayers) ?? (id in LAYERS ? LAYERS[id as keyof typeof LAYERS] : CLOSEUPS[id as CloseupId].prompt);

const referenceUrl = (ctx: SplitCtx, which: 'full' | CropId): Promise<string> => {
  let p = ctx.uploads.get(which);
  if (!p) {
    const blob = which === 'full' ? ctx.ref.blob : ctx.crops.get(which)!.blob;
    p = uploadReference(blob, `${which === 'full' ? 'live2d-source' : `closeup-${which}`}.${blob.type === 'image/png' ? 'png' : 'jpg'}`);
    // a failed upload is tried again next time, not remembered
    p.catch(() => ctx.uploads.delete(which));
    ctx.uploads.set(which, p);
  }
  return p;
};

const expandCacheKey = (geom: CloseupGeom): string =>
  `expand:${geom.canvasW}x${geom.canvasH}:${Math.round(geom.ox)},${Math.round(geom.oy)}:${geom.ratio}`;

async function buildExpandedReference(raw: RawImage, geom: CloseupGeom): Promise<Blob> {
  const c = document.createElement('canvas');
  c.width = geom.canvasW;
  c.height = geom.canvasH;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.imageSmoothingQuality = 'high';
  g.drawImage(
    rawToCanvas(raw),
    geom.cx,
    geom.cy,
    geom.cw,
    geom.ch,
    Math.round(geom.ox),
    Math.round(geom.oy),
    Math.round(geom.cw * geom.u),
    Math.round(geom.ch * geom.u),
  );
  let blob = await toBlob(c, 'image/png');
  if (blob.size > MAX_REFERENCE_BYTES) blob = await toBlob(c, 'image/jpeg', 0.92);
  return blob;
}

const expandedReferenceUrl = (ctx: SplitCtx, geom: CloseupGeom, blob: Blob): Promise<string> => {
  const key = expandCacheKey(geom);
  let p = ctx.uploads.get(key);
  if (!p) {
    p = uploadReference(blob, `live2d-source-expand.${blob.type === 'image/png' ? 'png' : 'jpg'}`);
    p.catch(() => ctx.uploads.delete(key));
    ctx.uploads.set(key, p);
  }
  return p;
};

export interface SingleLayerOutpaintPlan {
  edges: CroppedEdge[];
  geom?: CloseupGeom;
}

/**
 * Plans single-layer cropped-edge completion (without re-splitting other layers) for a full-canvas layer `id`.
 * Combines unpadded source edge detection, optional VLM suitability edges, already-drawn transparent layer border
 * contact (immune to complex/scenic backdrops), and local foreground-mask fallback. Builds a temporarily expanded
 * pure-white reference canvas ONLY when `ctx.raw` lacks sufficient margin along the clipped edge(s).
 */
export async function planLayerOutpaint(
  ctx: SplitCtx,
  id: SplitLayerId,
  opts: { existing?: DoneLayer; extraEdges?: readonly CroppedEdge[] } = {},
): Promise<SingleLayerOutpaintPlan> {
  if (!(id in LAYERS) && !isCustomLayer(id)) return { edges: [] };
  const eligible = eligibleCroppedEdgesForLayer(id);
  if (eligible.length === 0) return { edges: [] };

  const srcRect: Rect = ctx.ref.srcRect ?? { h: ctx.raw.height, w: ctx.raw.width, x: 0, y: 0 };
  const found = new Set<CroppedEdge>();
  for (const e of ctx.edgeCrop?.edges ?? []) {
    if (eligible.includes(e)) found.add(e);
  }
  for (const e of opts.extraEdges ?? []) {
    if (eligible.includes(e)) found.add(e);
  }

  // If regenerating an already-drawn layer: reuse expanded edges if it was previously expanded,
  // otherwise inspect its transparent silhouette directly against `srcRect` (works even on scenic backgrounds).
  if (opts.existing?.geom) {
    const g = opts.existing.geom;
    if (g.oy > 0 && eligible.includes('top')) found.add('top');
    if (g.ox > 0 && eligible.includes('left')) found.add('left');
    if (g.ox + g.cw * g.u < g.canvasW - 1 && eligible.includes('right')) found.add('right');
  } else if (opts.existing?.file && typeof createImageBitmap === 'function') {
    try {
      const layerRaw = await blobToRaw(opts.existing.file, 2048);
      for (const e of detectLayerClippedEdges(layerRaw, srcRect, ctx.raw.width, ctx.raw.height, eligible)) {
        found.add(e);
      }
    } catch {
      // ignore decode failures in partial/headless environments
    }
  }

  if (found.size === 0 && ctx.edgeCrop?.fullBleed && ctx.local.owner) {
    for (const e of detectMaskCroppedEdges(ctx.local.owner, ctx.raw.width, ctx.raw.height, srcRect, eligible)) {
      found.add(e);
    }
  }

  const edges = CROPPED_EDGES.filter((e) => found.has(e));
  if (edges.length === 0) return { edges: [] };

  const geom = computeSingleLayerExpandGeom(ctx.raw.width, ctx.raw.height, srcRect, edges, {
    bottomTouched: ctx.edgeCrop?.bottomTouched,
  });
  if (!geom) return { edges };

  const key = expandCacheKey(geom);
  ctx.expandedRefs ??= new Map();
  if (!ctx.expandedRefs.has(key) && typeof document !== 'undefined') {
    const blob = await buildExpandedReference(ctx.raw, geom);
    ctx.expandedRefs.set(key, { blob, geom });
  }
  return { edges, geom };
}

export interface DrawLayerOptions {
  /** Expanded canvas geometry for completing a single cropped-edge full-canvas layer beyond `ctx.raw`. */
  geom?: CloseupGeom;
  /** Cropped frame edges relevant to this layer so the prompt asks to smoothly complete them into white margin. */
  outpaintEdges?: readonly CroppedEdge[];
}

/** Draws one layer with Nano Banana 3 (one billed generation) and returns it as a PNG file. */
export async function drawLayer(
  ctx: SplitCtx,
  id: SplitLayerId,
  prompt: string,
  signal: AbortSignal,
  onStatus?: (s: string) => void,
  opts?: DrawLayerOptions,
): Promise<File> {
  const full = id in LAYERS || isCustomLayer(id);
  const crop = full ? null : CLOSEUPS[id as CloseupId].crop;
  let reference: string;
  let aspectRatio: Ratio;
  if (full && opts?.geom) {
    const key = expandCacheKey(opts.geom);
    let entry = ctx.expandedRefs?.get(key);
    if (!entry) {
      const blob = await buildExpandedReference(ctx.raw, opts.geom);
      ctx.expandedRefs ??= new Map();
      entry = { blob, geom: opts.geom };
      ctx.expandedRefs.set(key, entry);
    }
    reference = await expandedReferenceUrl(ctx, opts.geom, entry.blob);
    aspectRatio = opts.geom.ratio;
  } else {
    reference = await referenceUrl(ctx, crop ?? 'full');
    aspectRatio = crop ? CROP_RATIO[crop] : ctx.ref.ratio;
  }
  const finalPrompt =
    full && opts?.outpaintEdges?.length ? appendSingleLayerOutpaintAddendum(prompt, id, opts.outpaintEdges) : prompt;
  ctx.topic ??= createImageTopic();
  const topicId = await ctx.topic;
  const img = await generateImage({ aspectRatio, imageUrls: [reference], prompt: LAYER_PREFIX + finalPrompt, resolution: layerResolution(id), topicId }, { onStatus, signal });
  return new File([await fetchGeneratedBlob(img.url)], `${id}.png`, { type: 'image/png' });
}

export interface SpriteSheetBatchResult {
  blankIds: SplitLayerId[];
  calibrationMatch: number;
  files: Map<SplitLayerId, File>;
}

/** Composes the tiled reference grid sheet (numbered cells + white caption strips + trailing ORIGINAL calibration cell). */
function composeSpriteSheetCanvas(tile: RawImage, geo: SpriteSheetGeometry, captions: readonly string[]): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = geo.sheetW;
  c.height = geo.sheetH;
  const g = c.getContext('2d')!;
  g.fillStyle = '#808080';
  g.fillRect(0, 0, c.width, c.height);
  g.imageSmoothingQuality = 'high';

  const tileCanvas = rawToCanvas(tile);
  const bandH = Math.max(12, geo.cellH - geo.cellImgH);
  const fontSize = Math.max(11, Math.round(bandH * 0.56));
  const totalSlots = geo.cols * geo.rows;

  for (let i = 0; i < totalSlots; i++) {
    const r = Math.floor(i / geo.cols);
    const col = i % geo.cols;
    const x0 = Math.round(col * geo.cellW);
    const y0 = Math.round(r * geo.cellH);
    const cw = Math.round((col + 1) * geo.cellW) - x0;
    const ch = Math.round((r + 1) * geo.cellH) - y0;
    const imgH = Math.max(1, Math.round(geo.cellImgH));

    if (i < geo.populated) {
      g.drawImage(tileCanvas, 0, 0, tile.width, tile.height, x0, y0, cw, imgH);
      g.fillStyle = '#ffffff';
      g.fillRect(x0, y0 + imgH, cw, Math.max(1, ch - imgH));
      g.fillStyle = '#000000';
      g.font = `bold ${fontSize}px sans-serif`;
      g.textBaseline = 'middle';
      const label = i < captions.length ? `${i + 1}. ${captions[i]}` : `${i + 1}. ORIGINAL`;
      g.fillText(label, x0 + Math.max(6, Math.round(cw * 0.02)), y0 + imgH + Math.max(1, ch - imgH) / 2, cw - 12);
    } else {
      g.fillStyle = '#808080';
      g.fillRect(x0, y0, cw, ch);
    }
    g.strokeStyle = '#3c3c3c';
    g.lineWidth = 2;
    g.strokeRect(x0 + 1, y0 + 1, Math.max(1, cw - 2), Math.max(1, ch - 2));
  }
  return c;
}

/**
 * Draws a break-even batch of layers in a SINGLE Nano Banana 3 sprite-sheet call, then slices, shift-aligns,
 * and affine-color-calibrates every part against the trailing ORIGINAL cell. Throws if calibration fails so
 * the caller transparently falls back to individual layer generation.
 */
export async function drawSpriteSheetBatch(
  ctx: SplitCtx,
  batch: SpriteBatchPlanItem,
  promptsById: ReadonlyMap<SplitLayerId, string>,
  signal: AbortSignal,
  onStatus?: (s: string) => void,
): Promise<SpriteSheetBatchResult> {
  let tile: RawImage;
  let outputW: number;
  let outputH: number;
  if (batch.bucket === 'face' || batch.bucket === 'eyes') {
    const crop = ctx.crops.get(batch.bucket);
    if (!crop) throw new Error(`missing ${batch.bucket} crop for sprite sheet`);
    tile = await blobToRaw(crop.blob, 1536);
    outputW = tile.width;
    outputH = tile.height;
  } else {
    tile = ctx.raw;
    // Keep 2K hero layers at full source resolution; 1K small layers at ~1024px long side (matching individual 1K)
    if (batch.bucket === 'full_1k') {
      const s = Math.min(1, 1024 / Math.max(tile.width, tile.height));
      outputW = Math.max(1, Math.round(tile.width * s));
      outputH = Math.max(1, Math.round(tile.height * s));
    } else {
      outputW = tile.width;
      outputH = tile.height;
    }
  }
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

  const entries = batch.ids.map((id) => ({
    caption: spriteCellCaption(id),
    id,
    prompt: promptsById.get(id) ?? '',
  }));
  const geo = computeSpriteSheetGeometry(tile.width, tile.height, batch.ids.length, 2048);
  const sheetCanvas = composeSpriteSheetCanvas(tile, geo, entries.map((e) => e.caption));
  let sheetBlob = await toBlob(sheetCanvas, 'image/jpeg', 0.93);
  if (sheetBlob.size > MAX_REFERENCE_BYTES) sheetBlob = await toBlob(sheetCanvas, 'image/jpeg', 0.86);
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

  const refUrl = await uploadReference(sheetBlob, `live2d-sheet-${batch.bucket}-${batch.ids.length}.jpg`);
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

  ctx.topic ??= createImageTopic();
  const topicId = await ctx.topic;
  const prompt = buildSpriteSheetPrompt(batch.bucket, entries);
  const img = await generateImage(
    {
      aspectRatio: geo.aspect,
      imageUrls: [refUrl],
      prompt,
      resolution: batch.resolution,
      topicId,
    },
    { onStatus, signal },
  );
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

  const genBlob = await fetchGeneratedBlob(img.url);
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

  const maxDecode = batch.resolution === '4K' ? 4096 : 2048;
  const genRaw = await blobToRaw(genBlob, maxDecode);
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

  const sliced = sliceSpriteSheet(genRaw, geo, batch.ids, tile, { outputHeight: outputH, outputWidth: outputW });
  if (!sliced.alphaNative) {
    throw new Error('sprite sheet returned opaque backdrop without native alpha');
  }
  if (!sliced.calibrationOk) {
    throw new Error(`sprite sheet calibration below threshold (${(sliced.calibrationMatch * 100).toFixed(0)}%)`);
  }

  const files = new Map<SplitLayerId, File>();
  const blankIds: SplitLayerId[] = [];
  for (const cell of sliced.cells) {
    if (cell.blank) {
      blankIds.push(cell.id);
      continue;
    }
    const png = await toBlob(rawToCanvas(cell.image), 'image/png');
    files.set(cell.id, new File([png], `${cell.id}.png`, { type: 'image/png' }));
  }
  return { blankIds, calibrationMatch: sliced.calibrationMatch, files };
}

export interface DoneLayer { file: File; /** Close-up geometry active when this layer was drawn, so later crop refinements never shift already-drawn close-ups. */ geom?: CloseupGeom; version: number }

/** A number for each drawn file, so a placed layer is found again only for the very drawing it was made from (two tiers can both have a version 1 of the body). */
const fileIds = new WeakMap<File, number>();
const fileDims = new WeakMap<File, { height: number; width: number }>();
let lastFileId = 0;
const fileKey = (f: File): number => {
  let n = fileIds.get(f);
  if (!n) fileIds.set(f, (n = ++lastFileId));
  return n;
};
async function fileDimensions(f: File): Promise<{ height: number; width: number }> {
  const cached = fileDims.get(f);
  if (cached) return cached;
  const bmp = await createImageBitmap(f);
  const dims = { height: bmp.height, width: bmp.width };
  bmp.close();
  fileDims.set(f, dims);
  return dims;
}
export interface SplitEnhancementSummary {
  commercial?: CommercialStage2Stats;
  proceduralParts: string[];
  residualAccessoryParts: string[];
  subdividedHairParts: string[];
}

export interface Assembled {
  cleanedFace?: RawImage;
  enhancement?: SplitEnhancementSummary;
  entries: { image: RawImage; name: string }[];
  manifest: PartManifest;
  occlusionConflicts?: OcclusionConflict[];
  qa?: CompositeQAReport;
  /** Planned layers that were losslessly restored from the source artwork (e.g. crown residual fallback for headwear). */
  recoveredLayers?: Partial<Record<SplitLayerId, RawImage>>;
  /** When single-layer outpainting expanded `manifest.canvas` beyond the original `aiW x aiH` source frame, records where that base frame sits inside the expanded canvas so reopening preserves exact layout alignment. */
  sourceFrame?: Rect;
  warnings: Record<string, string>;
}
type Placed = { parts: PlacedLayer[]; warn?: string };
/** Layers already cut and placed, so reassembling after one layer changes does not redo the others. */
export type PlacedCache = Map<string, Placed>;

const EYE_SPLIT_BASE = ['eye_sclera', 'eye_iris', 'eye_lashes'];
/** local parts a drawn layer replaces */
const SUPERSEDES: Record<string, string[]> = {
  back_hair: ['back_hair', 'back_hair_low', 'twintail_l', 'twintail_r'],
  body: ['body'],
  face: ['face'],
  front_hair: ['front_hair'],
  mouth: ['mouth'],
  mouth_lip: ['mouth'],
};

interface PlaceContext {
  aiH: number;
  aiW: number;
  axisX: number;
  cache: PlacedCache;
  ctx: SplitCtx;
  faceRect: Rect;
  fgMask: SourceForegroundMask | null;
  getScaledSource: () => RawImage;
  k: number;
}

const toPlaced = (id: string, piece: { image: RawImage; x: number; y: number }): PlacedLayer => ({
  canvas: rawToCanvas(piece.image),
  h: piece.image.height,
  id,
  w: piece.image.width,
  x: piece.x,
  y: piece.y,
});

async function placeDrawnLayer(id: SplitLayerId, entry: DoneLayer, pctx: PlaceContext): Promise<Placed> {
  const { aiH, aiW, axisX, cache, ctx, faceRect, fgMask, getScaledSource, k } = pctx;
  const isFull = id in LAYERS || isCustomLayer(id);
  const cropGeom = isFull ? entry.geom : (entry.geom ?? ctx.crops.get(CLOSEUPS[id as CloseupId].crop)!.geom);
  const geomKey = cropGeom
    ? `:${Math.round(cropGeom.cx)},${Math.round(cropGeom.cy)},${Math.round(cropGeom.cw)},${Math.round(cropGeom.ch)}@${Math.round(cropGeom.ox)},${Math.round(cropGeom.oy)}/${cropGeom.canvasW}x${cropGeom.canvasH}`
    : '';
  const faceKey = id === 'front_hair' || id === 'back_hair' || id === 'headwear' ? `:f${Math.round(faceRect.x)},${Math.round(faceRect.y)},${Math.round(faceRect.w)},${Math.round(faceRect.h)}` : '';
  const key = `${id}:${fileKey(entry.file)}:${aiW}x${aiH}${geomKey}${faceKey}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const bmp = await createImageBitmap(entry.file);
  const parts: PlacedLayer[] = [];
  let warn: string | undefined;
  const refineCtx = { face: faceRect, foreground: fgMask, source: getScaledSource() };
  if (isFull) {
    const t = cropGeom ? placeCloseup(bmp, cropGeom, k) : placeFull(bmp, aiW, aiH);
    if (t) {
      const refined = refinePlacedLayer(id, canvasToRaw(t.canvas), t.x, t.y, refineCtx);
      if (refined) {
        const placed = toPlaced(id, refined);
        parts.push(placed);
        if (id === 'front_hair') {
          if (opaqueShare(refined.image.data, refined.image.width, refined.image.height, { h: faceRect.h, w: faceRect.w, x: faceRect.x - refined.x, y: faceRect.y - refined.y }) > FACE_COVER_LIMIT) warn = 'faceCovered';
        }
        if (
          !warn &&
          isLayerMisplaced(id, refined.image, refined.x, refined.y, getScaledSource(), {
            foreground: fgMask,
            ...(cropGeom ? { ignoreOutOfBounds: true } : {}),
          })
        ) {
          warn = 'misplaced';
        }
      }
    }
    if (parts.length === 0) {
      warn = 'empty';
    }
  } else {
    const spec: CloseupSpec = CLOSEUPS[id as CloseupId];
    // Strip accidental solid-white / fake PNG checkerboard backdrops on close-up overlays (keep `face` & `eye_sclera` untouched).
    const stripBackdrop = id !== 'face' && id !== 'eye_sclera';
    const stripEnclosedHoles = id === 'mouth_lip' || id === 'nose_shadow' || id === 'eye_lashes' || id === 'brow' || id === 'eyes_closed' || id === 'eyes_smile';
    const placed = placeCloseup(bmp, cropGeom!, k, stripBackdrop, stripEnclosedHoles);
    if (placed && spec.split) {
      const [left, right] = splitLeftRightCC(canvasToRaw(placed.canvas), placed.x, placed.y, axisX);
      const name = (side: 'l' | 'r') =>
        spec.split!.part === 'brow'
          ? `brow_${side}`
          : spec.split!.part === 'ear'
            ? `ear_${side}`
            : `eye_${side}_${spec.split!.role}`;
      if (left) {
        const r = refinePlacedLayer(name('l'), left.image, left.x, left.y, refineCtx);
        if (r) parts.push(toPlaced(name('l'), r));
      }
      if (right) {
        const r = refinePlacedLayer(name('r'), right.image, right.x, right.y, refineCtx);
        if (r) parts.push(toPlaced(name('r'), r));
      }
    } else if (placed) {
      const refined = refinePlacedLayer(id, canvasToRaw(placed.canvas), placed.x, placed.y, refineCtx);
      if (refined) parts.push(toPlaced(id, refined));
    }
  }
  bmp.close();
  const out = { parts, ...(warn ? { warn } : {}) };
  cache.set(key, out);
  return out;
}

/**
 * Builds the layer set from whatever has been drawn so far: drawn layers where there are some, the local split's pieces where there
 * are not yet. So the picture is always a complete (if rougher) model, and gets better as each layer arrives.
 */
export async function assembleSplit(
  ctx: SplitCtx,
  name: string,
  ids: SplitLayerId[],
  done: Map<SplitLayerId, DoneLayer>,
  cache: PlacedCache,
  subdivisions?: SplitSubdivisionOptions,
): Promise<Assembled> {
  const { local, raw } = ctx;
  // Use the largest completed unexpanded full-canvas layer (e.g. 2K body/hair) as the base model canvas so 1K small-accessory
  // layers or temporarily edge-expanded single layers rescale cleanly onto the base canvas without shifting untouched layers.
  let aiW = ctx.ref.width;
  let aiH = ctx.ref.height;
  const baseFullDoneIds = ids.filter((id) => (id in LAYERS || isCustomLayer(id)) && done.has(id) && !done.get(id)!.geom);
  if (baseFullDoneIds.length > 0) {
    let bestArea = -1;
    for (const id of baseFullDoneIds) {
      const dims = await fileDimensions(done.get(id)!.file);
      const area = dims.width * dims.height;
      if (area > bestArea) {
        bestArea = area;
        aiW = dims.width;
        aiH = dims.height;
      }
    }
  }
  const k = aiW / raw.width;
  const axisX = local.layout.axisX * k;
  const faceRect: Rect = { h: local.layout.face.h * k, w: local.layout.face.w * k, x: local.layout.face.x * k, y: local.layout.face.y * k };
  const fgMask: SourceForegroundMask | null = local.owner ? { data: local.owner, height: raw.height, width: raw.width } : null;
  let scaledSource: RawImage | null = null;
  const getScaledSource = (): RawImage => {
    if (scaledSource) return scaledSource;
    if (aiW === raw.width && aiH === raw.height) {
      scaledSource = raw;
      return raw;
    }
    const sc = document.createElement('canvas');
    sc.width = aiW;
    sc.height = aiH;
    const sg = sc.getContext('2d', { willReadFrequently: true })!;
    sg.imageSmoothingQuality = 'high';
    sg.drawImage(rawToCanvas(raw), 0, 0, aiW, aiH);
    scaledSource = canvasToRaw(sc);
    return scaledSource;
  };
  const pctx: PlaceContext = { aiH, aiW, axisX, cache, ctx, faceRect, fgMask, getScaledSource, k };
  const placeLayer = (id: SplitLayerId): Promise<Placed> => placeDrawnLayer(id, done.get(id)!, pctx);

  const has = (id: string) => done.has(id);
  const eyeSplitComplete = EYE_SPLIT_BASE.every(has);
  const parts: PlacedLayer[] = [];
  const warnings: Record<string, string> = {};
  for (const id of ids) {
    if (!done.has(id)) continue;
    // an eye drawn in pieces is only shown once its base pieces are all there, else it would sit half-drawn over the local eye
    if (/^eye_(sclera|iris|highlight|lashes)$/.test(id) && !eyeSplitComplete) continue;
    const placed = await placeLayer(id);
    parts.push(...placed.parts);
    if (placed.warn) warnings[id] = placed.warn;
  }

  const drawnIds = new Set(ids.filter((id) => has(id) && !(/^eye_(sclera|iris|highlight|lashes)$/.test(id) && !eyeSplitComplete)));
  const replaced = new Set<string>();
  for (const id of drawnIds) for (const r of SUPERSEDES[id] ?? []) replaced.add(r);
  if (drawnIds.has('eye_l')) replaced.add('eye_l');
  if (drawnIds.has('eye_r')) replaced.add('eye_r');
  if (eyeSplitComplete) { replaced.add('eye_l'); replaced.add('eye_r'); }
  for (const part of local.parts) {
    if (replaced.has(part.id)) continue;
    const w = Math.max(1, Math.round(part.image.width * k));
    const h = Math.max(1, Math.round(part.image.height * k));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    c.getContext('2d')!.drawImage(rawToCanvas(part.image), 0, 0, w, h);
    parts.push({
      canvas: c,
      h,
      id: part.id,
      local: true,
      meta: { depth: part.depth, group: part.group ?? 'body', head: part.head, name: part.name, nameZh: part.nameZh ?? part.name, pivot: part.pivot ? [part.pivot.x * k, part.pivot.y * k] : undefined, z: part.z },
      w,
      x: Math.round(part.x * k),
      y: Math.round(part.y * k),
    });
  }

  // Convert placed canvases to unified Part records once: no PNG is written and read back
  const localIds = new Set<string>();
  const presentIds = new Set(parts.map((p) => p.id));
  const defaultClippingOf = (id: string): string | undefined => {
    if (id === 'blush' && presentIds.has('face')) return 'face';
    const eyeMatch = /^eye_([lr])_(iris|highlight\w*)$/i.exec(id);
    if (eyeMatch) {
      const scleraId = `eye_${eyeMatch[1].toLowerCase()}_sclera`;
      if (presentIds.has(scleraId)) return scleraId;
    }
    return undefined;
  };
  let assembledParts: Part[] = parts.map((p) => {
    if (p.local) localIds.add(p.id);
    const m = p.meta ?? metaOf(p.id);
    const clippingId = m.clippingId ?? defaultClippingOf(p.id);
    const pivot = p.meta?.pivot ?? (p.id === 'arm_l' || p.id === 'arm_r' ? shoulder(p) : undefined);
    return {
      group: m.group,
      id: p.id,
      image: canvasToRaw(p.canvas),
      name: m.name,
      nameZh: m.nameZh,
      x: p.x,
      y: p.y,
      z: m.z,
      ...(m.depth !== undefined ? { depth: m.depth } : {}),
      ...(m.head !== undefined ? { head: m.head } : {}),
      ...(pivot ? { pivot: { x: pivot[0], y: pivot[1] } } : {}),
      ...(clippingId ? { clippingId } : {}),
      ...(m.blendMode && m.blendMode !== 'normal' ? { blendMode: m.blendMode } : {}),
    };
  });

  const scaledLayout = scaleLayout(local.layout, k);
  const plannedIds = new Set(ids);
  const residualIds = new Set<string>();
  const recoveredLayerIds = new Set<SplitLayerId>();
  const subdividedHairParts: string[] = [];
  const residualAccessoryParts: string[] = [];
  const proceduralParts: string[] = [];
  let commercial: CommercialStage2Stats | undefined;

  let qa: CompositeQAReport | undefined;
  let occlusionConflicts: OcclusionConflict[] | undefined;
  let cleanedFace: RawImage | undefined;

  if (drawnIds.size > 0) {
    const scaledSrc = getScaledSource();

    // 0. Align open-eye eyeballs with aligned lashes/iris, guarantee visible aligned irises, and drop opaque highlight blankets
    if (eyeSplitComplete) {
      assembledParts = alignEyeScleraToPeers(assembledParts, scaledSrc).parts;
      const irisCheck = ensureEyeIrisesInSclera(assembledParts, scaledSrc);
      assembledParts = irisCheck.parts;
      if (irisCheck.recoveredSides.length > 0 && !warnings.eye_iris) {
        warnings.eye_iris = 'misplaced';
      }
      assembledParts = sanitizeEyeHighlightsInSclera(assembledParts).parts;
    }

    // 1. Hair subdivision on tiers without dedicated AI side-hair / hair-tip layers (zero extra API calls)
    const allowHairSub = subdivisions ? subdivisions.fineHair : true;
    const splitSideHair = allowHairSub && drawnIds.has('front_hair') && !plannedIds.has('hair_side_l') && !plannedIds.has('hair_side_r');
    const splitBackTips = allowHairSub && drawnIds.has('back_hair') && !plannedIds.has('hair_tip_l') && !plannedIds.has('hair_tip_r');
    if (splitSideHair || splitBackTips) {
      const sub = subdivideHairLayers(assembledParts, scaledLayout, { splitBackTips, splitSideHair });
      assembledParts = sub.parts;
      subdividedHairParts.push(...sub.addedIds);
    }

    // 2. Residual accessory recovery once all planned full-canvas layers are drawn (recovers dropped bows/pins/props/headwear)
    const plannedFullIds = ids.filter((id) => id in LAYERS || isCustomLayer(id));
    const coreFullReady =
      drawnIds.has('body') &&
      drawnIds.has('front_hair') &&
      drawnIds.has('back_hair') &&
      plannedFullIds.every((id) => drawnIds.has(id));
    const coreHeadReady =
      drawnIds.has('body') &&
      drawnIds.has('front_hair') &&
      drawnIds.has('back_hair') &&
      (!plannedIds.has('hair_ornament') || drawnIds.has('hair_ornament'));
    const hasDedicatedBodyOrnaments =
      plannedIds.has('hair_ornament') && plannedIds.has('chest_bow');
    const headwearRendered = presentIds.has('headwear');
    const missingPlannedHeadwear = plannedIds.has('headwear') && !headwearRendered;
    if (
      (coreFullReady || (coreHeadReady && missingPlannedHeadwear)) &&
      (subdivisions ? subdivisions.residual : true)
    ) {
      // Ultra splits already draw dedicated headwear/hair_ornament/chest_bow/waist_ornament + detected accessories,
      // so skip noisy full-body residual carving on Ultra — EXCEPT when `headwear` produced no rendered pixels
      // (blank/failed/skipped), in which case run targeted crown-only recovery so a dropped hat/bonnet is restored losslessly.
      const hasDedicatedOrnaments = hasDedicatedBodyOrnaments && headwearRendered;
      if (!hasDedicatedOrnaments) {
        const extracted = extractResidualAccessories(scaledSrc, assembledParts, scaledLayout, {
          foreground: fgMask,
        });
        const crownOnly = hasDedicatedBodyOrnaments && !headwearRendered;
        const faceMidY = scaledLayout.face.y + scaledLayout.face.h * 0.45;
        const crownCutoffY = scaledLayout.face.y + scaledLayout.face.h * 0.25;
        let promotedHeadwear = false;
        for (const acc of extracted) {
          const isCrownCandidate =
            acc.head === true &&
            acc.y < crownCutoffY &&
            acc.y + acc.image.height * 0.5 < faceMidY;
          if (crownOnly && !isCrownCandidate) continue;
          let part = acc;
          if (missingPlannedHeadwear && !promotedHeadwear && isCrownCandidate) {
            promotedHeadwear = true;
            part = {
              ...acc,
              group: 'accessory',
              head: true,
              id: 'headwear',
              name: 'Headwear',
              nameZh: '头饰',
              z: Math.max(12, acc.z),
            };
            recoveredLayerIds.add('headwear');
          }
          residualIds.add(part.id);
          residualAccessoryParts.push(part.id);
          assembledParts.push(part);
        }
      }
    }

    // 3. Solve globally consistent occlusion DAG across all overlapping rest-pose layers
    const layerInputs = assembledParts.map((p) => ({
      id: p.id,
      image: p.image,
      restore: !localIds.has(p.id) && !residualIds.has(p.id),
      x: p.x,
      y: p.y,
      z: p.z,
      ...(p.clippingId ? { clippingId: p.clippingId } : {}),
      ...(p.blendMode && p.blendMode !== 'normal' ? { blendMode: p.blendMode } : {}),
    }));
    const dag = solveOcclusionDag(layerInputs, scaledSrc);
    if (dag.conflicts.length > 0) occlusionConflicts = dag.conflicts;
    for (let i = 0; i < assembledParts.length; i++) assembledParts[i] = { ...assembledParts[i], z: layerInputs[i].z };

    // 4. Restore crisp original source pixels for every visibly exposed pixel while tone-matching occluded/extended AI fill
    restoreVisibleSourcePixels(layerInputs, scaledSrc, { foreground: fgMask });

    // 4.25. Enforce anatomical neck order and recover missing/truncated neck skin from source once face & body are ready
    assembledParts = sanitizeNeckLayerOrder(assembledParts, scaledLayout).parts;
    if (drawnIds.has('face') && drawnIds.has('body')) {
      assembledParts = recoverMissingNeckFromSource(assembledParts, scaledLayout, scaledSrc, { foreground: fgMask }).parts;
    }

    // 4.5. Carve duplicate limbs left on body/skirt, extend legs/neck/arms/shoulders/hair roots & heal skirt hem creases so motion never opens cracks or double limbs
    assembledParts = carveDuplicateLimbsFromBody(assembledParts, scaledLayout).parts;
    assembledParts = extendLegUnderSkirt(assembledParts, scaledLayout).parts;
    assembledParts = healSkirtHemCreaseOnLegs(assembledParts).parts;
    assembledParts = separateBackSkirt(assembledParts, scaledLayout, { source: scaledSrc }).parts;
    assembledParts = extendNeckUnderFace(assembledParts, scaledLayout).parts;
    assembledParts = extendArmUnderBody(assembledParts, scaledLayout).parts;
    assembledParts = extendShoulderCapUnderTorso(assembledParts, scaledLayout, {
      foreground: fgMask,
      source: scaledSrc,
    }).parts;
    assembledParts = anchorArmShoulderPivots(assembledParts, scaledLayout).parts;
    assembledParts = extendHairRootsUnderParent(assembledParts, scaledLayout).parts;

    // 5. Clean any residual eyebrow, eye, or mouth ghosts on `face` after source restoration so skin stays clean under motion
    if (drawnIds.has('face')) {
      const facePart = assembledParts.find((p) => p.id === 'face' && !localIds.has(p.id));
      if (facePart) {
        const browMasks = assembledParts
          .filter((p) => !localIds.has(p.id) && /^brow(_[lr])?$/i.test(p.id))
          .map((p) => ({ image: p.image, x: p.x, y: p.y }));
        const cleanedBrow = browMasks.length > 0 && cleanFaceBrowResidue(facePart.image, facePart.x, facePart.y, browMasks);
        const featureBoxes = facialFeatureBoxesOf(assembledParts.filter((p) => !localIds.has(p.id)));
        const cleanedFeatures = featureBoxes.length > 0 && cleanFaceFeatureResidue(facePart.image, facePart.x, facePart.y, featureBoxes);
        if (cleanedBrow || cleanedFeatures) {
          cleanedFace = facePart.image;
        }
      }
    }

    // 6. Procedural commercial lighting & clipping layers (derived AFTER lossless restoration so highlights & shadows stay crisp)
    const hasBothEyeHighlights =
      assembledParts.some((p) => p.id === 'eye_l_highlight') &&
      assembledParts.some((p) => p.id === 'eye_r_highlight');
    const eyeHighlights = eyeSplitComplete && !hasBothEyeHighlights;
    const hairShadow = drawnIds.has('face') && drawnIds.has('front_hair');
    const chinShadow = drawnIds.has('face') && drawnIds.has('body');
    if (eyeHighlights || hairShadow || chinShadow) {
      const proc = deriveProceduralLayers(assembledParts, scaledLayout, scaledSrc, {
        chinShadow,
        eyeHighlights,
        hairShadow,
      });
      assembledParts = proc.parts;
      proceduralParts.push(...proc.addedIds);
    }

    // 7. Stage 2 commercial recursive subdivision (eyes, continuous mouth, articulated arms/legs, layered skirt, multi-strand hair; non-artwork FX off by default)
    const sub = subdivisions;
    const wantCommercialEyes = eyeSplitComplete && (sub ? sub.eyes : true);
    const wantCommercialMouth = (drawnIds.has('mouth') || drawnIds.has('mouth_lip')) && (sub ? sub.mouth : true);
    const wantArticulatedArms = (drawnIds.has('arm_l') || drawnIds.has('arm_r')) && (sub ? sub.arms : true);
    const wantArticulatedLegs = coreFullReady && (drawnIds.has('leg_l') || drawnIds.has('leg_r')) && (sub ? (sub.legs ?? true) : true);
    const wantLayeredSkirt = coreFullReady && drawnIds.has('skirt') && (sub ? (sub.skirt ?? true) : true);
    const wantFineHair = coreFullReady && (sub ? sub.fineHair : true);
    if (wantCommercialEyes || wantCommercialMouth || wantArticulatedArms || wantArticulatedLegs || wantLayeredSkirt || wantFineHair) {
      const stage2 = applyCommercialStage2(assembledParts, scaledLayout, scaledSrc, {
        arms: wantArticulatedArms ? {} : false,
        eyes: wantCommercialEyes ? {} : false,
        fineHair: wantFineHair ? {} : false,
        fx: false,
        legs: wantArticulatedLegs ? {} : false,
        mouth: wantCommercialMouth ? {} : false,
        skirt: wantLayeredSkirt ? {} : false,
      });
      assembledParts = stage2.parts;
      commercial = stage2.stats;
    }

    // 7.25. Ensure articulated forearms/hands that visibly occlude body/skirt in source sit above them,
    // and enforce final anatomical neck/rear-hair stacking after Stage 2 hair subdivision
    assembledParts = promoteOccludingArmSegments(assembledParts, scaledSrc).parts;
    assembledParts = sanitizeNeckLayerOrder(assembledParts, scaledLayout).parts;

    // 7.5. Harmonize closed/smile/starry eyes and open mouth rims against exact local face skin tone,
    // and repair any corrupted hollow/white-eyeball `eye_*_closed` layers
    assembledParts = sanitizeClosedEyeVariants(harmonizeFaceVariantsToFace(assembledParts).parts).parts;

    // 7.75. Closed-loop QA auto-heal pass (verifies edge purity, joint seam overlap & iris containment)
    assembledParts = autoHealProductionQA(assembledParts, scaledLayout, { height: aiH, width: aiW }, { maxPasses: 1, source: scaledSrc }).parts;

    // 8. Static composite Auto-QA against source illustration
    const qaInputs = assembledParts.map((p) => ({
      id: p.id,
      image: p.image,
      x: p.x,
      y: p.y,
      z: p.z,
      ...(p.clippingId ? { clippingId: p.clippingId } : {}),
      ...(p.blendMode && p.blendMode !== 'normal' ? { blendMode: p.blendMode } : {}),
    }));
    qa = evaluateCompositeQA(qaInputs, scaledSrc, { foreground: fgMask });
    for (const flaggedId of qa.flaggedLayers) {
      const sourceLayerId = /^brow_[lr]$/i.test(flaggedId)
        ? 'brow'
        : /^eye_[lr]_(\w+)$/i.test(flaggedId)
          ? `eye_${flaggedId.replace(/^eye_[lr]_/i, '')}`
          : flaggedId;
      if (drawnIds.has(sourceLayerId) && !warnings[sourceLayerId]) {
        warnings[sourceLayerId] = 'misplaced';
      }
    }
  }

  const fitted = expandCanvasToFitParts(assembledParts, scaledLayout, { height: aiH, width: aiW });
  const finalParts = fitted.parts;
  const finalLayout = fitted.layout;
  const finalCanvas = fitted.canvas;
  const sourceFrame: Rect | undefined = fitted.expanded
    ? { h: aiH, w: aiW, x: fitted.shiftX, y: fitted.shiftY }
    : undefined;

  const entries = finalParts.map((p) => ({ image: p.image, name: `${p.id}.png` }));
  const manifest: PartManifest = {
    canvas: finalCanvas,
    format: 'lobehub-live2d-studio/parts@1',
    name,
    // the positions found in the picture itself, scaled to this canvas: they do not depend on which layers happen to be drawn yet
    layout: finalLayout,
    parts: finalParts.map((p) => ({
      file: `${p.id}.png`,
      ...(p.group ? { group: p.group } : {}),
      id: p.id,
      name: p.name,
      ...(p.nameZh ? { nameZh: p.nameZh } : {}),
      x: p.x,
      y: p.y,
      z: p.z,
      ...(p.depth !== undefined ? { depth: p.depth } : {}),
      ...(p.head !== undefined ? { head: p.head } : {}),
      ...(p.pivot ? { pivot: [p.pivot.x, p.pivot.y] as [number, number] } : {}),
      ...(p.clippingId ? { clippingId: p.clippingId } : {}),
      ...(p.blendMode && p.blendMode !== 'normal' ? { blendMode: p.blendMode } : {}),
      ...(p.parentId ? { parentId: p.parentId } : {}),
    })),
  };
  const hasCommercial =
    !!commercial &&
    (commercial.eyeParts.length > 0 ||
      commercial.mouthParts.length > 0 ||
      commercial.armParts.length > 0 ||
      commercial.legParts.length > 0 ||
      commercial.skirtParts.length > 0 ||
      commercial.hairParts.length > 0 ||
      commercial.fxParts.length > 0);
  let recoveredLayers: Partial<Record<SplitLayerId, RawImage>> | undefined;
  if (recoveredLayerIds.size > 0) {
    const map: Partial<Record<SplitLayerId, RawImage>> = {};
    for (const lid of recoveredLayerIds) {
      const part = assembledParts.find((p) => p.id === lid);
      if (part) map[lid] = part.image;
    }
    if (Object.keys(map).length > 0) recoveredLayers = map;
  }
  const hasEnhancement = subdividedHairParts.length > 0 || residualAccessoryParts.length > 0 || proceduralParts.length > 0 || hasCommercial;
  return {
    ...(cleanedFace ? { cleanedFace } : {}),
    ...(hasEnhancement
      ? { enhancement: { ...(hasCommercial ? { commercial } : {}), proceduralParts, residualAccessoryParts, subdividedHairParts } }
      : {}),
    entries,
    manifest,
    ...(occlusionConflicts ? { occlusionConflicts } : {}),
    ...(qa ? { qa } : {}),
    ...(recoveredLayers ? { recoveredLayers } : {}),
    ...(sourceFrame ? { sourceFrame } : {}),
    warnings,
  };
}

/** A full-canvas layer the model returned, trimmed and rescaled onto the model canvas when its resolution differs (e.g. 1K ornaments on a 2K canvas). */
function placeFull(bmp: ImageBitmap, aiW: number, aiH: number): Omit<PlacedLayer, 'id'> | null {
  const trimmed = trimLayer(bmp);
  if (!trimmed) return null;
  if (bmp.width === aiW && bmp.height === aiH) return trimmed;
  const sx = aiW / bmp.width;
  const sy = aiH / bmp.height;
  const w = Math.max(1, Math.round(trimmed.w * sx));
  const h = Math.max(1, Math.round(trimmed.h * sy));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(trimmed.canvas, 0, 0, w, h);
  return { canvas: c, h, w, x: Math.round(trimmed.x * sx), y: Math.round(trimmed.y * sy) };
}

/** A close-up layer the model returned, cropped to what is drawn and scaled to where it belongs on the model canvas. */
function placeCloseup(
  bmp: ImageBitmap,
  geom: CloseupGeom,
  k: number,
  stripFlatBackdrop = false,
  stripEnclosedHoles = false,
): Omit<PlacedLayer, 'id'> | null {
  const trimmed = trimLayer(bmp, stripFlatBackdrop, stripEnclosedHoles);
  if (!trimmed) return null;
  const q = bmp.width / geom.canvasW;
  const box = closeupToModel(geom, k, { h: trimmed.h, w: trimmed.w, x: trimmed.x, y: trimmed.y }, q);
  const w = Math.max(1, Math.round(box.w));
  const h = Math.max(1, Math.round(box.h));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(trimmed.canvas, 0, 0, w, h);
  return { canvas: c, h, w, x: Math.round(box.x), y: Math.round(box.y) };
}

const canvasToRaw = (c: HTMLCanvasElement): RawImage => {
  const d = c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height);
  return { data: d.data, height: c.height, width: c.width };
};

interface PlacedLayer { canvas: HTMLCanvasElement; h: number; id: string; local?: boolean; meta?: Meta & { depth?: number; head?: boolean; pivot?: [number, number] }; w: number; x: number; y: number }

type Meta = { blendMode?: 'normal' | 'multiply' | 'add'; clippingId?: string; depth?: number; group: string; head?: boolean; name: string; nameZh: string; z: number };

/** z order, labels and group of each part, as the sample model declares them */
const BASE_META: Record<string, Meta> = {
  arm_l: { group: 'body', name: 'Left Arm', nameZh: '左臂', z: 4.5 },
  arm_r: { group: 'body', name: 'Right Arm', nameZh: '右臂', z: 4.5 },
  back_hair: { group: 'hair', name: 'Back Hair', nameZh: '后发', z: 1 },
  back_hair_low: { group: 'hair', head: true, name: 'Lower Back Hair', nameZh: '后发下摆', z: 1.05 },
  body: { group: 'body', name: 'Body & Legs', nameZh: '身体与双腿', z: 3 },
  collar: { group: 'body', name: 'Collar / Straps', nameZh: '衣领', z: 3.8 },
  ear_l: { group: 'head', head: true, name: 'Left Ear', nameZh: '左耳', z: 6.8 },
  ear_r: { group: 'head', head: true, name: 'Right Ear', nameZh: '右耳', z: 6.8 },
  eye_l: { group: 'face', name: 'Left Eye', nameZh: '左眼', z: 9 },
  eye_r: { group: 'face', name: 'Right Eye', nameZh: '右眼', z: 9 },
  blush: { group: 'face', name: 'Blush', nameZh: '腮红', z: 7.5 },
  brow_l: { group: 'face', name: 'Left Brow', nameZh: '左眉', z: 9.6 },
  brow_r: { group: 'face', name: 'Right Brow', nameZh: '右眉', z: 9.6 },
  mouth_cavity: { group: 'face', name: 'Mouth Cavity', nameZh: '口腔', z: 8.8 },
  mouth_lip: { group: 'face', name: 'Lips', nameZh: '嘴唇', z: 9.4 },
  mouth_pout: { group: 'face', name: 'Mouth Pout', nameZh: '嘴 嘟嘴', z: 10 },
  neck: { group: 'body', name: 'Neck', nameZh: '颈部', z: 2.95 },
  nose_shadow: { group: 'face', name: 'Nose Shadow', nameZh: '鼻影', z: 7.6 },
  face: { group: 'head', name: 'Face Base', nameZh: '脸底', z: 7 },
  front_hair: { group: 'hair', name: 'Front Hair', nameZh: '前发', z: 11 },
  front_hair_l: { group: 'hair', head: true, name: 'Left Bangs', nameZh: '左刘海', z: 11.02 },
  front_hair_r: { group: 'hair', head: true, name: 'Right Bangs', nameZh: '右刘海', z: 11.04 },
  hair_side_l: { group: 'hair', name: 'Left Side Hair', nameZh: '左侧发', z: 10.5 },
  hair_side_r: { group: 'hair', name: 'Right Side Hair', nameZh: '右侧发', z: 10.5 },
  hair_tip_l: { group: 'hair', name: 'Left Hair Tips', nameZh: '左发梢', z: 5 },
  hair_tip_r: { group: 'hair', name: 'Right Hair Tips', nameZh: '右发梢', z: 5 },
  jacket_torso: { group: 'body', name: 'Outer Jacket', nameZh: '外套', z: 3.6 },
  mouth: { group: 'face', name: 'Mouth', nameZh: '嘴', z: 9 },
  tail: { group: 'body', name: 'Tail', nameZh: '尾巴', z: 2.5 },
  skirt_back: { group: 'body', name: 'Back Skirt', nameZh: '后裙', z: 2.4 },
  skirt: { group: 'body', name: 'Skirt', nameZh: '裙子', z: 4 },
  leg_l: { group: 'body', name: 'Left Leg', nameZh: '左腿', z: 2.8 },
  leg_r: { group: 'body', name: 'Right Leg', nameZh: '右腿', z: 2.8 },
  headwear: { group: 'accessory', name: 'Headwear', nameZh: '头饰', z: 12 },
  hair_ornament: { group: 'accessory', name: 'Hair Ornaments', nameZh: '发饰挂件', z: 11.5 },
  chest_bow: { group: 'accessory', name: 'Neck Bow', nameZh: '胸前蝴蝶结', z: 5 },
  waist_ornament: { group: 'accessory', name: 'Waist Ornaments', nameZh: '腰间挂饰', z: 4.8 },
  ahoge: { group: 'hair', name: 'Ahoge', nameZh: '呆毛', z: 11.2 },
  cat_ear_l: { group: 'accessory', name: 'Left Ear', nameZh: '左耳', z: 6.5 },
  cat_ear_r: { group: 'accessory', name: 'Right Ear', nameZh: '右耳', z: 6.5 },
};
const ROLE_ZH: Record<string, string> = { closed: '闭眼', eyelid_crease: '双眼皮', highlight: '高光', iris: '虹膜', lashes: '睫毛', sclera: '眼白', smile: '笑眼', starry: '星星眼' };
const MOUTH_ZH: Record<string, string> = { mouth_a: '嘴 啊', mouth_i: '嘴 咿', mouth_o: '嘴 哦', mouth_open: '嘴 张开', mouth_pout: '嘴 嘟嘴', mouth_smile: '嘴 微笑' };

/** names of detected accessories, set by the session so the layers panel and the manifest show them */
const customNames = new Map<string, { name: string; nameZh: string }>();
export const setCustomNames = (parts: DetectedPart[]): void => { for (const p of parts) customNames.set(p.id, { name: p.name, nameZh: p.nameZh }); };

/** Looks at the picture once and lists the extra accessories it has (props, bags, capes, tails ...); never throws. */
export async function detectExtras(ctx: SplitCtx): Promise<DetectedPart[]> {
  try {
    const found = await detectParts(await referenceUrl(ctx, 'full'));
    setCustomNames(found);
    return found;
  } catch {
    return [];
  }
}

/**
 * Runs one unified pre-split artwork analysis (vision model when available, falling back to local
 * geometric layout + `detectParts` when offline/unconfigured). Never throws.
 */
export async function analyzeArtwork(ctx: SplitCtx): Promise<SplitArtworkAnalysis> {
  try {
    const url = await referenceUrl(ctx, 'full');
    const vision = await analyzeSplitParts(url);
    if (vision) {
      setCustomNames(vision.extras);
      const edgeCrop = mergeEdgeCropWithSuitability(ctx.edgeCrop, vision.suitability);
      return { ...vision, edgeCrop };
    }
    const extras = await detectParts(url).catch(() => [] as DetectedPart[]);
    setCustomNames(extras);
    const fb = fallbackSplitAnalysis(ctx.local.layout, ctx.raw.width, ctx.raw.height, extras);
    const edgeCrop = mergeEdgeCropWithSuitability(ctx.edgeCrop, fb.suitability);
    return { ...fb, edgeCrop };
  } catch {
    const fb = fallbackSplitAnalysis(ctx.local.layout, ctx.raw.width, ctx.raw.height, []);
    const edgeCrop = mergeEdgeCropWithSuitability(ctx.edgeCrop, fb.suitability);
    return { ...fb, edgeCrop };
  }
}

const metaOf = (id: string): Meta => {
  const known = BASE_META[id];
  if (known) return known;
  if (isCustomLayer(id)) {
    const n = customNames.get(id);
    const isRearBody =
      !id.includes('_head_') &&
      (isRearBodyGarmentLabel(id) || (n?.name ? isRearBodyGarmentLabel(n.name) : false) || (n?.nameZh ? isRearBodyGarmentLabel(n.nameZh) : false));
    return { group: 'accessory', name: n?.name ?? id, nameZh: n?.nameZh ?? n?.name ?? id, z: id.includes('_head_') ? 11.4 : isRearBody ? 2.3 : 5.1 };
  }
  const eye = /^eye_([lr])_(\w+)$/.exec(id);
  if (eye) {
    const role = eye[2];
    const spec = Object.values(CLOSEUPS).find((c) => (c as CloseupSpec).split?.role === role) as CloseupSpec | undefined;
    const side = eye[1] === 'l' ? '左' : '右';
    return { group: 'face', name: `${eye[1].toUpperCase()} eye ${role}`, nameZh: `${side}眼 ${ROLE_ZH[role] ?? role}`, z: spec?.split?.z ?? 10 };
  }
  return { group: 'face', name: id, nameZh: MOUTH_ZH[id] ?? id, z: 10 };
};

/** An arm swings about its shoulder: the top corner nearest the body. */
const shoulder = (p: PlacedLayer): [number, number] => {
  const inner = p.id === 'arm_l' ? p.x + p.w * 0.92 : p.x + p.w * 0.08;
  return [inner, p.y + p.h * 0.08];
};

/** Drops the model's faint stray pixels, then crops the layer to what is really drawn. Null when nothing is left. */
function trimLayer(bmp: ImageBitmap, stripFlatBackdrop = false, stripEnclosedHoles = false): Omit<PlacedLayer, 'id'> | null {
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(bmp, 0, 0);
  if (stripFlatBackdrop) {
    const img = g.getImageData(0, 0, c.width, c.height);
    if (stripOpaqueFlatBackdrop({ data: img.data, height: c.height, width: c.width }, 28, { stripEnclosedHoles })) {
      g.putImageData(img, 0, 0);
    }
  }
  return trimCanvas(c);
}

function trimCanvas(c: HTMLCanvasElement): Omit<PlacedLayer, 'id'> | null {
  const g = c.getContext('2d', { willReadFrequently: true })!;
  const img = g.getImageData(0, 0, c.width, c.height);
  // one 32-bit read per pixel; the alpha byte is the top one (little-endian RGBA)
  const px = new Uint32Array(img.data.buffer);
  const W = c.width;
  let x0 = W, y0 = c.height, x1 = -1, y1 = -1;
  for (let y = 0, i = 0; y < c.height; y++) {
    for (let x = 0; x < W; x++, i++) {
      if (px[i] >>> 24 < NOISE_ALPHA) { px[i] = 0; continue; }
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      y1 = y;
    }
  }
  if (x1 < 0) return null;
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  // only the drawn rectangle is copied across
  out.getContext('2d')!.putImageData(img, -x0, -y0, x0, y0, w, h);
  return { canvas: out, h, w, x: x0, y: y0 };
}

/** alpha below this is the model's faint noise, not drawing */
const NOISE_ALPHA = 24;

/** Returns true when a generated layer image contains no visible drawn pixels (all alpha below `NOISE_ALPHA`). */
export async function isBlankLayerFile(file: File): Promise<boolean> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return false;
  let bmp: ImageBitmap | null = null;
  try {
    bmp = await createImageBitmap(file);
    const c = document.createElement('canvas');
    c.width = bmp.width;
    c.height = bmp.height;
    const g = c.getContext('2d', { willReadFrequently: true });
    if (!g) return false;
    g.drawImage(bmp, 0, 0);
    const px = new Uint32Array(g.getImageData(0, 0, c.width, c.height).data.buffer);
    for (let i = 0; i < px.length; i++) {
      if (px[i] >>> 24 >= NOISE_ALPHA) return false;
    }
    return true;
  } catch {
    return false;
  } finally {
    bmp?.close();
  }
}
