import { createImageTopic, fetchGeneratedBlob, generateImage, uploadReference } from '../lib/lobehub.ts';
import type { PartManifest } from '../core/zip.ts';
import {
  CLOSEUPS,
  type CloseupGeom,
  type CloseupId,
  type CloseupSpec,
  closeupGeom,
  closeupToModel,
  type CropId,
  expandRect,
  FACE_COVER_LIMIT,
  LAYER_PREFIX,
  LAYERS,
  nearestRatio,
  opaqueShare,
  layerResolution,
  paddedSize,
  scaleLayout,
  type Ratio,
  type Rect,
  unionRect,
} from '../lib/splitPlan.ts';
import { blobToRaw, rawToCanvas } from './imageio.ts';
import { type Model, splitLocal } from './model.ts';
import type { RawImage } from '../core/types.ts';

const MAX_REFERENCE_BYTES = 3.8 * 1024 * 1024;

const toBlob = (c: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> =>
  new Promise((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error('encode failed'))), type, quality));

/** The picture on a white canvas of exactly a ratio the model takes, small enough to upload. */
export async function prepareReference(source: Blob): Promise<{ blob: Blob; height: number; ratio: ReturnType<typeof nearestRatio>; width: number }> {
  const bmp = await createImageBitmap(source);
  const ratio = nearestRatio(bmp.width, bmp.height);
  const { canvasH, canvasW, scale } = paddedSize(bmp.width, bmp.height, ratio);
  const c = document.createElement('canvas');
  c.width = canvasW;
  c.height = canvasH;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, canvasW, canvasH);
  const w = bmp.width * scale;
  const h = bmp.height * scale;
  g.drawImage(bmp, (canvasW - w) / 2, (canvasH - h) / 2, w, h);
  bmp.close();
  let blob = await toBlob(c, 'image/png');
  if (blob.size > MAX_REFERENCE_BYTES) blob = await toBlob(c, 'image/jpeg', 0.92);
  return { blob, height: canvasH, ratio, width: canvasW };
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
  local: Model;
  raw: RawImage;
  ref: { blob: Blob; height: number; ratio: Ratio; width: number };
  /** reference pictures already uploaded (one upload each, shared by every layer that needs it) */
  uploads: Map<string, Promise<string>>;
  topic?: Promise<string>;
}

const CROP_RATIO: Record<CropId, Ratio> = { eyes: '16:9', face: '3:4' };

/** Everything that can fail without costing anything: decode the picture, find the face, cut the close-ups. */
export async function prepareSplit(source: Blob): Promise<SplitCtx> {
  const ref = await prepareReference(source);
  const raw = await blobToRaw(ref.blob, 2048);
  const local = splitLocal('source', raw);
  const lay = local.layout;
  const rects = {
    eyes: expandRect(unionRect(lay.eyeL, lay.eyeR), 0.25, 1.2, raw.width, raw.height),
    face: expandRect(lay.face, 0.3, 0.3, raw.width, raw.height),
  };
  const crops = new Map<CropId, { blob: Blob; geom: CloseupGeom }>();
  for (const id of ['face', 'eyes'] as CropId[]) crops.set(id, await cropCloseup(raw, rects[id], CROP_RATIO[id]));
  return { crops, local, raw, ref, uploads: new Map() };
}

/** What a layer is, in words: the part of its prompt a person can edit. */
export const layerDefaultPrompt = (id: SplitLayerId): string => (id in LAYERS ? LAYERS[id as keyof typeof LAYERS] : CLOSEUPS[id as CloseupId].prompt);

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

/** Draws one layer with Nano Banana 3 (one billed generation) and returns it as a PNG file. */
export async function drawLayer(ctx: SplitCtx, id: SplitLayerId, prompt: string, signal: AbortSignal, onStatus?: (s: string) => void): Promise<File> {
  const full = id in LAYERS;
  const crop = full ? null : CLOSEUPS[id as CloseupId].crop;
  const reference = await referenceUrl(ctx, crop ?? 'full');
  ctx.topic ??= createImageTopic();
  const topicId = await ctx.topic;
  const img = await generateImage({ aspectRatio: crop ? CROP_RATIO[crop] : ctx.ref.ratio, imageUrls: [reference], prompt: LAYER_PREFIX + prompt, resolution: layerResolution(id), topicId }, { onStatus, signal });
  return new File([await fetchGeneratedBlob(img.url)], `${id}.png`, { type: 'image/png' });
}

export interface DoneLayer { file: File; version: number }
export interface Assembled { entries: { image: RawImage; name: string }[]; manifest: PartManifest; warnings: Record<string, string> }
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
};

/**
 * Builds the layer set from whatever has been drawn so far: drawn layers where there are some, the local split's pieces where there
 * are not yet. So the picture is always a complete (if rougher) model, and gets better as each layer arrives.
 */
