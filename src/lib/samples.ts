import { assetsBase, configuredSamplesUrl } from '../config.ts';
import type { Layout } from '../core/types.ts';
import type { CloseupGeom, Rect } from './splitPlan.ts';
/** One built-in character the studio can load. `base` is the folder holding its `manifest.json` and part PNGs. */
export interface SampleEntry {
  base: string;
  id: string;
  name: string;
  nameZh?: string;
  /** a small picture for the picker; resolved like `base` */
  thumb?: string;
}

const isString = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

/**
 * Reads a samples index (`{ "samples": [...] }`). Relative `base` / `thumb` paths are resolved against the index's own
 * address, so the same index works from the app's folder, from a CDN or from object storage. Entries without an id or a
 * base, or marked `"hidden": true`, are dropped, and duplicates keep the first.
 */
export function resolveSamples(json: unknown, indexUrl: string): SampleEntry[] {
  const list = (json as { samples?: unknown })?.samples;
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: SampleEntry[] = [];
  for (const raw of list as Record<string, unknown>[]) {
    if (!raw || !isString(raw.id) || !isString(raw.base) || seen.has(raw.id) || raw.hidden === true) continue;
    seen.add(raw.id);
    const abs = (p: string) => new URL(p.endsWith('/') || p.includes('.') ? p : `${p}/`, indexUrl).toString();
    out.push({
      base: new URL(raw.base.endsWith('/') ? raw.base : `${raw.base}/`, indexUrl).toString(),
      id: raw.id,
      name: isString(raw.name) ? raw.name : raw.id,
      ...(isString(raw.nameZh) ? { nameZh: raw.nameZh } : {}),
      ...(isString(raw.thumb) ? { thumb: abs(raw.thumb) } : {}),
    });
  }
  return out;
}

/** Where the index lives: `VITE_SAMPLES_URL` (a CDN or storage address) when set, else the app's own `sample/index.json`. */
export const samplesIndexUrl = (): string => {
  const custom = configuredSamplesUrl() ?? (import.meta.env.VITE_SAMPLES_URL as string | undefined);
  const raw = custom || `${assetsBase()}sample/index.json`;
  return new URL(raw, typeof location === 'undefined' ? 'http://localhost/' : location.href).toString();
};

let cached: Promise<SampleEntry[]> | null = null;
let cachedList: SampleEntry[] | null = null;

/** Synchronously returns the resolved samples list if `fetchSamples()` has already completed, else `null`. */
export const cachedSamples = (): SampleEntry[] | null => cachedList;

/** The available samples. A failed or empty index falls back to the one bundled character so the studio always has a model. */
export function fetchSamples(): Promise<SampleEntry[]> {
  cached ??= (async () => {
    const url = samplesIndexUrl();
    try {
      const res = await fetch(url);
      if (res.ok) {
        const list = resolveSamples(await res.json(), url);
        if (list.length) {
          cachedList = list;
          return list;
        }
      }
    } catch {
      // fall through to the bundled sample
    }
    const base = new URL(`${assetsBase()}sample/claude/`, typeof location === 'undefined' ? 'http://localhost/' : location.href).toString();
    const fallback: SampleEntry[] = [{ base, id: 'claude', name: 'Claude', nameZh: 'Claude' }];
    cachedList = fallback;
    return fallback;
  })();
  return cached;
}

/** the raw split a sample pack keeps (`split` in its manifest.json): the picture it came from and each layer as drawn */
export interface SampleSplit { geoms?: Record<string, CloseupGeom>; layers: Map<string, File>; layout?: SplitLayoutHint; source: Blob; sourceFrame?: Rect; tierId: string }

/** The face, eyes and mouth a work was fine-tuned to (`layout` in its manifest.json), in pixels of its model canvas that is `canvasWidth` wide. */
export interface SplitLayoutHint { canvasWidth: number; layout: Partial<Layout> }

const isBox = (b: unknown): boolean => !!b && ['h', 'w', 'x', 'y'].every((k) => Number.isFinite((b as Record<string, unknown>)[k]));

const GEOM_NUM_KEYS = ['canvasH', 'canvasW', 'ch', 'cw', 'cx', 'cy', 'ox', 'oy', 'u'] as const;
const VALID_RATIOS = new Set(['1:1', '16:9', '2:3', '3:4']);

const isCloseupGeom = (v: unknown): v is CloseupGeom => {
  if (!v || typeof v !== 'object') return false;
  const r = v as Record<string, unknown>;
  if (typeof r.ratio !== 'string' || !VALID_RATIOS.has(r.ratio)) return false;
  return GEOM_NUM_KEYS.every((k) => typeof r[k] === 'number' && Number.isFinite(r[k])) && (r.u as number) > 0 && (r.canvasW as number) > 0 && (r.canvasH as number) > 0;
};

