import { deflateSync, inflateSync } from 'fflate';
import { createImage } from './image.ts';
import { depthOf, isHeadPart } from './rig.ts';
import { isDynamicVariantId, padAlphaEdges, splitLeftRightCC } from './splitRefine.ts';
import type { BlendMode, Layout, Part, RawImage } from './types.ts';
import { layoutFromParts, resolvePartId, trimTransparent } from './zip.ts';

export interface PsdLayer {
  name: string;
  left: number;
  top: number;
  width: number;
  height: number;
  opacity: number;
  visible: boolean;
  /** True when PSD clipping flag is set (clipped to the nearest preceding non-clipped layer). */
  clipping: boolean;
  /** Normalized blend mode ('normal' | 'multiply' | 'add'). */
  blendMode: BlendMode;
  /** Raw 4-character Photoshop blend mode key (e.g. 'norm', 'mul ', 'lddg'). */
  blendKey: string;
  /** Enclosing folder name if the layer sits inside a PSD group folder. */
  folder?: string;
  image: RawImage;
}

export interface PsdDocument {
  width: number;
  height: number;
  layers: PsdLayer[];
}

export interface PsdWriteLayer {
  name: string;
  left: number;
  top: number;
  image: RawImage;
  opacity?: number;
  visible?: boolean;
  /** When true, marks this layer as a Photoshop/Cubism Clipping Mask onto the layer below it. */
  clipping?: boolean;
  /** Layer blend mode ('normal' | 'multiply' | 'add', default 'normal'). */
  blendMode?: BlendMode;
  /** Optional PSD folder divider marker (1 = open folder header, 2 = closed folder header, 3 = hidden folder end). */
  dividerType?: 1 | 2 | 3;
}

export interface PsdWriteDocument {
  width: number;
  height: number;
  layers: PsdWriteLayer[];
  /** Channel compression: 0 = Raw, 1 = PackBits RLE (default, widest compatibility), 2 = ZIP */
  compression?: 0 | 1 | 2;
  /** Optional explicit merged composite preview (defaults to compositing all visible layers). */
  composite?: RawImage;
}

export interface BuildPartsPsdOptions {
  /** Layer ids currently hidden in the editor (stored as invisible layers in the PSD). */
  hidden?: ReadonlySet<string>;
  /** Per-layer opacity overrides in [0, 1] (defaults to 1). */
  opacity?: ReadonlyMap<string, number>;
  /** Naming scheme for PSD layers: 'id' (default, lossless Studio ids), 'cubism' (Live2D Cubism 5 ASCII standard), 'seethrough' (See-through V3 tags), or 'label' (display names). */
  naming?: 'id' | 'cubism' | 'seethrough' | 'label';
  /** Pad every layer to full canvas dimensions instead of tight trimmed xyxy bounds (matches See-through's `pad_to_canvas`). */
  padToCanvas?: boolean;
  /** Hide dynamic expression variants (e.g. eye_l_closed, mouth_open) by default so the PSD opens as the clean resting character. Defaults to true. */
  hideDynamicVariants?: boolean;
  /** Wrap contiguous layers sharing a `group` / `parentId` into Photoshop / Live2D Cubism folder groups (`lsct`). Defaults to false for flat compatibility. */
  groupFolders?: boolean;
  /** Explicit folder organization scheme: 'cubism' (anatomical Live2D Cubism 5 folders), 'group' (contiguous parentId/group), or 'none' (flat). Overrides `groupFolders` when set. */
  folderScheme?: 'none' | 'group' | 'cubism';
  /** Optional original reference artwork embedded at the bottom of the PSD as a hidden alignment guide layer (`Reference_Guide`). */
  referenceGuide?: RawImage | null;
  /** Channel compression: 0 = Raw, 1 = PackBits RLE (default), 2 = ZIP. */
  compression?: 0 | 1 | 2;
}

export interface SeeThroughSidecar {
  frame_size?: [number, number];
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
  blendKey: string;
  opacity: number;
  clipping: boolean;
  visible: boolean;
  isDivider: boolean;
  dividerType: number;
  name: string;
}

function blendKeyToMode(key: string): BlendMode {
  if (key === 'mul ') return 'multiply';
  if (key === 'lddg' || key === 'add ' || key === 'scrn') return 'add';
  return 'normal';
}

