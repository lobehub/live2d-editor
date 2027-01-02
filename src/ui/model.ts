import { splitWithImageModel } from '../core/aiSplit.ts';
import { alignMouthVariantsToLips } from '../core/commercialSplit.ts';
import { assemblePsdLayers, buildPartsPsd, readPsd, type BuildPartsPsdOptions, type SeeThroughSidecar } from '../core/psd.ts';
import { buildRig } from '../core/rig.ts';
import { buildParts, detectLayout, extractForeground, PART_IDS } from '../core/segmentation.ts';
import { anchorArmShoulderPivots, carveDuplicateLimbsFromBody, cleanFaceFeatureResidue, extendArmUnderBody, extendHairRootsUnderParent, extendNeckUnderFace, extendShoulderCapUnderTorso, facialFeatureBoxesOf, harmonizeFaceVariantsToFace, healSkirtHemCreaseOnLegs, isDynamicVariantId, pruneBogusResidualLimbAccessories, restoreTuckedFrontHands, sanitizeClosedEyeVariants, sanitizeEyeHighlightsInSclera, sanitizeNeckLayerOrder, separateBackSkirt } from '../core/splitRefine.ts';
import type { Box, Layout, Part, RawImage, Rig } from '../core/types.ts';
import { assembleLayered, buildPartsZip, layoutFromParts, makeManifest, type PartManifest, readZip, rigToJson } from '../core/zip.ts';
import { createImage } from '../core/image.ts';
import { blobToRaw, canvasToPngBytes, decodedCanvasOf, rawToCanvas, rawToPngBytes } from './imageio.ts';

export type SplitMode = 'local' | 'layered' | 'ai';

export interface Model {
  name: string;
  source: RawImage;
  canvas: { width: number; height: number };
  parts: Part[];
  layout: Layout;
  owner: Uint8Array | null;
  rig: Rig;
  textures: Map<string, HTMLCanvasElement>;
  mode: SplitMode;
  notes: string[];
}

export function makeModel(
  name: string,
  source: RawImage | (() => RawImage),
  parts: Part[],
  layout: Layout,
  owner: Uint8Array | null,
  mode: SplitMode,
  notes: string[] = [],
  existingTextures?: Map<string, HTMLCanvasElement>,
  canvasSize?: { width: number; height: number },
): Model {
  const isLazy = typeof source === 'function';
  const canvas = canvasSize ?? (isLazy ? { width: 1, height: 1 } : { width: source.width, height: source.height });
  const rig = buildRig(parts, layout, canvas);
  const textures = new Map<string, HTMLCanvasElement>();
  for (const p of parts) textures.set(p.id, existingTextures?.get(p.id) ?? rawToCanvas(p.image));
  const model: Model = {
    name,
    source: isLazy ? (null as unknown as RawImage) : source,
    canvas,
    parts,
    layout,
    owner,
    rig,
    textures,
    mode,
    notes,
  };
  if (isLazy) {
    let cached: RawImage | null = null;
    Object.defineProperty(model, 'source', {
      configurable: true,
      enumerable: true,
      get() {
        return (cached ??= source());
      },
      set(v: RawImage) {
        cached = v;
      },
    });
  }
  return model;
}

/** Build part canvases once so both composite() and makeModel() share them without duplicating putImageData. */
function buildPartTextures(
  parts: Part[],
  existing?: Map<string, HTMLCanvasElement>,
  invalidatedIds?: ReadonlySet<string>,
  allowDecodedReuse = false,
): Map<string, HTMLCanvasElement> {
  const textures = new Map<string, HTMLCanvasElement>();
  for (const p of parts) {
    const canReuse = !invalidatedIds?.has(p.id);
    const tex =
      (canReuse ? existing?.get(p.id) : undefined) ??
      (allowDecodedReuse && canReuse ? decodedCanvasOf(p.image) : undefined) ??
      rawToCanvas(p.image);
    textures.set(p.id, tex);
  }
  return textures;
}

