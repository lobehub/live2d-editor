import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { PART_IDS, PART_NAMES, PART_Z } from './segmentation.ts';
import type { AnyPartId, BlendMode, Layout, Part, PartId, RawImage, Rig } from './types.ts';
import { createImage } from './image.ts';

export interface PartManifest {
  format: 'lobehub-live2d-studio/parts@1';
  /** shown as the model's name when given */
  name?: string;
  canvas: { width: number; height: number };
  layout?: Layout;
  parts: {
    id: AnyPartId;
    file: string;
    x: number;
    y: number;
    z: number;
    depth?: number;
    head?: boolean;
    pivot?: [number, number];
    name?: string;
    nameZh?: string;
    group?: string;
    clippingId?: AnyPartId;
    blendMode?: BlendMode;
    parentId?: AnyPartId;
  }[];
}

export const PART_ALIASES: Record<PartId, string[]> = {
  back_hair: ['back_hair', 'backhair', 'hair_back', 'rear_hair', 'back-hair', '后发', '後髪'],
  twintail_l: ['twintail_l', 'twintail_left', 'tail_l', 'twin_l', 'ponytail_l', 'twintaill', '双马尾l', 'ツインテl'],
  twintail_r: ['twintail_r', 'twintail_right', 'tail_r', 'twin_r', 'ponytail_r', 'twintailr', '双马尾r', 'ツインテr'],
  body: ['body', 'torso', 'clothes', 'body_skirt', '身体', '体'],
  face: ['face', 'head', 'face_base', 'skin', '脸', '顔'],
  eye_l: ['eye_l', 'eyel', 'left_eye', 'eye_left', 'eyes_l', '左眼', '左目'],
  eye_r: ['eye_r', 'eyer', 'right_eye', 'eye_right', 'eyes_r', '右眼', '右目'],
  mouth: ['mouth', 'lips', 'mouse', '嘴', '口'],
  front_hair: ['front_hair', 'fronthair', 'hair_front', 'bangs', 'fringe', '前发', '前髪'],
};

/** map a file name (with or without extension / folders) to a part id */
export function resolvePartId(fileName: string): PartId | null {
  const stem = fileName
    .split('/')
    .pop()!
    .replace(/\.[a-z0-9]+$/i, '')
    .toLowerCase()
    .replace(/[\s.]+/g, '_');
  for (const id of PART_IDS) {
    if (PART_ALIASES[id].includes(stem)) return id;
  }
  // numeric prefixes like "03_face"
  const stripped = stem.replace(/^\d+[_-]?/, '');
  for (const id of PART_IDS) {
    if (PART_ALIASES[id].includes(stripped)) return id;
  }
  return null;
}

export interface LayeredEntry {
  name: string;
  image: RawImage;
}

/** crop away fully transparent borders; returns offset of the cropped image */
export function trimTransparent(img: RawImage): { image: RawImage; dx: number; dy: number } | null {
  let x0 = img.width;
  let y0 = img.height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      if (img.data[(y * img.width + x) * 4 + 3] > 8) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return null;
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  const out = createImage(w, h);
  for (let y = 0; y < h; y++) {
    const si = ((y + y0) * img.width + x0) * 4;
    out.data.set(img.data.subarray(si, si + w * 4), y * w * 4);
  }
  return { image: out, dx: x0, dy: y0 };
}

export interface AssembleResult {
  parts: Part[];
  canvas: { width: number; height: number };
  layout?: Layout;
  warnings: string[];
}

/**
 * Assemble parts from already-layered images. With a manifest each part is placed at its x/y;
 * without one all images must share a canvas size and are trimmed to their alpha bounds.
 */
