import { readClips } from '../core/clip.ts';
import { applySkeleton, type Skeleton } from '../core/skeleton.ts';
import { splitWithImageModel } from '../core/aiSplit.ts';
import { buildRig } from '../core/rig.ts';
import { buildParts, detectLayout, extractForeground, PART_IDS } from '../core/segmentation.ts';
import type { Layout, Part, RawImage, Rig } from '../core/types.ts';
import { assembleLayered, buildPartsZip, layoutFromParts, makeManifest, type PartManifest, readZip, rigToJson } from '../core/zip.ts';
import { createImage } from '../core/image.ts';
import { blobToRaw, canvasToPngBytes, rawToCanvas, rawToPngBytes } from './imageio.ts';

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
  /** the bones of this look and how its parts follow them (applied to `rig`) */
  skeleton?: Skeleton;
}

export function makeModel(name: string, source: RawImage, parts: Part[], layout: Layout, owner: Uint8Array | null, mode: SplitMode, notes: string[] = []): Model {
  const canvas = { width: source.width, height: source.height };
  const rig = buildRig(parts, layout, canvas);
  const textures = new Map<string, HTMLCanvasElement>();
  for (const p of parts) textures.set(p.id, rawToCanvas(p.image));
  return { name, source, canvas, parts, layout, owner, rig, textures, mode, notes };
}

/** composite parts back into a flat image (used as the "source" of layered imports) */
function composite(parts: Part[], canvas: { width: number; height: number }): RawImage {
  const c = document.createElement('canvas');
  c.width = canvas.width;
  c.height = canvas.height;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  for (const p of [...parts].sort((a, b) => a.z - b.z)) ctx.drawImage(rawToCanvas(p.image), p.x, p.y);
  const d = ctx.getImageData(0, 0, c.width, c.height);
  return { width: c.width, height: c.height, data: d.data };
}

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
  return makeModel(m.name, m.source, plan.parts, plan.layout, plan.owner, plan.mode, plan.notes);
}

export async function importLayered(files: File[]): Promise<Model> {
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

/** Builds a model from layer pixels already in memory (for example straight from the Nano Banana 3 split). */
export function layeredModel(name: string, entries: { name: string; image: RawImage }[], manifest: PartManifest | null): Model {
  const res = assembleLayered(entries, manifest);
  const layout = res.layout ?? layoutFromParts(res.parts, res.canvas);
  const source = composite(res.parts, res.canvas);
  void PART_IDS;
  return makeModel(name, source, res.parts, layout, null, 'layered', res.warnings);
}

/** load a pre-layered model (parts PNGs + manifest.json) hosted at baseUrl */
export async function loadLayeredFromUrl(name: string, baseUrl: string): Promise<Model> {
  // `window.__loadTimes` records how long each stage took (milliseconds), for diagnosing a slow load
  const T0 = performance.now();
  const times: Record<string, number> = ((window as unknown as { __loadTimes?: Record<string, number> }).__loadTimes = {});
  const mark = (k: string) => (times[k] = Math.round(performance.now() - T0));
  const manifest = await (await fetch(`${baseUrl}manifest.json`)).json();
  // Fetch and decode every layer at the same time: one after another, each request waits for the previous one, so the page
  // pays the network round trip 33 times over (5+ seconds on a typical connection; the layers are only ~10 MB in total).
  const entries: { name: string; image: RawImage }[] = await Promise.all(
    (manifest.parts as { file: string }[]).map(async (m) => {
      const res = await fetch(`${baseUrl}${m.file}`);
      if (!res.ok) throw new Error(`fetch ${m.file}: ${res.status}`);
      return { name: m.file, image: await blobToRaw(await res.blob(), 4096) };
    }),
  );
  mark('fetch+decode');
  const res = assembleLayered(entries, manifest);
  const layout = res.layout ?? layoutFromParts(res.parts, res.canvas);
  mark('assemble');
  const src = composite(res.parts, res.canvas);
  mark('composite');
  const model = makeModel(name, src, res.parts, layout, null, 'layered', res.warnings);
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
    })),
  };
}

/** A small picture of the whole model, for its card in the list. */
export async function projectThumbnail(m: Model, maxSide = 320): Promise<Blob> {
  const src = rawToCanvas(m.source);
  const k = Math.min(1, maxSide / Math.max(src.width, src.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(src.width * k));
  c.height = Math.max(1, Math.round(src.height * k));
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, c.width, c.height);
  return new Promise((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error('thumbnail failed'))), 'image/png'));
}

/** a skeleton read back from a saved work (anything that does not fit is dropped); put on the model's rig */
export function withSkeleton(model: Model, raw: unknown): Model {
  const sk = raw as Partial<Skeleton> | null | undefined;
  if (!sk || !Array.isArray(sk.bones)) return model;
  const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
  const bones = sk.bones.filter((b) => b && typeof b.id === 'string' && typeof b.name === 'string' && num(b.x) && num(b.y) && num(b.angle) && num(b.length) && (b.parent === null || typeof b.parent === 'string'));
  if (!bones.length) return model;
  model.skeleton = { bones, skins: sk.skins && typeof sk.skins === 'object' ? sk.skins : {}, clips: readClips(sk.clips) };
  applySkeleton(model.rig, model.skeleton);
  return model;
}