function blendModeToKey(mode?: BlendMode): string {
  if (mode === 'multiply') return 'mul ';
  if (mode === 'add') return 'lddg';
  return 'norm';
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
    const blendKey = readAscii(bytes, pos + 4, 4);
    const opacity = bytes[pos + 8];
    const clipping = bytes[pos + 9] !== 0;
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
    let dividerType = 0;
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
        dividerType = readU32(view, dataStart);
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
    records.push({ top, left, bottom, right, channels, blendKey, opacity, clipping, visible, isDivider, dividerType, name });
  }

  // Resolve folder names by walking top-to-bottom (in PSD bottom-to-top order, type 1/2 opens a group above its children and type 3 closes it below).
  const folderOfRecord: (string | undefined)[] = new Array(records.length);
  const folderStack: string[] = [];
  for (let i = records.length - 1; i >= 0; i--) {
    const rec = records[i];
    if (rec.isDivider) {
      if (rec.dividerType === 1 || rec.dividerType === 2) {
        folderStack.push(rec.name);
      } else if (rec.dividerType === 3) {
        folderStack.pop();
      }
    } else if (folderStack.length > 0) {
      folderOfRecord[i] = folderStack[folderStack.length - 1];
    }
  }

  const layers: PsdLayer[] = [];
  for (let rIdx = 0; rIdx < records.length; rIdx++) {
    const rec = records[rIdx];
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

    const folder = folderOfRecord[rIdx];
    layers.push({
      name: rec.name,
      left: rec.left,
      top: rec.top,
      width: w,
      height: h,
      opacity: rec.opacity,
      visible: rec.visible,
      clipping: rec.clipping,
      blendMode: blendKeyToMode(rec.blendKey),
      blendKey: rec.blendKey,
      ...(folder ? { folder } : {}),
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
  const slug = raw.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 64) || 'layer';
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
  /** Extracted hidden/visible `Reference_Guide` / `参考原图` layer aligned to canvas coordinates, if present in the PSD. */
  referenceGuide?: RawImage;
  /** Non-variant hidden layers skipped during import (e.g. artist sketch/backup layers). */
  skippedHiddenLayers?: string[];
  warnings: string[];
}

const REFERENCE_GUIDE_RE = /^(?:reference(?:[_\s-]?guide|[_\s-]?art(?:work)?|[_\s-]?image)?|ref(?:[_\s-]?guide)?|参考原图|参考图|原图参考|元絵|ガイド)$/i;

/** Returns true for reference guide layers that should never become rigged parts. */
export function isReferenceGuideName(rawName: string): boolean {
  return REFERENCE_GUIDE_RE.test(rawName.trim());
}

/** Canonical Chinese / Japanese / English artist layer labels mapped to Studio rig part IDs. */
const DISPLAY_LABEL_TO_ID: Record<string, string> = {
  // Hair
  '前发': 'front_hair', '前髪': 'front_hair', '刘海': 'front_hair', '左刘海': 'front_hair_l', '右刘海': 'front_hair_r', '中刘海': 'front_hair_c',
  '后发': 'back_hair', '後髪': 'back_hair', '後ろ髪': 'back_hair', '后发下摆': 'back_hair_low', '后发发梢': 'back_hair_low',
  '左侧发': 'hair_side_l', '右侧发': 'hair_side_r', '左横髪': 'hair_side_l', '右横髪': 'hair_side_r',
  '左发梢': 'hair_tip_l', '右发梢': 'hair_tip_r', '呆毛': 'ahoge', 'アホ毛': 'ahoge',
  '左双马尾': 'twintail_l', '右双马尾': 'twintail_r',
  // Face & head
  '脸底': 'face', '脸': 'face', '顔': 'face', '輪郭': 'face',
  '腮红': 'blush', '頬紅': 'blush', 'チーク': 'blush',
  '鼻影': 'nose_shadow', '鼻子': 'nose_shadow', '鼻': 'nose_shadow',
  '左耳': 'ear_l', '右耳': 'ear_r', '左眉': 'brow_l', '右眉': 'brow_r', '左眉毛': 'brow_l', '右眉毛': 'brow_r',
  '发影': 'hair_shadow_on_face', '刘海阴影': 'hair_shadow_on_face', '下巴阴影': 'chin_shadow_on_neck',
  // Eyes
  '左眼': 'eye_l', '右眼': 'eye_r', '左目': 'eye_l', '右目': 'eye_r',
  '左眼眼白': 'eye_l_sclera', '右眼眼白': 'eye_r_sclera', '左白目': 'eye_l_sclera', '右白目': 'eye_r_sclera',
  '左眼虹膜': 'eye_l_iris', '右眼虹膜': 'eye_r_iris', '左瞳': 'eye_l_iris', '右瞳': 'eye_r_iris',
  '左眼睫毛': 'eye_l_lashes', '右眼睫毛': 'eye_r_lashes', '左まつ毛': 'eye_l_lashes', '右まつ毛': 'eye_r_lashes',
  '左眼高光': 'eye_l_highlight', '右眼高光': 'eye_r_highlight',
  '左眼闭眼': 'eye_l_closed', '右眼闭眼': 'eye_r_closed', '左閉じ目': 'eye_l_closed', '右閉じ目': 'eye_r_closed',
  '左眼笑眼': 'eye_l_smile', '右眼笑眼': 'eye_r_smile',
  '左眼星星眼': 'eye_l_starry', '右眼星星眼': 'eye_r_starry',
  '左眼双眼皮': 'eye_l_eyelid_crease', '右眼双眼皮': 'eye_r_eyelid_crease',
  // Mouth
  '嘴': 'mouth', '口': 'mouth', '嘴唇': 'mouth_lip', '口腔': 'mouth_cavity', '口内': 'mouth_cavity',
  '嘴张开': 'mouth_open', '张嘴': 'mouth_open', '嘴微笑': 'mouth_smile', '嘴嘟嘴': 'mouth_pout',
  '嘴啊': 'mouth_a', '嘴咿': 'mouth_i', '嘴哦': 'mouth_o',
  // Body & limbs
  '身体与双腿': 'body', '身体': 'body', '上衣': 'body', '胴体': 'body', '体': 'body',
  '颈部': 'neck', '脖子': 'neck', '首': 'neck', '衣领': 'collar', '襟': 'collar', '外套': 'jacket_torso',
  '左臂': 'arm_l', '右臂': 'arm_r', '左手臂': 'arm_l', '右手臂': 'arm_r', '左腕': 'arm_l', '右腕': 'arm_r',
  '裙子': 'skirt', '下装': 'skirt', 'スカート': 'skirt',
  '后裙': 'skirt_back', '后裙摆': 'skirt_back', '裙子后': 'skirt_back', '内裙': 'skirt_back', '衬裙': 'skirt_back', '後ろスカート': 'skirt_back',
  '左腿': 'leg_l', '右腿': 'leg_r', '左脚': 'leg_l', '右脚': 'leg_r', '鞋袜': 'footwear',
  // Accessories
  '头饰': 'headwear', '帽子': 'headwear', '发饰挂件': 'hair_ornament', '发饰': 'hair_ornament', '耳饰': 'hair_ornament',
  '胸前蝴蝶结': 'chest_bow', '领饰': 'chest_bow', '腰间挂饰': 'waist_ornament', '尾巴': 'tail', 'しっぽ': 'tail',
};

let cubismReverseCache: Map<string, string> | null = null;
function getCubismReverseMap(): Map<string, string> {
  if (cubismReverseCache) return cubismReverseCache;
  cubismReverseCache = new Map();
  for (const [id, cubismName] of Object.entries(CUBISM_EXPORT_NAMES)) {
    cubismReverseCache.set(cubismName.toLowerCase(), id);
    cubismReverseCache.set(cubismName.toLowerCase().replace(/_/g, ' '), id);
  }
  return cubismReverseCache;
}

/**
 * Resolves a PSD layer name exported in any Studio/Cubism/artist convention (`id`, `cubism`, `label`,
 * or common CN/JP/EN Live2D aliases) back to its canonical Live2D Studio rig part ID, or `null` if custom.
 */
export function resolvePsdLayerPartId(rawName: string): string | null {
  const trimmed = rawName.trim();
  if (!trimmed) return null;
  // Strip optional duplicate copy suffix added by Photoshop (e.g. "Face_Base copy", "Hair_Front_2")
  const noCopy = trimmed.replace(/\s+copy(?:\s+\d+)?$/i, '').trim();
  const compact = noCopy.replace(/[\s_-]+/g, '').toLowerCase();
  if (compact in DISPLAY_LABEL_TO_ID) return DISPLAY_LABEL_TO_ID[compact];

  const lower = noCopy.toLowerCase();
  const snake = lower.replace(/[\s.-]+/g, '_').replace(/^_+|_+$/g, '');
  if (snake in CUBISM_EXPORT_NAMES) return snake;

  const cubismRev = getCubismReverseMap();
  const directCubism = cubismRev.get(snake) ?? cubismRev.get(lower);
  if (directCubism) return directCubism;

  // Strip numeric prefixes like "01_Face_Base" or "03-Hair_Front"
  const unprefixed = snake.replace(/^\d+[_-]?/, '');
  if (unprefixed in CUBISM_EXPORT_NAMES) return unprefixed;
  const prefCubism = cubismRev.get(unprefixed);
  if (prefCubism) return prefCubism;

  // Custom accessory exported with `Acc_<Name>` prefix
  if (/^acc_[a-z0-9_]+$/i.test(snake) && !(snake in CUBISM_EXPORT_NAMES)) {
    return snake;
  }

  return resolvePartId(noCopy);
}

/** Infers anatomical `group` and `head` attachment from a Cubism PSD folder name for custom artist layers. */
function folderSemanticHints(folder?: string): { group?: string; head?: boolean } {
  if (!folder) return {};
  const f = folder.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (/^(?:hair_front|hair_back|hair|bangs|髪|前髪|後髪|头发)$/.test(f)) return { group: 'hair', head: true };
  if (/^(?:face|head|eye_[lr]|eyes|eyebrow|brow|mouth|nose|ear|顔|目|眉|口|脸|五官)$/.test(f)) return { group: 'face', head: true };
  if (/^(?:fx|effect|effects|特效)$/.test(f)) return { group: 'fx', head: true };
  if (/^(?:body|arm_[lr]|arms|leg_[lr]|legs|skirt|torso|体|身体|裙子)$/.test(f)) return { group: 'body', head: false };
  if (/^(?:accessories|accessory|acc|饰品|配饰)$/.test(f)) return { group: 'accessory' };
  return {};
}

function defaultGroupForId(id: string): string {
  const k = id.toLowerCase();
  if (/^fx_/.test(k)) return 'fx';
  if (/^(?:back_hair|front_hair|twintail|hair_(?:side|tip|bangs)|ahoge)/.test(k)) return 'hair';
  if (/^(?:face|face_base)$/.test(k)) return 'head';
  if (/^(?:eye_|brow_|mouth|nose|blush|ear_|hair_shadow_on_face)/.test(k)) return 'face';
  if (/^(?:headwear|hair_ornament|chest_bow|waist_ornament|cat_ear_|tail|acc_)/.test(k)) return 'accessory';
  return 'body';
}

/**
 * Converts a parsed PSD (Cubism 5 Standard PSD, Studio export, Photoshop/CSP artist PSD, or See-through V3
 * output with optional `*.psd.json` depth sidecar) into Live2D Studio parts:
 * - Maps all Cubism 5 ASCII names, CN/JP/EN display labels, and 23 See-through V3 tags back to canonical rig IDs
 * - Extracts `Reference_Guide` / `参考原图` separately as `referenceGuide` (never rigged as a moving layer)
 * - Auto-splits unsplit paired See-through layers (`eyewhite`, `irides`, `eyelash`, `eyebrow`, `handwear`, `legwear`, `ears`)
 * - Preserves hidden dynamic expression variants (`Eye_L_Closed`, `Mouth_Open`, `左眼 闭眼`, etc.) across round-trips
 * - Preserves PSD bottom-to-top Z order, clipping masks (`clippingId`), Multiply/Add blend modes, folder hints, and depth sidecars
 * - Applies alpha-edge RGB padding (`padAlphaEdges`) to prevent WebGL2 mipmap halos
 */
export function assemblePsdLayers(doc: PsdDocument, sidecar?: SeeThroughSidecar | null): PsdAssembleResult {
  const warnings: string[] = [];
  const skippedHiddenLayers: string[] = [];
  let referenceGuide: RawImage | undefined;

  const keptLayers: PsdLayer[] = [];
  for (const l of doc.layers) {
    if (l.width <= 0 || l.height <= 0) continue;
    if (isReferenceGuideName(l.name)) {
      if (!referenceGuide) {
        referenceGuide =
          l.left === 0 && l.top === 0 && l.width === doc.width && l.height === doc.height
            ? { data: new Uint8ClampedArray(l.image.data), height: l.height, width: l.width }
            : padImageToCanvas(l.image, l.left, l.top, { height: doc.height, width: doc.width });
      }
      continue;
    }
    if (l.visible) {
      keptLayers.push(l);
      continue;
    }
    // Keep hidden dynamic expression variants regardless of naming scheme (id / cubism / label / seethrough)
    const resolved = resolvePsdLayerPartId(l.name);
    const slug = resolved ?? l.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    if (isDynamicVariantId(slug)) {
      keptLayers.push(l);
    } else {
      skippedHiddenLayers.push(l.name);
    }
  }
  const visibleLayers = keptLayers;
  if (visibleLayers.length === 0) throw new Error('PSD contains no visible pixel layers');

  // Determine character center X from the face layer (if present), else canvas center
  let axisX = doc.width / 2;
  for (const l of visibleLayers) {
    const tag = parseSeeThroughTag(l.name);
    const resolved = resolvePsdLayerPartId(l.name);
    if (tag.base === 'face' || resolved === 'face') {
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
  let currentClipBaseId: string | undefined;
  let prevFolder: string | undefined;

  const pushPart = (p: Part, layer: PsdLayer): string => {
    let id = p.id;
    if (usedIds.has(id)) {
      let n = 2;
      while (usedIds.has(`${id}_${n}`)) n++;
      id = `${id}_${n}`;
    }
    usedIds.add(id);
    padAlphaEdges(p.image, 4, 16);
    const pivot = p.pivot ?? armPivot(id, p.x, p.y, p.image.width, p.image.height);
    const clippingId = layer.clipping && currentClipBaseId && currentClipBaseId !== id ? currentClipBaseId : p.clippingId;
    const blendMode = layer.blendMode && layer.blendMode !== 'normal' ? layer.blendMode : p.blendMode;
    const parentId = layer.folder || p.parentId;
    const folderHints = folderSemanticHints(layer.folder);
    const group = p.group ?? folderHints.group ?? defaultGroupForId(id);
    const head = p.head !== undefined ? p.head : isHeadPart(id) ? true : folderHints.head;
    parts.push({
      ...p,
      group,
      id,
      ...(head !== undefined ? { head } : {}),
      ...(pivot ? { pivot } : {}),
      ...(clippingId ? { clippingId } : {}),
      ...(blendMode && blendMode !== 'normal' ? { blendMode } : {}),
      ...(parentId ? { parentId } : {}),
    });
    return id;
  };

  for (let idx = 0; idx < visibleLayers.length; idx++) {
    const layer = visibleLayers[idx];
    if (layer.folder !== prevFolder) {
      currentClipBaseId = undefined;
      prevFolder = layer.folder;
    }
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
    let emittedBaseId: string | undefined;

    if (mapped) {
      if (mapped.pair && !parsed.side && !parsed.subIndex) {
        const [left, right] = splitLeftRightCC(img, x, y, axisX);
        if (left) {
          emittedBaseId = pushPart({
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
          }, layer);
        }
        if (right) {
          emittedBaseId = pushPart({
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
          }, layer);
        }
        if (!layer.clipping) currentClipBaseId = emittedBaseId;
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
        emittedBaseId = pushPart({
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
        }, layer);
        if (!layer.clipping) currentClipBaseId = emittedBaseId;
        continue;
      }

      const id = parsed.subIndex ? `${mapped.id}_${parsed.subIndex}` : mapped.id;
      emittedBaseId = pushPart({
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
      }, layer);
      if (!layer.clipping) currentClipBaseId = emittedBaseId;
      continue;
    }

    // Cubism 5 ASCII name, CN/JP/EN display label, Studio ID, or custom Photoshop layer
    const knownId = resolvePsdLayerPartId(layer.name);
    const id = knownId && !usedIds.has(knownId) ? knownId : sanitizeCustomId(layer.name, usedIds);
    emittedBaseId = pushPart({
      id,
      name: layer.name.trim() || id,
      nameZh: layer.name.trim() || id,
      image: img,
      x,
      y,
      z,
      ...(depth !== undefined ? { depth } : {}),
    }, layer);
    if (!layer.clipping) currentClipBaseId = emittedBaseId;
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
    ...(referenceGuide ? { referenceGuide } : {}),
    ...(skippedHiddenLayers.length > 0 ? { skippedHiddenLayers } : {}),
    warnings,
  };
}

// ---- PSD Writer & See-through / Live2D Exporter ------------------------------------------------

const SEETHROUGH_EXPORT_NAMES: Record<string, string> = {
  front_hair: 'front hair',
  back_hair: 'back hair',
  headwear: 'headwear',
  face: 'face',
  nose_shadow: 'nose',
  mouth: 'mouth',
  eye_l_sclera: 'eyewhite-r',
  eye_r_sclera: 'eyewhite-l',
  eye_l_iris: 'irides-r',
  eye_r_iris: 'irides-l',
  eye_l_lashes: 'eyelash-r',
  eye_r_lashes: 'eyelash-l',
  eye_l: 'eyes-r',
  eye_r: 'eyes-l',
  brow_l: 'eyebrow-r',
  brow_r: 'eyebrow-l',
  ear_l: 'ears-r',
  ear_r: 'ears-l',
  hair_ornament: 'earwear',
  acc_hard_head_eyewear: 'eyewear',
  neck: 'neck',
  chest_bow: 'neckwear',
  body: 'topwear',
  arm_l: 'handwear-r',
  arm_r: 'handwear-l',
  skirt: 'bottomwear',
  leg_l: 'legwear-r',
  leg_r: 'legwear-l',
  footwear: 'footwear',
  tail: 'tail',
  acc_soft_body_wings: 'wings',
  acc_hard_body_objects: 'objects',
};

function concatBytes(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function u16be(v: number): Uint8Array {
  return new Uint8Array([(v >>> 8) & 0xff, v & 0xff]);
}

function i16be(v: number): Uint8Array {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setInt16(0, v, false);
  return b;
}

function u32be(v: number): Uint8Array {
  return new Uint8Array([(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff]);
}

function i32be(v: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setInt32(0, v, false);
  return b;
}

function asciiBytes(s: string): Uint8Array {
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0x7f;
  return b;
}

/** Encodes a single scanline using Apple/Adobe PackBits RLE (PSD compression = 1). */
export function encodePackBitsRow(row: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;
  const len = row.length;
  while (i < len) {
    let run = 1;
    while (i + run < len && run < 128 && row[i + run] === row[i]) run++;
    if (run >= 3) {
      out.push((257 - run) & 0xff, row[i]);
      i += run;
    } else {
      const start = i;
      while (i < len && i - start < 128) {
        let nextRun = 1;
        while (i + nextRun < len && nextRun < 3 && row[i + nextRun] === row[i]) nextRun++;
        if (nextRun >= 3) break;
        i++;
      }
      out.push(i - start - 1);
      for (let k = start; k < i; k++) out.push(row[k]);
    }
  }
  return new Uint8Array(out);
}

function encodeChannelPlane(plane: Uint8Array, w: number, h: number, compression: 0 | 1 | 2): Uint8Array {
  if (w === 0 || h === 0) return u16be(0);
  if (compression === 0) {
    return concatBytes([u16be(0), plane]);
  }
  if (compression === 2) {
    return concatBytes([u16be(2), deflateSync(plane)]);
  }
  const counts = new Uint8Array(h * 2);
  const rows: Uint8Array[] = [];
  for (let y = 0; y < h; y++) {
    const enc = encodePackBitsRow(plane.subarray(y * w, (y + 1) * w));
    counts[y * 2] = (enc.length >>> 8) & 0xff;
    counts[y * 2 + 1] = enc.length & 0xff;
    rows.push(enc);
  }
  return concatBytes([u16be(1), counts, ...rows]);
}

function encodeUnicodeNameBlock(name: string): Uint8Array {
  // 8BIM + 'luni' + dataLen(u32, padded to multiple of 4) + charCount(u32) + UTF-16BE chars + zero pad
  const charCount = name.length;
  const rawBodyLen = 4 + charCount * 2;
  const paddedBodyLen = (rawBodyLen + 3) & ~3;
  const buf = new Uint8Array(12 + paddedBodyLen);
  buf.set([0x38, 0x42, 0x49, 0x4d, 0x6c, 0x75, 0x6e, 0x69], 0); // 8BIMluni
  const dv = new DataView(buf.buffer);
  dv.setUint32(8, paddedBodyLen, false);
  dv.setUint32(12, charCount, false);
  for (let i = 0; i < charCount; i++) dv.setUint16(16 + i * 2, name.charCodeAt(i), false);
  return buf;
}

function encodeResolutionResource(): Uint8Array {
  // Image Resource 0x03ED (ResolutionInfo): 72 PPI horizontal & vertical
  const buf = new Uint8Array(28);
  buf.set([0x38, 0x42, 0x49, 0x4d], 0); // 8BIM
  const dv = new DataView(buf.buffer);
  dv.setUint16(4, 0x03ed, false);
  dv.setUint16(6, 0, false); // empty Pascal name (2 bytes)
  dv.setUint32(8, 16, false); // payload size
  dv.setUint32(12, 72 << 16, false); // hRes (72.0 fixed 16.16)
  dv.setUint16(16, 1, false); // hResUnit = pixels/inch
  dv.setUint16(18, 2, false); // widthUnit = cm
  dv.setUint32(20, 72 << 16, false); // vRes (72.0 fixed 16.16)
  dv.setUint16(24, 1, false); // vResUnit = pixels/inch
  dv.setUint16(26, 2, false); // heightUnit = cm
  return buf;
}

function encodeDividerBlock(dividerType: 1 | 2 | 3): Uint8Array {
  // 8BIM + 'lsct' + len(4) + dividerType(u32)
  const buf = new Uint8Array(16);
  buf.set([0x38, 0x42, 0x49, 0x4d, 0x6c, 0x73, 0x63, 0x74], 0); // 8BIMlsct
  const dv = new DataView(buf.buffer);
  dv.setUint32(8, 4, false);
  dv.setUint32(12, dividerType, false);
  return buf;
}

/** Alpha-composites visible layers bottom-to-top onto a canvas-sized straight-RGBA image, respecting blendMode & clipping. */
function compositeLayers(width: number, height: number, layers: PsdWriteLayer[]): RawImage {
  const out = createImage(width, height);
  const dst = out.data;
  let clipBase: PsdWriteLayer | null = null;
  for (const layer of layers) {
    if (layer.dividerType) continue;
    if (!layer.clipping) clipBase = layer;
    if (layer.visible === false) continue;
    if (layer.clipping && (!clipBase || clipBase.visible === false)) continue;
    const opacity = Math.max(0, Math.min(255, Math.round(layer.opacity ?? 255))) / 255;
    if (opacity <= 0) continue;
    const lw = layer.image.width;
    const lh = layer.image.height;
    const src = layer.image.data;
    const mode = layer.blendMode ?? 'normal';
    const x0 = Math.max(0, -layer.left);
    const y0 = Math.max(0, -layer.top);
    const x1 = Math.min(lw, width - layer.left);
    const y1 = Math.min(lh, height - layer.top);
    const base = layer.clipping ? clipBase : null;
    const baseOpacity = base ? Math.max(0, Math.min(255, Math.round(base.opacity ?? 255))) / 255 : 1;
    for (let ly = y0; ly < y1; ly++) {
      const dy = ly + layer.top;
      for (let lx = x0; lx < x1; lx++) {
        const dx = lx + layer.left;
        const si = (ly * lw + lx) * 4;
        let sa = (src[si + 3] / 255) * opacity;
        if (sa <= 0) continue;
        if (base) {
          const bx = dx - base.left;
          const by = dy - base.top;
          if (bx < 0 || by < 0 || bx >= base.image.width || by >= base.image.height) continue;
          const ba = (base.image.data[(by * base.image.width + bx) * 4 + 3] / 255) * baseOpacity;
          if (ba <= 0) continue;
          sa *= ba;
        }
        const di = (dy * width + dx) * 4;
        const da = dst[di + 3] / 255;
        const sr = src[si];
        const sg = src[si + 1];
        const sb = src[si + 2];
        if (mode === 'multiply') {
          if (da <= 0) continue;
          const dr = dst[di];
          const dg = dst[di + 1];
          const db = dst[di + 2];
          const mr = (sr * dr) / 255;
          const mg = (sg * dg) / 255;
          const mb = (sb * db) / 255;
          dst[di] = Math.round(dr * (1 - sa) + mr * sa);
          dst[di + 1] = Math.round(dg * (1 - sa) + mg * sa);
          dst[di + 2] = Math.round(db * (1 - sa) + mb * sa);
        } else if (mode === 'add') {
          const outA = Math.min(1, sa + da * (1 - sa));
          const denom = Math.max(1e-6, outA);
          dst[di] = Math.min(255, Math.round((dst[di] * da + sr * sa) / denom));
          dst[di + 1] = Math.min(255, Math.round((dst[di + 1] * da + sg * sa) / denom));
          dst[di + 2] = Math.min(255, Math.round((dst[di + 2] * da + sb * sa) / denom));
          dst[di + 3] = Math.round(outA * 255);
        } else {
          const outA = sa + da * (1 - sa);
          if (outA <= 0) continue;
          const inv = 1 / outA;
          dst[di] = Math.round((sr * sa + dst[di] * da * (1 - sa)) * inv);
          dst[di + 1] = Math.round((sg * sa + dst[di + 1] * da * (1 - sa)) * inv);
          dst[di + 2] = Math.round((sb * sa + dst[di + 2] * da * (1 - sa)) * inv);
          dst[di + 3] = Math.round(outA * 255);
        }
      }
    }
  }
  return out;
}

function encodeMergedImageData(img: RawImage, compression: 0 | 1 | 2): Uint8Array {
  const { width: w, height: h, data } = img;
  const total = w * h;
  // Merged Image Data uses 4 planar channels (R, G, B, A); RGB is matted onto white per PSD spec
  // when layerCount < 0 signals document transparency in channel 4.
  const planes = [new Uint8Array(total), new Uint8Array(total), new Uint8Array(total), new Uint8Array(total)];
  for (let i = 0; i < total; i++) {
    const o = i * 4;
    const a = data[o + 3];
    planes[3][i] = a;
    if (a === 255) {
      planes[0][i] = data[o];
      planes[1][i] = data[o + 1];
      planes[2][i] = data[o + 2];
    } else if (a === 0) {
      planes[0][i] = 255;
      planes[1][i] = 255;
      planes[2][i] = 255;
    } else {
      const bg = 255 - a;
      planes[0][i] = Math.round((data[o] * a + 255 * bg) / 255);
      planes[1][i] = Math.round((data[o + 1] * a + 255 * bg) / 255);
      planes[2][i] = Math.round((data[o + 2] * a + 255 * bg) / 255);
    }
  }

  // Merged Image Data section supports Raw (0) and PackBits RLE (1) universally across Photoshop / Cubism / macOS.
  if (compression === 0) {
    return concatBytes([u16be(0), ...planes]);
  }
  const counts = new Uint8Array(4 * h * 2);
  const rows: Uint8Array[] = [];
  let rowIdx = 0;
  for (let c = 0; c < 4; c++) {
    const plane = planes[c];
    for (let y = 0; y < h; y++) {
      const enc = encodePackBitsRow(plane.subarray(y * w, (y + 1) * w));
      counts[rowIdx * 2] = (enc.length >>> 8) & 0xff;
      counts[rowIdx * 2 + 1] = enc.length & 0xff;
      rows.push(enc);
      rowIdx++;
    }
  }
  return concatBytes([u16be(1), counts, ...rows]);
}

/**
 * Pure-TypeScript PSD v1 writer (8-bit RGB + transparency, PackBits RLE by default, Unicode `luni` names,
 * 72 PPI resolution info, and merged composite preview).
 * Produces files compatible with Adobe Photoshop, Live2D Cubism Editor, Clip Studio Paint, Photopea,
 * macOS Preview/CoreGraphics, and See-through (`psd_tools`).
 * Layers are provided in PSD stacking order (bottom-most first, top-most last).
 */
export function writePsd(doc: PsdWriteDocument): Uint8Array {
  const width = Math.round(doc.width);
  const height = Math.round(doc.height);
  if (width < 1 || height < 1 || width > 30000 || height > 30000) {
    throw new Error(`Invalid PSD dimensions: ${width}x${height} (must be 1..30000)`);
  }
  const compression = doc.compression ?? 1;
  const chIds = [-1, 0, 1, 2]; // Transparency, R, G, B

  const encodedLayers = doc.layers.map((layer) => {
    const isDivider = layer.dividerType !== undefined;
    const left = isDivider ? 0 : Math.round(layer.left);
    const top = isDivider ? 0 : Math.round(layer.top);
    const w = isDivider ? 0 : layer.image.width;
    const h = isDivider ? 0 : layer.image.height;
    const total = w * h;
    const src = layer.image.data;
    const chPayloads = chIds.map((chId) => {
      if (isDivider || total === 0) return u16be(0);
      const plane = new Uint8Array(total);
      const srcIdx = chId === -1 ? 3 : chId;
      for (let i = 0; i < total; i++) plane[i] = src[i * 4 + srcIdx];
      return encodeChannelPlane(plane, w, h, compression);
    });
    return { layer, left, top, w, h, chPayloads };
  });

  // Layer Info body
  let layerInfoBytes: Uint8Array;
  if (encodedLayers.length === 0) {
    layerInfoBytes = new Uint8Array(0);
  } else {
    const infoParts: Uint8Array[] = [];
    // Negative layer count tells Photoshop / Cubism / psd_tools that channel 4 of merged Image Data is alpha.
    infoParts.push(i16be(-encodedLayers.length));

    for (const el of encodedLayers) {
      const { layer, left, top, w, h, chPayloads } = el;
      infoParts.push(i32be(top), i32be(left), i32be(top + h), i32be(left + w));
      infoParts.push(u16be(chIds.length));
      for (let i = 0; i < chIds.length; i++) {
        infoParts.push(i16be(chIds[i]), u32be(chPayloads[i].length));
      }
      const blendKey = layer.dividerType ? 'pass' : blendModeToKey(layer.blendMode);
      infoParts.push(asciiBytes(`8BIM${blendKey}`));
      const opacity = Math.max(0, Math.min(255, Math.round(layer.opacity ?? 255)));
      const clipping = layer.clipping && !layer.dividerType ? 1 : 0;
      const flags = layer.visible === false ? 0x02 : 0x00;
      infoParts.push(new Uint8Array([opacity, clipping, flags, 0]));

      // Extra data: mask(4) + blending ranges(4) + Pascal ASCII name (4-byte padded) + 8BIMluni + optional 8BIMlsct
      const rawName = layer.name || 'layer';
      const asciiSafe = rawName.slice(0, 255).replace(/[^\x20-\x7e]/g, '?');
      const paddedNameLen = (1 + asciiSafe.length + 3) & ~3;
      const pascalName = new Uint8Array(paddedNameLen);
      pascalName[0] = asciiSafe.length;
      for (let i = 0; i < asciiSafe.length; i++) pascalName[1 + i] = asciiSafe.charCodeAt(i);

      const extraChunks: Uint8Array[] = [
        new Uint8Array(4), // layer mask data length = 0
        new Uint8Array(4), // layer blending ranges length = 0
        pascalName,
        encodeUnicodeNameBlock(rawName),
      ];
      if (layer.dividerType) extraChunks.push(encodeDividerBlock(layer.dividerType));
      const extraBytes = concatBytes(extraChunks);
      infoParts.push(u32be(extraBytes.length), extraBytes);
    }

    for (const el of encodedLayers) {
      for (const payload of el.chPayloads) infoParts.push(payload);
    }

    const rawInfo = concatBytes(infoParts);
    const pad = (4 - (rawInfo.length % 4)) % 4;
    layerInfoBytes = pad ? concatBytes([rawInfo, new Uint8Array(pad)]) : rawInfo;
  }

  // Layer and Mask Information section = LayerInfoLen(4) + LayerInfo + GlobalLayerMaskInfoLen(4, zero)
  const layerAndMaskBody = concatBytes([u32be(layerInfoBytes.length), layerInfoBytes, u32be(0)]);
  const resources = encodeResolutionResource();
  const composite = doc.composite ?? compositeLayers(width, height, doc.layers);
  const mergedImageData = encodeMergedImageData(composite, compression);

  return concatBytes([
    // File Header (26 bytes)
    asciiBytes('8BPS'),
    u16be(1), // PSD v1
    new Uint8Array(6), // reserved
    u16be(4), // 4 channels: R, G, B, Alpha
    u32be(height),
    u32be(width),
    u16be(8), // 8 bits per channel
    u16be(3), // RGB Color mode
    // Color Mode Data (empty)
    u32be(0),
    // Image Resources (72 PPI)
    u32be(resources.length),
    resources,
    // Layer and Mask Information
    u32be(layerAndMaskBody.length),
    layerAndMaskBody,
    // Merged Image Data
    mergedImageData,
  ]);
}

const CUBISM_EXPORT_NAMES: Record<string, string> = {
  ahoge: 'Hair_Ahoge',
  arm_l: 'Arm_L',
  arm_l_forearm: 'Arm_L_Forearm',
  arm_l_hand: 'Arm_L_Hand',
  arm_l_upper: 'Arm_L_Upper',
  arm_r: 'Arm_R',
  arm_r_forearm: 'Arm_R_Forearm',
  arm_r_hand: 'Arm_R_Hand',
  arm_r_upper: 'Arm_R_Upper',
  back_hair: 'Hair_Back',
  back_hair_low: 'Hair_Back_Low',
  back_hair_low_c: 'Hair_Back_Low_Center',
  back_hair_low_l: 'Hair_Back_Low_L',
  back_hair_low_r: 'Hair_Back_Low_R',
  blush: 'Face_Blush',
  body: 'Body_Torso',
  brow_l: 'Brow_L',
  brow_r: 'Brow_R',
  cat_ear_l: 'Ear_Animal_L',
  cat_ear_r: 'Ear_Animal_R',
  chest_bow: 'Acc_Chest_Bow',
  chin_shadow_on_neck: 'Shadow_Chin_Neck',
  collar: 'Body_Collar',
  ear_l: 'Ear_L',
  ear_r: 'Ear_R',
  ears: 'Face_Ears',
  eye_l: 'Eye_L',
  eye_l_closed: 'Eye_L_Closed',
  eye_l_eyelid_crease: 'Eye_L_Crease',
  eye_l_highlight: 'Eye_L_Highlight',
  eye_l_highlight_sub: 'Eye_L_Highlight_Sub',
  eye_l_iris: 'Eye_L_Iris',
  eye_l_lashes: 'Eye_L_Lashes',
  eye_l_lashes_lower: 'Eye_L_Lashes_Lower',
  eye_l_lashes_upper: 'Eye_L_Lashes_Upper',
  eye_l_pupil: 'Eye_L_Pupil',
  eye_l_sclera: 'Eye_L_Sclera',
  eye_l_shadow: 'Eye_L_Shadow',
  eye_l_smile: 'Eye_L_Smile',
  eye_l_starry: 'Eye_L_Starry',
  eye_r: 'Eye_R',
  eye_r_closed: 'Eye_R_Closed',
  eye_r_eyelid_crease: 'Eye_R_Crease',
  eye_r_highlight: 'Eye_R_Highlight',
  eye_r_highlight_sub: 'Eye_R_Highlight_Sub',
  eye_r_iris: 'Eye_R_Iris',
  eye_r_lashes: 'Eye_R_Lashes',
  eye_r_lashes_lower: 'Eye_R_Lashes_Lower',
  eye_r_lashes_upper: 'Eye_R_Lashes_Upper',
  eye_r_pupil: 'Eye_R_Pupil',
  eye_r_sclera: 'Eye_R_Sclera',
  eye_r_shadow: 'Eye_R_Shadow',
  eye_r_smile: 'Eye_R_Smile',
  eye_r_starry: 'Eye_R_Starry',
  face: 'Face_Base',
  footwear: 'Body_Footwear',
  front_hair: 'Hair_Front',
  front_hair_c: 'Hair_Front_Center',
  front_hair_l: 'Hair_Front_L',
  front_hair_r: 'Hair_Front_R',
  fx_anger: 'FX_Anger',
  fx_gloom: 'FX_Gloom',
  fx_heart: 'FX_Heart',
  fx_sparkle: 'FX_Sparkle',
  fx_sweat: 'FX_Sweat',
  fx_tear: 'FX_Tear',
  hair_ornament: 'Acc_Hair_Ornament',
  hair_shadow_on_face: 'Shadow_Hair_Face',
  hair_side_l: 'Hair_Side_L',
  hair_side_l_low: 'Hair_Side_L_Low',
  hair_side_r: 'Hair_Side_R',
  hair_side_r_low: 'Hair_Side_R_Low',
  hair_tip_l: 'Hair_Tip_L',
  hair_tip_l_low: 'Hair_Tip_L_Low',
  hair_tip_r: 'Hair_Tip_R',
  hair_tip_r_low: 'Hair_Tip_R_Low',
  headwear: 'Acc_Headwear',
  jacket_torso: 'Body_Jacket',
  leg_l: 'Leg_L',
  leg_l_calf: 'Leg_L_Calf',
  leg_l_foot: 'Leg_L_Foot',
  leg_l_thigh: 'Leg_L_Thigh',
  leg_r: 'Leg_R',
  leg_r_calf: 'Leg_R_Calf',
  leg_r_foot: 'Leg_R_Foot',
  leg_r_thigh: 'Leg_R_Thigh',
  mouth: 'Mouth_Closed',
  mouth_a: 'Mouth_A',
  mouth_cavity: 'Mouth_Cavity',
  mouth_i: 'Mouth_I',
  mouth_lip: 'Mouth_Lip',
  mouth_lip_lower: 'Mouth_Lip_Lower',
  mouth_lip_upper: 'Mouth_Lip_Upper',
  mouth_o: 'Mouth_O',
  mouth_open: 'Mouth_Open',
  mouth_pout: 'Mouth_Pout',
  mouth_smile: 'Mouth_Smile',
  mouth_teeth: 'Mouth_Teeth',
  mouth_tongue: 'Mouth_Tongue',
  neck: 'Body_Neck',
  nose: 'Face_Nose',
  nose_shadow: 'Face_Nose_Shadow',
  skirt: 'Skirt',
  skirt_back: 'Skirt_Back',
  skirt_c: 'Skirt_Center',
  skirt_l: 'Skirt_L',
  skirt_r: 'Skirt_R',
  skirt_waist: 'Skirt_Waist',
  tail: 'Acc_Tail',
  twintail_l: 'Hair_Twintail_L',
  twintail_l_low: 'Hair_Twintail_L_Low',
  twintail_r: 'Hair_Twintail_R',
  twintail_r_low: 'Hair_Twintail_R_Low',
  waist_ornament: 'Acc_Waist_Ornament',
};

export function toCubismLayerName(id: string): string {
  const direct = CUBISM_EXPORT_NAMES[id];
  if (direct) return direct;
  return id
    .replace(/^acc_(?:soft|hard)_(?:head|body)_/i, 'Acc_')
    .split(/[_-]+/)
    .filter(Boolean)
    .map((tok) => (tok.length <= 1 ? tok.toUpperCase() : tok[0].toUpperCase() + tok.slice(1)))
    .join('_');
}

export function cubismFolderOf(part: Part): string {
  const id = part.id;
  if (/^fx_/i.test(id) || part.group === 'fx') return 'FX';
  if (/^eye_l/i.test(id)) return 'Eye_L';
  if (/^eye_r/i.test(id)) return 'Eye_R';
  if (/^brow_/i.test(id)) return 'Eyebrow';
  if (/^mouth/i.test(id)) return 'Mouth';
  if (/^(?:face|ear|nose|blush|hair_shadow_on_face)/i.test(id)) return 'Face';
  if (/^(?:front_hair|hair_side_|ahoge|cat_ear_|headwear|hair_ornament)/i.test(id)) return 'Hair_Front';
  if (/^(?:back_hair|hair_tip_|twintail|tail)/i.test(id)) return 'Hair_Back';
  if (/^arm_l/i.test(id)) return 'Arm_L';
  if (/^arm_r/i.test(id)) return 'Arm_R';
  if (/^leg_l/i.test(id)) return 'Leg_L';
  if (/^leg_r/i.test(id)) return 'Leg_R';
  if (/^skirt/i.test(id)) return 'Skirt';
  if (/^(?:body|neck|collar|jacket_torso|chin_shadow_on_neck|chest_bow|waist_ornament)/i.test(id)) return 'Body';
  if (part.group === 'hair') return 'Hair_Front';
  if (part.group === 'head') return 'Face';
  if (part.group === 'body') return 'Body';
  return 'Accessories';
}

function resolveExportLayerName(part: Part, naming: 'id' | 'cubism' | 'seethrough' | 'label', used: Set<string>): string {
  let base: string;
  if (naming === 'cubism') {
    base = toCubismLayerName(part.id);
  } else if (naming === 'seethrough') {
    base = SEETHROUGH_EXPORT_NAMES[part.id] ?? part.id;
  } else if (naming === 'label') {
    base = part.nameZh || part.name || part.id;
  } else {
    base = part.id;
  }
  let name = base;
  for (let n = 2; used.has(name); n++) name = `${base}_${n}`;
  used.add(name);
  return name;
}

function padImageToCanvas(img: RawImage, x: number, y: number, canvas: { width: number; height: number }): RawImage {
  const out = createImage(canvas.width, canvas.height);
  const x0 = Math.max(0, -x);
  const y0 = Math.max(0, -y);
  const x1 = Math.min(img.width, canvas.width - x);
  const y1 = Math.min(img.height, canvas.height - y);
  for (let ly = y0; ly < y1; ly++) {
    const srcOff = (ly * img.width + x0) * 4;
    const dstOff = ((ly + y) * canvas.width + (x0 + x)) * 4;
    out.data.set(img.data.subarray(srcOff, srcOff + (x1 - x0) * 4), dstOff);
  }
  return out;
}

/**
 * Exports Live2D Studio parts as a layered PSD following See-through's `save_psd` conventions:
 * - Bottom-to-top stacking order sorted by `part.z` ascending (preserving occlusion-promoted arms/accessories)
 * - Tight cropped `xyxy` layer bounds (or full-canvas when `padToCanvas: true`)
 * - Dynamic expression variants (`eye_*_closed/smile`, `mouth_open/o/smile/cavity`) kept intact as hidden layers
 *   so the PSD opens cleanly as the resting illustration in Photoshop / Live2D Cubism / CSP while retaining all expressions
 * - Respects editor layer visibility and opacity overrides
 */
export function buildPartsPsd(
  parts: Part[],
  canvas: { width: number; height: number },
  options: BuildPartsPsdOptions = {},
): Uint8Array {
  const naming = options.naming ?? 'id';
  const hideDynamicVariants = options.hideDynamicVariants ?? true;
  const sortedBase = parts
    .map((part, idx) => ({ part, idx }))
    .sort((a, b) => a.part.z - b.part.z || a.idx - b.idx)
    .map((x) => x.part);

  // In Photoshop/Cubism PSDs, clipping layers must sit immediately above their clipping target.
  const idSet = new Set(sortedBase.map((p) => p.id));
  const clippedChildren = new Map<string, Part[]>();
  const roots: Part[] = [];
  for (const p of sortedBase) {
    if (p.clippingId && p.clippingId !== p.id && idSet.has(p.clippingId)) {
      const list = clippedChildren.get(p.clippingId) ?? [];
      list.push(p);
      clippedChildren.set(p.clippingId, list);
    } else {
      roots.push(p);
    }
  }
  const ordered: { part: Part; isClipped: boolean }[] = [];
  const emitted = new Set<string>();
  const emitWithClipped = (p: Part, isClipped: boolean) => {
    if (emitted.has(p.id)) return;
    emitted.add(p.id);
    ordered.push({ part: p, isClipped });
    const kids = clippedChildren.get(p.id);
    if (kids) {
      for (const kid of kids) emitWithClipped(kid, true);
    }
  };
  for (const r of roots) emitWithClipped(r, false);
  // Cycle safeguard: emit any remaining parts unclipped
  for (const p of sortedBase) emitWithClipped(p, false);

  const usedNames = new Set<string>();
  const folderScheme = options.folderScheme ?? (options.groupFolders ? 'group' : 'none');
  const pixelEntries: { folder?: string; layer: PsdWriteLayer }[] = [];
  const baseFolderById = new Map<string, string | undefined>();

  for (const { part, isClipped } of ordered) {
    const trimmed = trimTransparent(part.image);
    if (!trimmed) continue;
    const left = Math.round(part.x + trimmed.dx);
    const top = Math.round(part.y + trimmed.dy);
    const name = resolveExportLayerName(part, naming, usedNames);
    const opacity01 = options.opacity?.get(part.id) ?? 1;
    const opacity = Math.max(0, Math.min(255, Math.round(opacity01 * 255)));
    const hiddenByUser = options.hidden?.has(part.id) ?? false;
    const hiddenAsVariant = hideDynamicVariants && isDynamicVariantId(part.id);
    const visible = !hiddenByUser && !hiddenAsVariant;
    const blendMode = part.blendMode && part.blendMode !== 'normal' ? part.blendMode : undefined;
    // Clipped layers MUST remain in the same folder as their clipping target so Photoshop/Cubism masks stay bound
    const rawFolder =
      folderScheme === 'cubism'
        ? cubismFolderOf(part)
        : folderScheme === 'group'
          ? (part.parentId || part.group || undefined)
          : undefined;
    const folder = isClipped && part.clippingId && baseFolderById.has(part.clippingId) ? baseFolderById.get(part.clippingId) : rawFolder;
    baseFolderById.set(part.id, folder);

    pixelEntries.push({
      folder,
      layer: options.padToCanvas
        ? {
            name,
            left: 0,
            top: 0,
            image: padImageToCanvas(trimmed.image, left, top, canvas),
            opacity,
            visible,
            ...(isClipped ? { clipping: true } : {}),
            ...(blendMode ? { blendMode } : {}),
          }
        : {
            name,
            left,
            top,
            image: trimmed.image,
            opacity,
            visible,
            ...(isClipped ? { clipping: true } : {}),
            ...(blendMode ? { blendMode } : {}),
          },
    });
  }

  let layers: PsdWriteLayer[];
  if (folderScheme === 'none') {
    layers = pixelEntries.map((e) => e.layer);
  } else {
    layers = [];
    const emptyImg = createImage(0, 0);
    let i = 0;
    while (i < pixelEntries.length) {
      const folder = pixelEntries[i].folder;
      if (!folder) {
        layers.push(pixelEntries[i].layer);
        i++;
        continue;
      }
      let j = i;
      while (j < pixelEntries.length && pixelEntries[j].folder === folder) j++;
      // PSD bottom-to-top folder encoding: hidden end divider (3) -> children -> open folder header (1)
      layers.push({ name: '</Layer group>', left: 0, top: 0, image: emptyImg, dividerType: 3 });
      for (let k = i; k < j; k++) layers.push(pixelEntries[k].layer);
      layers.push({ name: folder, left: 0, top: 0, image: emptyImg, dividerType: 1 });
      i = j;
    }
  }

  // Optional hidden bottom reference artwork layer for visual alignment verification inside Cubism / Photoshop
  if (options.referenceGuide && options.referenceGuide.width > 0 && options.referenceGuide.height > 0) {
    const refTrimmed = trimTransparent(options.referenceGuide);
    if (refTrimmed) {
      const refName = naming === 'label' ? '参考原图' : 'Reference_Guide';
      const refLayer: PsdWriteLayer = options.padToCanvas
        ? {
            name: refName,
            left: 0,
            top: 0,
            image: padImageToCanvas(refTrimmed.image, refTrimmed.dx, refTrimmed.dy, canvas),
            opacity: 255,
            visible: false,
          }
        : {
            name: refName,
            left: refTrimmed.dx,
            top: refTrimmed.dy,
            image: refTrimmed.image,
            opacity: 255,
            visible: false,
          };
      layers = [refLayer, ...layers];
    }
  }

  return writePsd({
    width: canvas.width,
    height: canvas.height,
    layers,
    compression: options.compression ?? 1,
  });
}

/**
 * Generates a See-through compatible `*.psd.json` sidecar containing per-layer `xyxy` bounds,
 * normalized `depth_median` (smaller = closer to camera), and `frame_size: [height, width]`.
 */
export function buildSeeThroughSidecar(
  parts: Part[],
  canvas: { width: number; height: number },
  options: Pick<BuildPartsPsdOptions, 'naming'> = {},
): Required<SeeThroughSidecar> {
  const naming = options.naming ?? 'id';
  const sorted = parts
    .map((part, idx) => ({ part, idx }))
    .sort((a, b) => a.part.z - b.part.z || a.idx - b.idx)
    .map((x) => x.part);

  const usedNames = new Set<string>();
  const out: Record<string, { depth_median: number; xyxy: [number, number, number, number] }> = {};

  for (const part of sorted) {
    const trimmed = trimTransparent(part.image);
    if (!trimmed) continue;
    const x1 = Math.round(part.x + trimmed.dx);
    const y1 = Math.round(part.y + trimmed.dy);
    const x2 = x1 + trimmed.image.width;
    const y2 = y1 + trimmed.image.height;
    const name = resolveExportLayerName(part, naming, usedNames);
    const parallax = part.depth ?? depthOf(part.id);
    // Inverse of assemblePsdLayers mapping: parallax [-0.15 (far), 1.25 (near)] -> depth_median [1.0 (far), 0.0 (near)]
    const near01 = Math.max(0, Math.min(1, (parallax + 0.15) / 1.4));
    const depthMedian = Number((1 - near01).toFixed(4));
    out[name] = { depth_median: depthMedian, xyxy: [x1, y1, x2, y2] };
  }

  return {
    frame_size: [Math.round(canvas.height), Math.round(canvas.width)],
    parts: out,
  };
}
