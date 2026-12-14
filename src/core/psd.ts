import { inflateSync } from 'fflate';
import { createImage } from './image.ts';
import { padAlphaEdges, splitLeftRightCC } from './splitRefine.ts';
import type { Layout, Part, RawImage } from './types.ts';
import { layoutFromParts, resolvePartId, trimTransparent } from './zip.ts';

export interface PsdLayer {
  name: string;
  left: number;
  top: number;
  width: number;
  height: number;
  opacity: number;
  visible: boolean;
  image: RawImage;
}

export interface PsdDocument {
  width: number;
  height: number;
  layers: PsdLayer[];
}

export interface SeeThroughSidecar {
  parts?: Record<string, { depth_median?: number; xyxy?: [number, number, number, number] }>;
}

interface RawChannelSpec {
  id: number;
  length: number;
}

interface RawLayerRecord {
  top: number;
  left: number;
  bottom: number;
  right: number;
  channels: RawChannelSpec[];
  opacity: number;
  visible: boolean;
  isDivider: boolean;
  name: string;
}

function readU16(v: DataView, o: number): number { return v.getUint16(o, false); }
function readI16(v: DataView, o: number): number { return v.getInt16(o, false); }
function readU32(v: DataView, o: number): number { return v.getUint32(o, false); }
function readI32(v: DataView, o: number): number { return v.getInt32(o, false); }
function readAscii(bytes: Uint8Array, o: number, len: number): string {
  let s = '';
  for (let i = 0; i < len; i++) s += String.fromCharCode(bytes[o + i]);
  return s;
}

function decodeUtf16BE(bytes: Uint8Array, o: number, charCount: number): string {
  let s = '';
  for (let i = 0; i < charCount; i++) {
    const code = (bytes[o + i * 2] << 8) | bytes[o + i * 2 + 1];
    if (code === 0) break;
    s += String.fromCharCode(code);
  }
  return s;
}

function decodePackBits(src: Uint8Array, start: number, end: number, expectedLen: number): Uint8Array {
  const out = new Uint8Array(expectedLen);
  let i = start;
  let o = 0;
  while (i < end && o < expectedLen) {
    const header = (src[i++] << 24) >> 24; // signed int8
    if (header >= 0) {
      const count = header + 1;
      const n = Math.min(count, expectedLen - o, end - i);
      out.set(src.subarray(i, i + n), o);
      i += count;
      o += n;
    } else if (header !== -128) {
      const count = 1 - header;
      const val = i < end ? src[i++] : 0;
      const n = Math.min(count, expectedLen - o);
      out.fill(val, o, o + n);
      o += n;
    }
  }
  return out;
}

function decodeChannel(bytes: Uint8Array, offset: number, length: number, w: number, h: number, depth: number): Uint8Array | null {
  if (w <= 0 || h <= 0 || length < 2) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const compression = readU16(view, offset);
  const bps = depth === 16 ? 2 : 1;
  const rowBytes = w * bps;
  const totalBytes = rowBytes * h;
  let raw: Uint8Array;

  if (compression === 0) {
    const dataStart = offset + 2;
    const avail = Math.min(totalBytes, Math.max(0, length - 2));
    raw = new Uint8Array(totalBytes);
    raw.set(bytes.subarray(dataStart, dataStart + avail));
  } else if (compression === 1) {
    const countsOffset = offset + 2;
    let pos = countsOffset + h * 2;
    raw = new Uint8Array(totalBytes);
    for (let y = 0; y < h; y++) {
      const rowLen = readU16(view, countsOffset + y * 2);
      const row = decodePackBits(bytes, pos, Math.min(offset + length, pos + rowLen), rowBytes);
      raw.set(row, y * rowBytes);
      pos += rowLen;
    }
  } else if (compression === 2 || compression === 3) {
    const compressed = bytes.subarray(offset + 2, offset + length);
    raw = inflateSync(compressed);
    if (compression === 3) {
      for (let y = 0; y < h; y++) {
        const base = y * rowBytes;
        if (bps === 1) {
          for (let x = 1; x < w; x++) raw[base + x] = (raw[base + x] + raw[base + x - 1]) & 0xff;
        } else {
          for (let x = 2; x < rowBytes; x++) raw[base + x] = (raw[base + x] + raw[base + x - 2]) & 0xff;
        }
      }
    }
  } else {
    throw new Error(`Unsupported PSD channel compression: ${compression}`);
  }

  if (bps === 1) return raw.length >= w * h ? raw.subarray(0, w * h) : raw;
  // 16-bit big-endian -> 8-bit high byte
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = raw[i * 2] ?? 0;
  return out;
}