/** Per-layer close-up crop geometries saved alongside a split (`splitCrops` in manifest.json), so reassembly never shifts existing close-ups if layout changes later. */
export function splitCropsOf(manifest: unknown): Record<string, CloseupGeom> | undefined {
  const raw = (manifest as { splitCrops?: unknown } | null)?.splitCrops;
  if (!raw || typeof raw !== 'object') return undefined;
  const out: Record<string, CloseupGeom> = {};
  let count = 0;
  for (const [id, geom] of Object.entries(raw as Record<string, unknown>)) {
    if (isCloseupGeom(geom)) {
      out[id] = geom;
      count++;
    }
  }
  return count > 0 ? out : undefined;
}

/** Reads the base source-frame rectangle stored when single-layer outpainting expanded `manifest.canvas`. */
export function splitSourceFrameOf(manifest: unknown): Rect | undefined {
  const sf = (manifest as { splitSourceFrame?: unknown } | null)?.splitSourceFrame;
  if (!isBox(sf)) return undefined;
  const r = sf as Rect;
  if (r.w <= 0 || r.h <= 0) return undefined;
  return { h: r.h, w: r.w, x: r.x, y: r.y };
}

/**
 * The layout kept in a manifest, when it is whole. Detection in the picture is unreliable (pale hair), so opening a split again
 * must cut its close-ups where the work was tuned, not where a fresh detection lands: else every redraw places the face elsewhere.
 */
export function layoutHintOf(manifest: unknown): SplitLayoutHint | undefined {
  const m = manifest as { canvas?: { width?: number }; layout?: Record<string, unknown> } | null;
  const l = m?.layout;
  const width = m?.canvas?.width;
  if (!l || !Number.isFinite(width) || !width || !isBox(l.face) || !isBox(l.eyeL) || !isBox(l.eyeR) || !isBox(l.mouth)) return undefined;
  const sf = splitSourceFrameOf(manifest);
  if (!sf) return { canvasWidth: width, layout: l as Partial<Layout> };
  const unshiftBox = (b: Rect): Rect => ({ h: b.h, w: b.w, x: b.x - sf.x, y: b.y - sf.y });
  const rawLayout = l as Partial<Layout>;
  const out: Partial<Layout> = {};
  if (rawLayout.face) out.face = unshiftBox(rawLayout.face);
  if (rawLayout.eyeL) out.eyeL = unshiftBox(rawLayout.eyeL);
  if (rawLayout.eyeR) out.eyeR = unshiftBox(rawLayout.eyeR);
  if (rawLayout.mouth) out.mouth = unshiftBox(rawLayout.mouth);
  if (rawLayout.bounds) out.bounds = unshiftBox(rawLayout.bounds);
  if (typeof rawLayout.axisX === 'number' && Number.isFinite(rawLayout.axisX)) out.axisX = rawLayout.axisX - sf.x;
  if (typeof rawLayout.neckY === 'number' && Number.isFinite(rawLayout.neckY)) out.neckY = rawLayout.neckY - sf.y;
  return { canvasWidth: sf.w, layout: out };
}

/** Reads the split kept with a sample pack, or null when the pack has none (or it cannot be read: the sample still opens). */
export async function readSampleSplit(
  base: string,
  manifest: unknown,
  onProgress?: (done: number, total: number) => void,
): Promise<SampleSplit | null> {
  const split = (manifest as { split?: { layers?: { file: string; id: string }[]; source?: { file: string }; tier?: string } })?.split;
  if (!split?.source?.file || !Array.isArray(split.layers) || !split.layers.length) return null;
  const total = 1 + split.layers.length;
  let done = 0;
  const get = async (file: string): Promise<Blob> => {
    const res = await fetch(new URL(file, base).toString());
    if (!res.ok) throw new Error(`fetch ${file}: ${res.status}`);
    const blob = await res.blob();
    onProgress?.(++done, total);
    return blob;
  };
  try {
    const [source, files] = await Promise.all([get(split.source.file), Promise.all(split.layers.map(async (l) => [l.id, new File([await get(l.file)], `${l.id}.png`, { type: 'image/png' })] as const))]);
    const geoms = splitCropsOf(manifest);
    const sourceFrame = splitSourceFrameOf(manifest);
    return { ...(geoms ? { geoms } : {}), layers: new Map(files), layout: layoutHintOf(manifest), source, ...(sourceFrame ? { sourceFrame } : {}), tierId: split.tier ?? 'standard' };
  } catch (e) {
    console.warn('[live2d-studio] the sample split could not be read', e);
    return null;
  }
}

const BOX_KEYS = ['eyeL', 'eyeR', 'face', 'mouth'] as const;

/** The layout in pixels of a picture `width` wide (it was kept in pixels of the model canvas). */
export function scaleLayoutHint(hint: SplitLayoutHint, width: number): Partial<Layout> {
  const f = width / hint.canvasWidth;
  const out: Partial<Layout> = {};
  for (const key of BOX_KEYS) {
    const b = hint.layout[key];
    if (b) out[key] = { h: b.h * f, w: b.w * f, x: b.x * f, y: b.y * f };
  }
  if (hint.layout.axisX !== undefined) out.axisX = hint.layout.axisX * f;
  if (hint.layout.neckY !== undefined) out.neckY = hint.layout.neckY * f;
  return out;
}