export function assembleLayered(entries: LayeredEntry[], manifest?: PartManifest | null): AssembleResult {
  const warnings: string[] = [];
  const parts: Part[] = [];
  const seen = new Set<PartId>();
  if (manifest) {
    for (const m of manifest.parts) {
      const e = entries.find((en) => en.name.split('/').pop() === m.file.split('/').pop());
      if (!e) {
        warnings.push(`manifest part ${m.id}: file ${m.file} not found`);
        continue;
      }
      parts.push({
        id: m.id,
        name: PART_NAMES[m.id as PartId] ?? m.name ?? m.id,
        image: e.image,
        x: m.x,
        y: m.y,
        z: m.z ?? PART_Z[m.id as PartId] ?? 10,
        ...(m.depth !== undefined ? { depth: m.depth } : {}),
        ...(m.head !== undefined ? { head: m.head } : {}),
        ...(m.pivot ? { pivot: { x: m.pivot[0], y: m.pivot[1] } } : {}),
        ...(m.nameZh ? { nameZh: m.nameZh } : {}),
        ...(m.group ? { group: m.group } : {}),
        ...(m.clippingId ? { clippingId: m.clippingId } : {}),
        ...(m.blendMode && m.blendMode !== 'normal' ? { blendMode: m.blendMode } : {}),
        ...(m.parentId ? { parentId: m.parentId } : {}),
      });
      seen.add(m.id as PartId);
    }
    return { parts, canvas: manifest.canvas, layout: manifest.layout, warnings };
  }
  const sizes = new Set(entries.map((e) => `${e.image.width}x${e.image.height}`));
  if (sizes.size > 1) {
    throw new Error('Layered PNGs without manifest.json must all share the same canvas size');
  }
  const first = entries[0];
  if (!first) throw new Error('No PNG files found');
  for (const e of entries) {
    const id = resolvePartId(e.name);
    if (!id) {
      warnings.push(`ignored ${e.name} (unknown part name)`);
      continue;
    }
    if (seen.has(id)) {
      warnings.push(`ignored ${e.name} (duplicate ${id})`);
      continue;
    }
    const t = trimTransparent(e.image);
    if (!t) {
      warnings.push(`ignored ${e.name} (empty)`);
      continue;
    }
    seen.add(id);
    parts.push({ id, name: PART_NAMES[id], image: t.image, x: t.dx, y: t.dy, z: PART_Z[id] });
  }
  if (!parts.length) throw new Error('No recognisable part names (expected face.png, front_hair.png, eye_l.png …)');
  return { parts, canvas: { width: first.image.width, height: first.image.height }, warnings };
}

/** derive a layout from part bounds (for layered imports without manifest layout) */
export function layoutFromParts(parts: Part[], _canvas?: { width: number; height: number }): Layout {
  const by = new Map(parts.map((p) => [p.id, p]));
  const box = (p?: Part) => (p ? { x: p.x, y: p.y, w: p.image.width, h: p.image.height } : null);
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = 0;
  let y1 = 0;
  for (const p of parts) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x + p.image.width);
    y1 = Math.max(y1, p.y + p.image.height);
  }
  const bounds = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  const face = box(by.get('face')) ?? { x: bounds.x + bounds.w * 0.3, y: bounds.y + bounds.h * 0.1, w: bounds.w * 0.4, h: bounds.h * 0.25 };
  const axisX = face.x + face.w / 2;
  const fallbackEye = (dx: number) => ({ x: axisX + dx - face.w * 0.13, y: face.y + face.h * 0.4, w: face.w * 0.26, h: face.h * 0.2 });
  return {
    bounds,
    axisX,
    face,
    eyeL: box(by.get('eye_l')) ?? fallbackEye(-face.w * 0.22),
    eyeR: box(by.get('eye_r')) ?? fallbackEye(face.w * 0.22),
    mouth: box(by.get('mouth')) ?? { x: axisX - face.w * 0.11, y: face.y + face.h * 0.78, w: face.w * 0.22, h: face.h * 0.1 },
    neckY: face.y + face.h,
  };
}

export function makeManifest(parts: Part[], canvas: { width: number; height: number }, layout?: Layout): PartManifest {
  return {
    format: 'lobehub-live2d-studio/parts@1',
    canvas,
    layout,
    parts: parts.map((p) => ({
      id: p.id,
      file: `parts/${p.id}.png`,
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

/** Build the exported PNG part package: parts/*.png, manifest.json, rig.json */
export function buildPartsZip(pngs: Record<string, Uint8Array>, manifest: PartManifest, rig: Rig): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  for (const [name, bytes] of Object.entries(pngs)) files[`parts/${name}.png`] = bytes;
  files['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));
  files['rig.json'] = strToU8(JSON.stringify(rig, null, 2));
  return zipSync(files, { level: 0 });
}

export function readZip(bytes: Uint8Array): { pngs: { name: string; bytes: Uint8Array }[]; manifest: PartManifest | null } {
  const files = unzipSync(bytes);
  const pngs: { name: string; bytes: Uint8Array }[] = [];
  let manifest: PartManifest | null = null;
  for (const [name, data] of Object.entries(files)) {
    if (name.endsWith('/') || name.includes('__MACOSX')) continue;
    if (/\.png$/i.test(name)) pngs.push({ name, bytes: data });
    else if (name.split('/').pop() === 'manifest.json') manifest = JSON.parse(strFromU8(data)) as PartManifest;
  }
  return { pngs, manifest };
}

export function rigToJson(rig: Rig): string {
  return JSON.stringify(rig, null, 2);
}