/**
 * Pure-TypeScript PSD layer reader (8-bit / 16-bit RGB or Grayscale; Raw, PackBits RLE, and ZIP channels).
 * Compatible with See-through (`psd_tools`), Photoshop, Clip Studio Paint, and Live2D Cubism PSD files.
 * Layers are returned in PSD stacking order (bottom-most first, top-most last).
 */
export function readPsd(bytes: Uint8Array): PsdDocument {
  if (bytes.length < 26) throw new Error('Invalid PSD: file too short');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (readAscii(bytes, 0, 4) !== '8BPS') throw new Error('Invalid PSD: missing 8BPS header');
  const version = readU16(view, 4);
  if (version !== 1) throw new Error(`Unsupported PSD version ${version} (PSB large documents are not supported)`);
  const height = readU32(view, 14);
  const width = readU32(view, 18);
  const depth = readU16(view, 22);
  const colorMode = readU16(view, 24);
  if (depth !== 8 && depth !== 16) throw new Error(`Unsupported PSD bit depth: ${depth}`);
  if (colorMode !== 3 && colorMode !== 1) throw new Error(`Unsupported PSD color mode: ${colorMode} (expected RGB or Grayscale)`);

  let pos = 26;
  // Color mode data section
  pos += 4 + readU32(view, pos);
  // Image resources section
  pos += 4 + readU32(view, pos);
  // Layer and mask information section
  if (pos + 4 > bytes.length) return { width, height, layers: [] };
  const layerMaskLen = readU32(view, pos);
  pos += 4;
  if (layerMaskLen === 0) return { width, height, layers: [] };

  const layerInfoLen = readU32(view, pos);
  pos += 4;
  if (layerInfoLen === 0) return { width, height, layers: [] };

  const rawCount = readI16(view, pos);
  pos += 2;
  const layerCount = Math.abs(rawCount);
  const records: RawLayerRecord[] = [];

  for (let i = 0; i < layerCount; i++) {
    const top = readI32(view, pos);
    const left = readI32(view, pos + 4);
    const bottom = readI32(view, pos + 8);
    const right = readI32(view, pos + 12);
    const numCh = readU16(view, pos + 16);
    pos += 18;

    const channels: RawChannelSpec[] = [];
    for (let c = 0; c < numCh; c++) {
      channels.push({ id: readI16(view, pos), length: readU32(view, pos + 2) });
      pos += 6;
    }

    // blend sig (4) + blend key (4) + opacity (1) + clipping (1) + flags (1) + filler (1)
    const opacity = bytes[pos + 8];
    const flags = bytes[pos + 10];
    const visible = (flags & 0x02) === 0;
    pos += 12;

    const extraLen = readU32(view, pos);
    pos += 4;
    const extraEnd = pos + extraLen;

    // Layer mask data
    pos += 4 + readU32(view, pos);
    // Blending ranges
    pos += 4 + readU32(view, pos);

    // Pascal string layer name padded to multiple of 4
    const nameLen = bytes[pos];
    let name = readAscii(bytes, pos + 1, nameLen);
    pos += (1 + nameLen + 3) & ~3;

    // Additional layer info blocks (Unicode name `luni`, group divider `lsct` / `lsdk`)
    let isDivider = false;
    while (pos + 12 <= extraEnd) {
      const sig = readAscii(bytes, pos, 4);
      if (sig !== '8BIM' && sig !== '8B64') break;
      const key = readAscii(bytes, pos + 4, 4);
      const dataLen = readU32(view, pos + 8);
      const dataStart = pos + 12;
      if (key === 'luni' && dataLen >= 4 && dataStart + dataLen <= extraEnd) {
        const charCount = readU32(view, dataStart);
        if (charCount > 0 && dataStart + 4 + charCount * 2 <= extraEnd) {
          name = decodeUtf16BE(bytes, dataStart + 4, charCount);
        }
      } else if ((key === 'lsct' || key === 'lsdk') && dataLen >= 4) {
        const dividerType = readU32(view, dataStart);
        if (dividerType >= 1 && dividerType <= 3) isDivider = true;
      }
      const nextEven = dataStart + ((dataLen + 1) & ~1);
      const nextQuad = dataStart + ((dataLen + 3) & ~3);
      if (nextEven + 4 <= extraEnd && (readAscii(bytes, nextEven, 4) === '8BIM' || readAscii(bytes, nextEven, 4) === '8B64')) {
        pos = nextEven;
      } else if (nextQuad + 4 <= extraEnd && (readAscii(bytes, nextQuad, 4) === '8BIM' || readAscii(bytes, nextQuad, 4) === '8B64')) {
        pos = nextQuad;
      } else {
        pos = nextEven;
      }
    }

    pos = extraEnd;
    records.push({ top, left, bottom, right, channels, opacity, visible, isDivider, name });
  }

  const layers: PsdLayer[] = [];
  for (const rec of records) {
    const w = Math.max(0, rec.right - rec.left);
    const h = Math.max(0, rec.bottom - rec.top);
    let rCh: Uint8Array | null = null;
    let gCh: Uint8Array | null = null;
    let bCh: Uint8Array | null = null;
    let aCh: Uint8Array | null = null;

    for (const ch of rec.channels) {
      const chEnd = pos + ch.length;
      if (!rec.isDivider && w > 0 && h > 0 && (ch.id === 0 || ch.id === 1 || ch.id === 2 || ch.id === -1)) {
        const decoded = decodeChannel(bytes, pos, ch.length, w, h, depth);
        if (ch.id === 0) rCh = decoded;
        else if (ch.id === 1) gCh = decoded;
        else if (ch.id === 2) bCh = decoded;
        else if (ch.id === -1) aCh = decoded;
      }
      pos = chEnd;
    }

    if (rec.isDivider || w === 0 || h === 0) continue;
    const img = createImage(w, h);
    const total = w * h;
    const opScale = rec.opacity / 255;
    for (let i = 0; i < total; i++) {
      const o = i * 4;
      const r = rCh ? rCh[i] : 0;
      img.data[o] = r;
      img.data[o + 1] = gCh ? gCh[i] : colorMode === 1 ? r : 0;
      img.data[o + 2] = bCh ? bCh[i] : colorMode === 1 ? r : 0;
      const a = aCh ? aCh[i] : 255;
      img.data[o + 3] = rec.opacity < 255 ? Math.round(a * opScale) : a;
    }

    layers.push({
      name: rec.name,
      left: rec.left,
      top: rec.top,
      width: w,
      height: h,
      opacity: rec.opacity,
      visible: rec.visible,
      image: img,
    });
  }

  return { width, height, layers };
}