export async function assembleSplit(ctx: SplitCtx, name: string, ids: SplitLayerId[], done: Map<SplitLayerId, DoneLayer>, cache: PlacedCache): Promise<Assembled> {
  const { local, raw } = ctx;
  // the model canvas is the size the model returned for a full-picture layer (the reference canvas until there is one)
  let aiW = ctx.ref.width;
  let aiH = ctx.ref.height;
  const firstFull = ids.find((id) => id in LAYERS && done.has(id));
  if (firstFull) {
    const bmp = await createImageBitmap(done.get(firstFull)!.file);
    aiW = bmp.width;
    aiH = bmp.height;
    bmp.close();
  }
  const k = aiW / raw.width;
  const axisX = local.layout.axisX * k;
  const faceRect: Rect = { h: local.layout.face.h * k, w: local.layout.face.w * k, x: local.layout.face.x * k, y: local.layout.face.y * k };

  const placeLayer = async (id: SplitLayerId): Promise<Placed> => {
    const entry = done.get(id)!;
    const key = `${id}:${entry.version}:${aiW}`;
    const hit = cache.get(key);
    if (hit) return hit;
    const bmp = await createImageBitmap(entry.file);
    const parts: PlacedLayer[] = [];
    let warn: string | undefined;
    if (id in LAYERS) {
      const t = trimLayer(bmp);
      if (t) {
        parts.push({ ...t, id });
        if (id === 'front_hair') {
          const g = t.canvas.getContext('2d', { willReadFrequently: true })!;
          const data = g.getImageData(0, 0, t.w, t.h).data;
          if (opaqueShare(data, t.w, t.h, { h: faceRect.h, w: faceRect.w, x: faceRect.x - t.x, y: faceRect.y - t.y }) > FACE_COVER_LIMIT) warn = 'faceCovered';
        }
      }
    } else {
      const spec: CloseupSpec = CLOSEUPS[id as CloseupId];
      const placed = placeCloseup(bmp, ctx.crops.get(spec.crop)!.geom, k);
      if (placed && spec.split) {
        const [left, right] = cutAt(placed, axisX);
        if (left) parts.push({ ...left, id: `eye_l_${spec.split.role}` });
        if (right) parts.push({ ...right, id: `eye_r_${spec.split.role}` });
      } else if (placed) {
        parts.push({ ...placed, id });
      }
    }
    bmp.close();
    const out = { parts, ...(warn ? { warn } : {}) };
    cache.set(key, out);
    return out;
  };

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
      meta: { depth: part.depth, group: part.group ?? 'body', head: part.head, name: part.name, nameZh: part.nameZh ?? part.name, pivot: part.pivot ? [part.pivot.x * k, part.pivot.y * k] : undefined, z: part.z },
      w,
      x: Math.round(part.x * k),
      y: Math.round(part.y * k),
    });
  }

  const manifest: PartManifest = {
    canvas: { height: aiH, width: aiW },
    format: 'lobehub-live2d-studio/parts@1',
    name,
    // the positions found in the picture itself, scaled to this canvas: they do not depend on which layers happen to be drawn yet
    layout: scaleLayout(local.layout, k),
    parts: parts.map((p) => {
      const m = p.meta ?? metaOf(p.id);
      const pivot = p.meta?.pivot ?? (p.id === 'arm_l' || p.id === 'arm_r' ? shoulder(p) : undefined);
      return { file: `${p.id}.png`, group: m.group, id: p.id, name: m.name, nameZh: m.nameZh, x: p.x, y: p.y, z: m.z, ...(m.depth !== undefined ? { depth: m.depth } : {}), ...(m.head !== undefined ? { head: m.head } : {}), ...(pivot ? { pivot } : {}) };
    }),
  };
  // pixels go straight to the assembler: no PNG is written and read back
  const entries = parts.map((p) => ({ image: canvasToRaw(p.canvas), name: `${p.id}.png` }));
  return { entries, manifest, warnings };
}

/** A close-up layer the model returned, cropped to what is drawn and scaled to where it belongs on the model canvas. */
function placeCloseup(bmp: ImageBitmap, geom: CloseupGeom, k: number): Omit<PlacedLayer, 'id'> | null {
  const trimmed = trimLayer(bmp);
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

/** Cuts a placed layer at a model-canvas column into the pieces on each side, each cropped to what it draws. */
function cutAt(p: Omit<PlacedLayer, 'id'>, column: number): [Omit<PlacedLayer, 'id'> | null, Omit<PlacedLayer, 'id'> | null] {
  const at = Math.min(p.w, Math.max(0, Math.round(column - p.x)));
  const piece = (sx: number, sw: number): Omit<PlacedLayer, 'id'> | null => {
    if (sw < 1) return null;
    const c = document.createElement('canvas');
    c.width = sw;
    c.height = p.h;
    c.getContext('2d', { willReadFrequently: true })!.drawImage(p.canvas, sx, 0, sw, p.h, 0, 0, sw, p.h);
    const bmp = c;
    const t = trimCanvas(bmp);
    return t ? { canvas: t.canvas, h: t.h, w: t.w, x: p.x + sx + t.x, y: p.y + t.y } : null;
  };
  return [piece(0, at), piece(at, p.w - at)];
}

const canvasToRaw = (c: HTMLCanvasElement): RawImage => {
  const d = c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height);
  return { data: d.data, height: c.height, width: c.width };
};