/** composite rest-pose parts back into a flat image (skipping hidden dynamic expression variants) */
export function compositeRestParts(parts: Part[], canvas: { width: number; height: number }, textures?: Map<string, HTMLCanvasElement>): RawImage {
  const c = document.createElement('canvas');
  c.width = canvas.width;
  c.height = canvas.height;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  const sorted = [...parts]
    .filter((p) => !isDynamicVariantId(p.id))
    .sort((a, b) => a.z - b.z);
  const byId = new Map(sorted.map((p) => [p.id, p]));
  const texOf = (p: Part) => textures?.get(p.id) ?? rawToCanvas(p.image);
  let clipTmp: HTMLCanvasElement | null = null;
  let clipCtx: CanvasRenderingContext2D | null = null;
  for (const p of sorted) {
    const op = p.blendMode === 'multiply' ? 'multiply' : p.blendMode === 'add' ? 'lighter' : 'source-over';
    const target = p.clippingId ? byId.get(p.clippingId) : undefined;
    if (target) {
      if (!clipTmp) {
        clipTmp = document.createElement('canvas');
        clipTmp.width = canvas.width;
        clipTmp.height = canvas.height;
        clipCtx = clipTmp.getContext('2d')!;
      } else {
        clipCtx!.globalCompositeOperation = 'source-over';
        clipCtx!.clearRect(0, 0, canvas.width, canvas.height);
      }
      clipCtx!.drawImage(texOf(p), p.x, p.y);
      clipCtx!.globalCompositeOperation = 'destination-in';
      clipCtx!.drawImage(texOf(target), target.x, target.y);
      ctx.globalCompositeOperation = op;
      ctx.drawImage(clipTmp, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
    } else {
      ctx.globalCompositeOperation = op;
      ctx.drawImage(texOf(p), p.x, p.y);
      ctx.globalCompositeOperation = 'source-over';
    }
  }
  const d = ctx.getImageData(0, 0, c.width, c.height);
  return { width: c.width, height: c.height, data: d.data };
}

const composite = compositeRestParts;

export function splitLocal(name: string, source: RawImage): Model {
  const fg = extractForeground(source);
  let count = 0;
  for (let i = 0; i < fg.length; i++) count += fg[i];
  if (count < source.width * source.height * 0.01) throw new Error('noForeground');
  const layout = detectLayout(source, fg);
  if (!layout) throw new Error('noForeground');
  const r = buildParts(source, layout);
  return makeModel(name, source, r.parts, r.layout, r.owner, 'local');
}

/**
 * What a model is made of after its face, eye or mouth boxes are moved. A layered model (the Nano Banana 3 split, an imported set of
 * layers) already has its own part pictures, so they are kept and only the rig is rebuilt around the new boxes. Re-splitting the
 * flattened picture instead would throw those layers away and fill every hidden area by smearing edge pixels: vertical streaks.
 */
export function relayoutPlan(m: Pick<Model, 'mode' | 'notes' | 'owner' | 'parts' | 'source'>, layout: Layout): { layout: Layout; mode: SplitMode; notes: string[]; owner: Uint8Array | null; parts: Part[] } {
  if (m.mode === 'layered') return { layout, mode: 'layered', notes: m.notes, owner: m.owner, parts: m.parts };
  const r = buildParts(m.source, layout);
  return { layout: r.layout, mode: m.mode === 'ai' ? 'local' : m.mode, notes: [], owner: r.owner, parts: r.parts };
}

export function rebuildFromLayout(m: Model, layout: Layout): Model {
  const plan = relayoutPlan(m, layout);
  return makeModel(m.name, m.source, plan.parts, plan.layout, plan.owner, plan.mode, plan.notes, m.mode === 'layered' ? m.textures : undefined);
}

export async function importLayered(files: File[]): Promise<Model> {
  const psdFile = files.find((f) => /\.psd$/i.test(f.name));
  if (psdFile) {
    let sidecar: SeeThroughSidecar | null = null;
    const jsonFile = files.find((f) => /\.json$/i.test(f.name));
    if (jsonFile) {
      try { sidecar = JSON.parse(await jsonFile.text()) as SeeThroughSidecar; } catch { sidecar = null; }
    }
    const doc = readPsd(new Uint8Array(await psdFile.arrayBuffer()));
    const res = assemblePsdLayers(doc, sidecar);
    const closedParts = sanitizeClosedEyeVariants(res.parts).parts;
    const neckParts = sanitizeNeckLayerOrder(closedParts, res.layout).parts;
    const skirtParts = separateBackSkirt(neckParts, res.layout, { source: res.referenceGuide ?? null }).parts;
    const cleanedParts = extendShoulderCapUnderTorso(skirtParts, res.layout, { source: res.referenceGuide ?? null }).parts;
    const textures = buildPartTextures(cleanedParts);
    const source =
      res.referenceGuide && res.referenceGuide.width === res.canvas.width && res.referenceGuide.height === res.canvas.height
        ? res.referenceGuide
        : composite(cleanedParts, res.canvas, textures);
    const name = psdFile.name.replace(/(?:\.cubism)?\.psd$/i, '') || 'psd';
    return makeModel(name, source, cleanedParts, res.layout, null, 'layered', res.warnings, textures);
  }
  const entries: { name: string; image: RawImage }[] = [];
  let manifest = null;
  for (const f of files) {
    if (/\.zip$/i.test(f.name)) {
      const z = readZip(new Uint8Array(await f.arrayBuffer()));
      manifest = z.manifest ?? manifest;
      for (const p of z.pngs) entries.push({ name: p.name, image: await blobToRaw(new Blob([p.bytes as BlobPart], { type: 'image/png' }), 4096) });
    } else if (/\.png$/i.test(f.name)) {
      entries.push({ name: f.name, image: await blobToRaw(f, 4096) });
    } else if (/manifest\.json$/i.test(f.name)) {
      manifest = JSON.parse(await f.text());
    }
  }
  return layeredModel(manifest?.name ?? files[0]?.name.replace(/\.[^.]+$/, '') ?? 'layered', entries, manifest);
}

export interface LayeredModelOptions {
  /**
   * Run post-split pixel refinement passes (limb carving, hair root healing, face cleanup).
   * Enabled by default for fresh splits and imports; pass `false` when reopening already-saved
   * project/draft parts so loading skips ~800ms of redundant pixel carving per look.
   */
  refine?: boolean;
  /** Optional pre-built canvases keyed by part id (reused from a hash-keyed decode cache). */
  textures?: Map<string, HTMLCanvasElement>;
}

/** Builds a model from layer pixels already in memory (for example straight from the Nano Banana 3 split). */
export function layeredModel(
  name: string,
  entries: { name: string; image: RawImage }[],
  manifest: PartManifest | null,
  opts?: LayeredModelOptions,
): Model {
  const res = assembleLayered(entries, manifest);
  let parts: Part[];
  let layout: Layout;
  let invalidatedIds: string[] = [];
  if (opts?.refine === false) {
    // Always run lightweight closed-eye, neck-order/seam, back-skirt & arm-chest seam guards so
    // already-saved rigs heal immediately upon reopening without re-splitting.
    const closedSan = sanitizeClosedEyeVariants(res.parts);
    layout = res.layout ?? layoutFromParts(closedSan.parts, res.canvas);
    const neckSan = sanitizeNeckLayerOrder(closedSan.parts, layout);
    const backSkirt = separateBackSkirt(neckSan.parts, layout);
    const shoulderCap = extendShoulderCapUnderTorso(backSkirt.parts, layout);
    parts = shoulderCap.parts;
    invalidatedIds = [
      ...closedSan.repairedIds,
      ...(neckSan.extended ? [neckSan.extendedId ?? 'neck'] : []),
      ...backSkirt.touchedIds,
      ...shoulderCap.extendedIds,
    ];
  } else {
    const prunedAcc = pruneBogusResidualLimbAccessories(res.parts).parts;
    const sanitized = sanitizeEyeHighlightsInSclera(prunedAcc).parts;
    layout = res.layout ?? layoutFromParts(sanitized, res.canvas);
    const mouthAligned = alignMouthVariantsToLips(sanitized, layout).parts;
    const limbsCarved = carveDuplicateLimbsFromBody(mouthAligned, layout).parts;
    const legsHealed = healSkirtHemCreaseOnLegs(limbsCarved).parts;
    const backSkirtFixed = separateBackSkirt(legsHealed, layout).parts;
    const neckOrdered = sanitizeNeckLayerOrder(backSkirtFixed, layout).parts;
    const neckHealed = extendNeckUnderFace(neckOrdered, layout).parts;
    const armHealed = extendArmUnderBody(neckHealed, layout).parts;
    const shoulderHealed = extendShoulderCapUnderTorso(armHealed, layout).parts;
    const pivotAnchored = anchorArmShoulderPivots(shoulderHealed, layout).parts;
    const handsRestored = restoreTuckedFrontHands(pivotAnchored).parts;
    const hairHealed = extendHairRootsUnderParent(handsRestored, layout).parts;
    const facePart = hairHealed.find((p) => p.id === 'face' || p.id === 'face_base');
    if (facePart) {
      const boxes = facialFeatureBoxesOf(hairHealed);
      if (boxes.length > 0) cleanFaceFeatureResidue(facePart.image, facePart.x, facePart.y, boxes);
    }
    const harmonized = harmonizeFaceVariantsToFace(hairHealed).parts;
    const closedSan = sanitizeClosedEyeVariants(harmonized);
    parts = closedSan.parts;
    invalidatedIds = closedSan.repairedIds;
  }
  const invalidatedSet = invalidatedIds.length > 0 ? new Set(invalidatedIds) : undefined;
  const reuseTextures = opts?.refine === false ? opts.textures : undefined;
  const textures = buildPartTextures(parts, reuseTextures, invalidatedSet, opts?.refine === false);
  const lazySource = () => composite(parts, res.canvas, textures);
  void PART_IDS;
  return makeModel(name, lazySource, parts, layout, null, 'layered', res.warnings, textures, res.canvas);
}

export interface LoadLayeredUrlOptions {
  /** Pre-fetched manifest.json object so callers do not fetch it twice. */
  manifest?: PartManifest | null;
  /** Called as each part image finishes fetching and decoding. */
  onProgress?: (done: number, total: number) => void;
}

/** load a pre-layered model (parts PNGs + manifest.json) hosted at baseUrl */
export async function loadLayeredFromUrl(name: string, baseUrl: string, opts?: LoadLayeredUrlOptions): Promise<Model> {
  // `window.__loadTimes` records how long each stage took (milliseconds), for diagnosing a slow load
  const T0 = performance.now();
  const times: Record<string, number> = ((window as unknown as { __loadTimes?: Record<string, number> }).__loadTimes = {});
  const mark = (k: string) => (times[k] = Math.round(performance.now() - T0));
  const manifest = opts?.manifest ?? (await (await fetch(`${baseUrl}manifest.json`)).json());
  const manifestParts = (manifest.parts as { file: string }[]) ?? [];
  const total = manifestParts.length;
  let done = 0;
  opts?.onProgress?.(0, total);
  // Fetch and decode every layer concurrently so the browser pipelines requests instead of waiting round-trip by round-trip.
  const entries: { name: string; image: RawImage }[] = await Promise.all(
    manifestParts.map(async (m) => {
      const res = await fetch(`${baseUrl}${m.file}`);
      if (!res.ok) throw new Error(`fetch ${m.file}: ${res.status}`);
      const image = await blobToRaw(await res.blob(), 4096);
      opts?.onProgress?.(++done, total);
      return { name: m.file, image };
    }),
  );
  mark('fetch+decode');
  const res = assembleLayered(entries, manifest);
  const layout = res.layout ?? layoutFromParts(res.parts, res.canvas);
  mark('assemble');
  const textures = buildPartTextures(res.parts, undefined, undefined, true);
  const lazySource = () => composite(res.parts, res.canvas, textures);
  mark('composite');
  const model = makeModel(name, lazySource, res.parts, layout, null, 'layered', res.warnings, textures, res.canvas);
  mark('makeModel');
  return model;
}

export async function splitAi(m: Model, apiKey: string | undefined, modelName: string): Promise<{ model: Model; notes: string[] }> {
  const res = await splitWithImageModel({
    apiKey,
    model: modelName,
    source: m.source,
    sourcePng: await rawToPngBytes(m.source),
    local: m.parts,
    decode: (bytes) => blobToRaw(new Blob([bytes as BlobPart], { type: 'image/png' }), 8192),
  });
  if (res.mode === 'local') return { model: m, notes: res.notes };
  return { model: makeModel(m.name, m.source, res.parts, m.layout, m.owner, 'ai', res.notes), notes: res.notes };
}

export function exportPartsPsd(m: Model, options?: BuildPartsPsdOptions): Uint8Array {
  return buildPartsPsd(m.parts, m.canvas, options);
}

export async function exportPartsZip(m: Model): Promise<Uint8Array> {
  const pngs: Record<string, Uint8Array> = {};
  for (const p of m.parts) pngs[p.id] = await canvasToPngBytes(m.textures.get(p.id)!);
  return buildPartsZip(pngs, makeManifest(m.parts, m.canvas, m.layout), m.rig);
}

export function exportRigJson(m: Model): string {
  return rigToJson(m.rig);
}

export { createImage };

/** Everything needed to rebuild a model from its part pictures: positions, order, pivots and names (unlike the export manifest). */
export function projectManifest(m: Model): PartManifest {
  return {
    canvas: m.canvas,
    format: 'lobehub-live2d-studio/parts@1',
    layout: m.layout,
    name: m.name,
    parts: m.parts.map((p) => ({
      file: `${p.id}.png`,
      id: p.id,
      x: p.x,
      y: p.y,
      z: p.z,
      ...(p.depth !== undefined ? { depth: p.depth } : {}),
      ...(p.head !== undefined ? { head: p.head } : {}),
      ...(p.pivot ? { pivot: [p.pivot.x, p.pivot.y] as [number, number] } : {}),
      ...(p.name ? { name: p.name } : {}),
      ...(p.nameZh ? { nameZh: p.nameZh } : {}),
      ...(p.group ? { group: p.group } : {}),
      ...(p.clippingId ? { clippingId: p.clippingId } : {}),
      ...(p.blendMode && p.blendMode !== 'normal' ? { blendMode: p.blendMode } : {}),
      ...(p.parentId ? { parentId: p.parentId } : {}),
    })),
  };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function drawDownsampled(src: HTMLCanvasElement, sx: number, sy: number, sw: number, sh: number, dstW: number, dstH: number): HTMLCanvasElement {
  const tw = Math.max(1, Math.round(dstW));
  const th = Math.max(1, Math.round(dstH));
  let cur = src;
  let cx = sx;
  let cy = sy;
  let cw = Math.max(1, sw);
  let ch = Math.max(1, sh);
  while (cw > tw * 2 || ch > th * 2) {
    const nw = cw > tw * 2 ? Math.max(tw, Math.round(cw / 2)) : tw;
    const nh = ch > th * 2 ? Math.max(th, Math.round(ch / 2)) : th;
    const next = document.createElement('canvas');
    next.width = nw;
    next.height = nh;
    const g = next.getContext('2d')!;
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(cur, cx, cy, cw, ch, 0, 0, nw, nh);
    cur = next;
    cx = 0;
    cy = 0;
    cw = nw;
    ch = nh;
  }
  const out = document.createElement('canvas');
  out.width = tw;
  out.height = th;
  const g = out.getContext('2d')!;
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(cur, cx, cy, cw, ch, 0, 0, tw, th);
  return out;
}

/**
 * Square portrait crop around the character's head/face in canvas pixels, used to render
 * crisp circular avatars directly from the full-resolution source without CSS upscaling.
 */
export function characterAvatarCrop(
  canvas: { width: number; height: number },
  layout?: Pick<Layout, 'bounds' | 'face'> | null,
): Box {
  const w = Math.max(1, canvas.width);
  const h = Math.max(1, canvas.height);
  const maxSide = Math.min(w, h);
  const clampSquare = (cx: number, cy: number, rawSide: number): Box => {
    const side = clamp(rawSide, 1, maxSide);
    return {
      h: side,
      w: side,
      x: clamp(cx - side / 2, 0, w - side),
      y: clamp(cy - side / 2, 0, h - side),
    };
  };

  const face = layout?.face;
  if (
    face &&
    Number.isFinite(face.x) &&
    Number.isFinite(face.y) &&
    Number.isFinite(face.w) &&
    Number.isFinite(face.h) &&
    face.w >= 4 &&
    face.h >= 4 &&
    Math.max(face.w, face.h) >= maxSide * 0.05
  ) {
    const cx = face.x + face.w / 2;
    const cy = face.y + face.h * 0.4;
    if (cx >= 0 && cx <= w && cy >= 0 && cy <= h) {
      return clampSquare(cx, cy, Math.max(face.w, face.h) * 2.2);
    }
  }

  const bounds = layout?.bounds;
  if (
    bounds &&
    Number.isFinite(bounds.x) &&
    Number.isFinite(bounds.y) &&
    Number.isFinite(bounds.w) &&
    Number.isFinite(bounds.h) &&
    bounds.w >= 4 &&
    bounds.h >= 4
  ) {
    const side = Math.min(bounds.w * 0.85, bounds.h * 0.55);
    return clampSquare(bounds.x + bounds.w / 2, bounds.y + side * 0.45, side);
  }

  return clampSquare(w / 2, h * 0.24, maxSide / 1.9);
}

/** A crisp square head/face portrait of the model, for small circular avatars. */
export async function projectAvatar(m: Model, size = 160): Promise<Blob> {
  const src = rawToCanvas(m.source);
  const crop = characterAvatarCrop({ width: src.width, height: src.height }, m.layout);
  const c = drawDownsampled(src, crop.x, crop.y, crop.w, crop.h, size, size);
  return new Promise((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error('avatar failed'))), 'image/png'));
}

/** A small picture of the whole model, for its card in the list. */
export async function projectThumbnail(m: Model, maxSide = 320): Promise<Blob> {
  const src = rawToCanvas(m.source);
  const k = Math.min(1, maxSide / Math.max(src.width, src.height));
  const c = drawDownsampled(src, 0, 0, src.width, src.height, src.width * k, src.height * k);
  return new Promise((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error('thumbnail failed'))), 'image/png'));
}

/** A small cover thumbnail built directly from the original artwork blob (used when a split enters the list at 0/N before AI layers arrive). */
export async function blobThumbnail(blob: Blob, maxSide = 320): Promise<Blob> {
  const raw = await blobToRaw(blob, 4096);
  const src = rawToCanvas(raw);
  const k = Math.min(1, maxSide / Math.max(src.width, src.height));
  const c = drawDownsampled(src, 0, 0, src.width, src.height, src.width * k, src.height * k);
  return new Promise((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error('thumbnail failed'))), 'image/png'));
}