interface SemanticMapping {
  id: string;
  name: string;
  nameZh: string;
  group: string;
  head?: boolean;
  /** If true, an unsplit layer is automatically split left/right via connected components into `${leftId}` / `${rightId}`. */
  pair?: { leftId: string; rightId: string; leftName: string; rightName: string; leftZh: string; rightZh: string };
}

const SEETHROUGH_MAP: Record<string, SemanticMapping> = {
  'front hair': { id: 'front_hair', name: 'Front Hair', nameZh: '前发', group: 'hair', head: true },
  hairf: { id: 'front_hair', name: 'Front Hair', nameZh: '前发', group: 'hair', head: true },
  'back hair': { id: 'back_hair', name: 'Back Hair', nameZh: '后发', group: 'hair', head: true },
  hairb: { id: 'back_hair', name: 'Back Hair', nameZh: '后发', group: 'hair', head: true },
  headwear: { id: 'headwear', name: 'Headwear', nameZh: '头饰', group: 'accessory', head: true },
  face: { id: 'face', name: 'Face Base', nameZh: '脸底', group: 'head', head: true },
  nose: { id: 'nose_shadow', name: 'Nose', nameZh: '鼻子', group: 'face', head: true },
  mouth: { id: 'mouth', name: 'Mouth', nameZh: '嘴', group: 'face', head: true },
  eyewhite: {
    id: 'eye_sclera', name: 'Eyeball', nameZh: '眼白', group: 'face', head: true,
    pair: { leftId: 'eye_l_sclera', rightId: 'eye_r_sclera', leftName: 'Left Eyeball', rightName: 'Right Eyeball', leftZh: '左眼 眼白', rightZh: '右眼 眼白' },
  },
  eyebg: {
    id: 'eye_sclera', name: 'Eyeball', nameZh: '眼白', group: 'face', head: true,
    pair: { leftId: 'eye_l_sclera', rightId: 'eye_r_sclera', leftName: 'Left Eyeball', rightName: 'Right Eyeball', leftZh: '左眼 眼白', rightZh: '右眼 眼白' },
  },
  irides: {
    id: 'eye_iris', name: 'Iris', nameZh: '虹膜', group: 'face', head: true,
    pair: { leftId: 'eye_l_iris', rightId: 'eye_r_iris', leftName: 'Left Iris', rightName: 'Right Iris', leftZh: '左眼 虹膜', rightZh: '右眼 虹膜' },
  },
  eyelash: {
    id: 'eye_lashes', name: 'Lashes', nameZh: '睫毛', group: 'face', head: true,
    pair: { leftId: 'eye_l_lashes', rightId: 'eye_r_lashes', leftName: 'Left Lashes', rightName: 'Right Lashes', leftZh: '左眼 睫毛', rightZh: '右眼 睫毛' },
  },
  eyebrow: {
    id: 'brow', name: 'Eyebrow', nameZh: '眉毛', group: 'face', head: true,
    pair: { leftId: 'brow_l', rightId: 'brow_r', leftName: 'Left Brow', rightName: 'Right Brow', leftZh: '左眉', rightZh: '右眉' },
  },
  eyes: {
    id: 'eye', name: 'Eye', nameZh: '眼睛', group: 'face', head: true,
    pair: { leftId: 'eye_l', rightId: 'eye_r', leftName: 'Left Eye', rightName: 'Right Eye', leftZh: '左眼', rightZh: '右眼' },
  },
  ears: {
    id: 'ear', name: 'Ear', nameZh: '耳朵', group: 'face', head: true,
    pair: { leftId: 'ear_l', rightId: 'ear_r', leftName: 'Left Ear', rightName: 'Right Ear', leftZh: '左耳', rightZh: '右耳' },
  },
  earwear: { id: 'hair_ornament', name: 'Ear Ornaments', nameZh: '耳饰', group: 'accessory', head: true },
  eyewear: { id: 'acc_hard_head_eyewear', name: 'Eyewear', nameZh: '眼镜', group: 'accessory', head: true },
  neck: { id: 'neck', name: 'Neck', nameZh: '颈部', group: 'body', head: false },
  neckwear: { id: 'chest_bow', name: 'Neckwear', nameZh: '领饰', group: 'accessory', head: false },
  topwear: { id: 'body', name: 'Topwear', nameZh: '上衣', group: 'body', head: false },
  handwear: {
    id: 'arm', name: 'Arm', nameZh: '手臂', group: 'body', head: false,
    pair: { leftId: 'arm_l', rightId: 'arm_r', leftName: 'Left Arm', rightName: 'Right Arm', leftZh: '左臂', rightZh: '右臂' },
  },
  bottomwear: { id: 'skirt', name: 'Bottomwear', nameZh: '下装', group: 'body', head: false },
  legwear: {
    id: 'leg', name: 'Leg', nameZh: '腿部', group: 'body', head: false,
    pair: { leftId: 'leg_l', rightId: 'leg_r', leftName: 'Left Leg', rightName: 'Right Leg', leftZh: '左腿', rightZh: '右腿' },
  },
  footwear: { id: 'footwear', name: 'Footwear', nameZh: '鞋袜', group: 'body', head: false },
  tail: { id: 'tail', name: 'Tail', nameZh: '尾巴', group: 'body', head: false },
  wings: { id: 'acc_soft_body_wings', name: 'Wings', nameZh: '翅膀', group: 'accessory', head: false },
  objects: { id: 'acc_hard_body_objects', name: 'Objects', nameZh: '手持/小物', group: 'accessory', head: false },
};