interface PlacedLayer { canvas: HTMLCanvasElement; h: number; id: string; meta?: Meta & { depth?: number; head?: boolean; pivot?: [number, number] }; w: number; x: number; y: number }

type Meta = { depth?: number; group: string; head?: boolean; name: string; nameZh: string; z: number };

/** z order, labels and group of each part, as the sample model declares them */
const BASE_META: Record<string, Meta> = {
  arm_l: { group: 'body', name: 'Left Arm', nameZh: '左臂', z: 4.5 },
  arm_r: { group: 'body', name: 'Right Arm', nameZh: '右臂', z: 4.5 },
  back_hair: { group: 'hair', name: 'Back Hair', nameZh: '后发', z: 1 },
  body: { group: 'body', name: 'Body & Legs', nameZh: '身体与双腿', z: 3 },
  eye_l: { group: 'face', name: 'Left Eye', nameZh: '左眼', z: 9 },
  eye_r: { group: 'face', name: 'Right Eye', nameZh: '右眼', z: 9 },
  face: { group: 'head', name: 'Face Base', nameZh: '脸底', z: 7 },
  front_hair: { group: 'hair', name: 'Front Hair', nameZh: '前发', z: 11 },
  hair_side_l: { group: 'hair', name: 'Left Side Hair', nameZh: '左侧发', z: 10.5 },
  hair_side_r: { group: 'hair', name: 'Right Side Hair', nameZh: '右侧发', z: 10.5 },
  hair_tip_l: { group: 'hair', name: 'Left Hair Tips', nameZh: '左发梢', z: 10.4 },
  hair_tip_r: { group: 'hair', name: 'Right Hair Tips', nameZh: '右发梢', z: 10.4 },
  mouth: { group: 'face', name: 'Mouth', nameZh: '嘴', z: 9 },
  // the body blocks of the full tier (BODY_BLOCKS in lib/splitPlan.ts)
  top: { group: 'body', name: 'Top / Torso', nameZh: '上衣', z: 3 },
  outer: { group: 'body', name: 'Outer Garment', nameZh: '外套', z: 4.2 },
  skirt: { group: 'body', name: 'Skirt', nameZh: '裙子', z: 4 },
  ribbon_bow: { group: 'body', name: 'Bow / Tie', nameZh: '蝴蝶结', z: 5 },
  arm_upper_l: { group: 'body', name: 'Left Upper Arm', nameZh: '左上臂', z: 4.5 },
  arm_upper_r: { group: 'body', name: 'Right Upper Arm', nameZh: '右上臂', z: 4.5 },
  arm_lower_l: { group: 'body', name: 'Left Forearm & Hand', nameZh: '左前臂与手', z: 4.6 },
  arm_lower_r: { group: 'body', name: 'Right Forearm & Hand', nameZh: '右前臂与手', z: 4.6 },
  leg_l: { group: 'body', name: 'Left Leg', nameZh: '左腿', z: 2.9 },
  leg_r: { group: 'body', name: 'Right Leg', nameZh: '右腿', z: 2.9 },
  acc_head: { group: 'accessory', name: 'Head Accessories', nameZh: '头饰', z: 11.5 },
  acc_ear_l: { group: 'accessory', name: 'Left Earring', nameZh: '左耳饰', z: 10.6 },
  acc_ear_r: { group: 'accessory', name: 'Right Earring', nameZh: '右耳饰', z: 10.6 },
  acc_back: { group: 'accessory', name: 'Back Accessory', nameZh: '背部配饰', z: 2 },
  acc_hang: { group: 'accessory', name: 'Hanging Charms', nameZh: '垂坠挂饰', z: 5.5 },
};
const ROLE_ZH: Record<string, string> = { closed: '闭眼', highlight: '高光', iris: '虹膜', lashes: '睫毛', sclera: '眼白', smile: '笑眼', starry: '星星眼' };
const MOUTH_ZH: Record<string, string> = { mouth_a: '嘴 啊', mouth_i: '嘴 咿', mouth_o: '嘴 哦', mouth_open: '嘴 张开', mouth_smile: '嘴 微笑' };

const metaOf = (id: string): Meta => {
  const known = BASE_META[id];
  if (known) return known;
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
function trimLayer(bmp: ImageBitmap): Omit<PlacedLayer, 'id'> | null {
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  c.getContext('2d', { willReadFrequently: true })!.drawImage(bmp, 0, 0);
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