const normalizeLayerName = (raw: string): string =>
  raw.trim().toLowerCase().replace(/[_]+/g, ' ').replace(/\s+/g, ' ');

/** Strips See-through's `-l` / `-r` or `-0` / `-1` suffix so we can recognize both base and post-split tags. */
function parseSeeThroughTag(rawName: string): { base: string; side?: 'l' | 'r'; subIndex?: string } {
  const norm = normalizeLayerName(rawName);
  const sideMatch = /^(.+?)[-\s]([lr])$/.exec(norm);
  if (sideMatch && sideMatch[1] in SEETHROUGH_MAP) {
    return { base: sideMatch[1], side: sideMatch[2] as 'l' | 'r' };
  }
  const idxMatch = /^(.+?)-(\d+)$/.exec(norm);
  if (idxMatch && idxMatch[1] in SEETHROUGH_MAP) {
    return { base: idxMatch[1], subIndex: idxMatch[2] };
  }
  return { base: norm };
}

function sanitizeCustomId(raw: string, used: Set<string>): string {
  const slug = raw.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32) || 'layer';
  let id = slug;
  for (let n = 2; used.has(id); n++) id = `${slug}_${n}`;
  return id;
}

function armPivot(id: string, x: number, y: number, w: number, h: number): { x: number; y: number } | undefined {
  if (id !== 'arm_l' && id !== 'arm_r') return undefined;
  return { x: id === 'arm_l' ? x + w * 0.92 : x + w * 0.08, y: y + h * 0.08 };
}

export interface PsdAssembleResult {
  parts: Part[];
  canvas: { width: number; height: number };
  layout: Layout;
  warnings: string[];
}

/**
 * Converts a parsed PSD (especially See-through V3 output with optional `*.psd.json` depth sidecar)
 * into Live2D Studio parts:
 * - Maps all 23 See-through V3 tags (and standard Live2D layer names) to Live2D Studio rig ids
 * - Auto-splits unsplit paired layers (`eyewhite`, `irides`, `eyelash`, `eyebrow`, `handwear`, `legwear`, `ears`)
 *   into left/right parts via connected-component clustering (`splitLeftRightCC`)
 * - Resolves viewer-left vs viewer-right by actual pixel center (avoiding anatomical `-l`/`-r` inversion)
 * - Preserves PSD bottom-to-top Z order (from See-through's Marigold depth) and maps `depth_median` when provided
 * - Applies alpha-edge RGB padding (`padAlphaEdges`) to prevent WebGL2 mipmap halos
 */
export function assemblePsdLayers(doc: PsdDocument, sidecar?: SeeThroughSidecar | null): PsdAssembleResult {
  const warnings: string[] = [];
  const visibleLayers = doc.layers.filter((l) => l.visible && l.width > 0 && l.height > 0);
  if (visibleLayers.length === 0) throw new Error('PSD contains no visible pixel layers');

  // Determine character center X from the face layer (if present), else canvas center
  let axisX = doc.width / 2;
  for (const l of visibleLayers) {
    const tag = parseSeeThroughTag(l.name);
    if (tag.base === 'face' || resolvePartId(l.name) === 'face') {
      const t = trimTransparent(l.image);
      if (t) {
        axisX = l.left + t.dx + t.image.width / 2;
        break;
      }
    }
  }

  // Optional depth_median lookup from See-through's `*.psd.json` sidecar (smaller depth_median = closer to camera)
  const sidecarDepths = new Map<string, number>();
  let minDepth = Infinity;
  let maxDepth = -Infinity;
  if (sidecar?.parts) {
    for (const [k, v] of Object.entries(sidecar.parts)) {
      if (typeof v?.depth_median === 'number' && Number.isFinite(v.depth_median)) {
        sidecarDepths.set(normalizeLayerName(k), v.depth_median);
        if (v.depth_median < minDepth) minDepth = v.depth_median;
        if (v.depth_median > maxDepth) maxDepth = v.depth_median;
      }
    }
  }
  const depthOverrideFor = (rawName: string): number | undefined => {
    const d = sidecarDepths.get(normalizeLayerName(rawName));
    if (d === undefined || maxDepth <= minDepth) return undefined;
    // Map [minDepth (near), maxDepth (far)] -> parallax depth [1.25 (near), -0.15 (far)]
    const near01 = 1 - (d - minDepth) / (maxDepth - minDepth);
    return Number((-0.15 + near01 * 1.4).toFixed(3));
  };

  const parts: Part[] = [];
  const usedIds = new Set<string>();

  const pushPart = (p: Part) => {
    let id = p.id;
    if (usedIds.has(id)) {
      let n = 2;
      while (usedIds.has(`${id}_${n}`)) n++;
      id = `${id}_${n}`;
    }
    usedIds.add(id);
    padAlphaEdges(p.image, 4, 16);
    const pivot = p.pivot ?? armPivot(id, p.x, p.y, p.image.width, p.image.height);
    parts.push({ ...p, id, ...(pivot ? { pivot } : {}) });
  };

  for (let idx = 0; idx < visibleLayers.length; idx++) {
    const layer = visibleLayers[idx];
    const trimmed = trimTransparent(layer.image);
    if (!trimmed) continue;
    const x = layer.left + trimmed.dx;
    const y = layer.top + trimmed.dy;
    const img = trimmed.image;
    // Preserve exact PSD stacking order (bottom-to-top) as z, spaced so sibling sub-parts stay ordered
    const z = (idx + 1) * 2;
    const depth = depthOverrideFor(layer.name);

    const parsed = parseSeeThroughTag(layer.name);
    const mapped = SEETHROUGH_MAP[parsed.base];

    if (mapped) {
      if (mapped.pair && !parsed.side && !parsed.subIndex) {
        const [left, right] = splitLeftRightCC(img, x, y, axisX);
        if (left) {
          pushPart({
            id: mapped.pair.leftId,
            name: mapped.pair.leftName,
            nameZh: mapped.pair.leftZh,
            group: mapped.group,
            head: mapped.head,
            image: left.image,
            x: left.x,
            y: left.y,
            z,
            ...(depth !== undefined ? { depth } : {}),
          });
        }
        if (right) {
          pushPart({
            id: mapped.pair.rightId,
            name: mapped.pair.rightName,
            nameZh: mapped.pair.rightZh,
            group: mapped.group,
            head: mapped.head,
            image: right.image,
            x: right.x,
            y: right.y,
            z: z + 0.01,
            ...(depth !== undefined ? { depth } : {}),
          });
        }
        continue;
      }

      if (mapped.pair && parsed.side) {
        // Resolve viewer-left vs viewer-right by actual pixel center so See-through's anatomical `-r`/`-l`
        // maps cleanly to Live2D Studio's viewer-side `_l`/`_r` convention.
        const cx = x + img.width / 2;
        const isViewerLeft = cx <= axisX;
        const id = isViewerLeft ? mapped.pair.leftId : mapped.pair.rightId;
        const name = isViewerLeft ? mapped.pair.leftName : mapped.pair.rightName;
        const nameZh = isViewerLeft ? mapped.pair.leftZh : mapped.pair.rightZh;
        pushPart({
          id,
          name,
          nameZh,
          group: mapped.group,
          head: mapped.head,
          image: img,
          x,
          y,
          z,
          ...(depth !== undefined ? { depth } : {}),
        });
        continue;
      }

      const id = parsed.subIndex ? `${mapped.id}_${parsed.subIndex}` : mapped.id;
      pushPart({
        id,
        name: parsed.subIndex ? `${mapped.name} ${parsed.subIndex}` : mapped.name,
        nameZh: parsed.subIndex ? `${mapped.nameZh} ${parsed.subIndex}` : mapped.nameZh,
        group: mapped.group,
        head: mapped.head,
        image: img,
        x,
        y,
        z,
        ...(depth !== undefined ? { depth } : {}),
      });
      continue;
    }

    // Standard Live2D Studio alias or generic Photoshop layer
    const knownId = resolvePartId(layer.name);
    const id = knownId && !usedIds.has(knownId) ? knownId : sanitizeCustomId(layer.name, usedIds);
    pushPart({
      id,
      name: layer.name.trim() || id,
      nameZh: layer.name.trim() || id,
      image: img,
      x,
      y,
      z,
      ...(depth !== undefined ? { depth } : {}),
    });
  }

  if (parts.length === 0) throw new Error('PSD layers are all empty');

  // Derive layout using split eyes (eye_l_sclera / eye_l_lashes) when whole eye_l/eye_r aren't present
  const layout = layoutFromParts(parts, { width: doc.width, height: doc.height });
  const unionParts = (re: RegExp) => {
    const matched = parts.filter((p) => re.test(p.id));
    if (!matched.length) return null;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const p of matched) {
      if (p.x < x0) x0 = p.x;
      if (p.y < y0) y0 = p.y;
      if (p.x + p.image.width > x1) x1 = p.x + p.image.width;
      if (p.y + p.image.height > y1) y1 = p.y + p.image.height;
    }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  };
  const eyeL = unionParts(/^eye_l(?:_(sclera|iris|lashes))?$/);
  const eyeR = unionParts(/^eye_r(?:_(sclera|iris|lashes))?$/);
  if (eyeL) layout.eyeL = eyeL;
  if (eyeR) layout.eyeR = eyeR;

  return {
    parts,
    canvas: { width: doc.width, height: doc.height },
    layout,
    warnings,
  };
}
