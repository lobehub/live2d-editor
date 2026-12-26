import { deflateSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { createImage } from '../src/core/image.ts';
import { assemblePsdLayers, buildPartsPsd, buildSeeThroughSidecar, readPsd, writePsd } from '../src/core/psd.ts';
import { buildRig } from '../src/core/rig.ts';
import type { Part, RawImage } from '../src/core/types.ts';

interface SyntheticLayer {
  name: string;
  left: number;
  top: number;
  image: RawImage;
  compression?: 0 | 1 | 2 | 3;
  visible?: boolean;
  opacity?: number;
  unicodeName?: string;
  isDivider?: boolean;
}

function encodePackBitsRow(row: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;
  while (i < row.length) {
    let run = 1;
    while (i + run < row.length && run < 128 && row[i + run] === row[i]) run++;
    if (run >= 3) {
      out.push((257 - run) & 0xff, row[i]);
      i += run;
    } else {
      const start = i;
      while (i < row.length && i - start < 128) {
        let nextRun = 1;
        while (i + nextRun < row.length && nextRun < 3 && row[i + nextRun] === row[i]) nextRun++;
        if (nextRun >= 3) break;
        i++;
      }
      out.push(i - start - 1);
      for (let k = start; k < i; k++) out.push(row[k]);
    }
  }
  return new Uint8Array(out);
}

/** Minimal spec-compliant PSD writer for tests (supports Raw, PackBits RLE, ZIP, ZIP+Predict, luni, lsct). */
function buildTestPsd(width: number, height: number, layers: SyntheticLayer[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  const pushU16 = (v: number) => chunks.push(new Uint8Array([(v >> 8) & 0xff, v & 0xff]));
  const pushU32 = (v: number) => chunks.push(new Uint8Array([(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff]));
  const pushAscii = (s: string) => chunks.push(new Uint8Array([...s].map((c) => c.charCodeAt(0))));
  const concat = (parts: Uint8Array[]): Uint8Array => {
    const total = parts.reduce((n, p) => n + p.length, 0);
    const out = new Uint8Array(total);
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  };

  // Encode channel payloads per layer
  const encodedLayers = layers.map((layer) => {
    const w = layer.isDivider ? 0 : layer.image.width;
    const h = layer.isDivider ? 0 : layer.image.height;
    const comp = layer.compression ?? 0;
    const chIds = [-1, 0, 1, 2]; // A, R, G, B
    const chPayloads = chIds.map((chId) => {
      if (w === 0 || h === 0) return new Uint8Array([0, 0]);
      const plane = new Uint8Array(w * h);
      const srcIdx = chId === -1 ? 3 : chId;
      for (let i = 0; i < w * h; i++) plane[i] = layer.image.data[i * 4 + srcIdx];
      if (comp === 0) {
        return concat([new Uint8Array([0, 0]), plane]);
      }
      if (comp === 1) {
        const rows: Uint8Array[] = [];
        const counts = new Uint8Array(h * 2);
        for (let y = 0; y < h; y++) {
          const enc = encodePackBitsRow(plane.subarray(y * w, (y + 1) * w));
          counts[y * 2] = (enc.length >> 8) & 0xff;
          counts[y * 2 + 1] = enc.length & 0xff;
          rows.push(enc);
        }
        return concat([new Uint8Array([0, 1]), counts, ...rows]);
      }
      const input = new Uint8Array(plane);
      if (comp === 3) {
        for (let y = 0; y < h; y++) {
          const base = y * w;
          for (let x = w - 1; x >= 1; x--) input[base + x] = (input[base + x] - input[base + x - 1]) & 0xff;
        }
      }
      const zipped = deflateSync(input);
      return concat([new Uint8Array([0, comp]), zipped]);
    });
    return { layer, w, h, chIds, chPayloads };
  });

  // Build Layer Info body
  const infoParts: Uint8Array[] = [];
  const p16 = (v: number) => infoParts.push(new Uint8Array([(v >> 8) & 0xff, v & 0xff]));
  const p32 = (v: number) => infoParts.push(new Uint8Array([(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff]));
  const pAsc = (s: string) => infoParts.push(new Uint8Array([...s].map((c) => c.charCodeAt(0))));

  p16(layers.length);
  for (const el of encodedLayers) {
    const { layer, w, h, chIds, chPayloads } = el;
    p32(layer.top);
    p32(layer.left);
    p32(layer.top + h);
    p32(layer.left + w);
    p16(chIds.length);
    for (let i = 0; i < chIds.length; i++) {
      p16(chIds[i] & 0xffff);
      p32(chPayloads[i].length);
    }
    pAsc('8BIMnorm');
    infoParts.push(new Uint8Array([layer.opacity ?? 255, 0, layer.visible === false ? 0x02 : 0x00, 0]));

    // Extra data: mask(4) + blend(4) + pascal name + optional luni + optional lsct
    const extra: Uint8Array[] = [new Uint8Array(4), new Uint8Array(4)];
    const ascName = layer.name.slice(0, 255);
    const padLen = ((1 + ascName.length + 3) & ~3) - (1 + ascName.length);
    extra.push(new Uint8Array([ascName.length, ...[...ascName].map((c) => c.charCodeAt(0) & 0x7f), ...new Array(padLen).fill(0)]));
    if (layer.unicodeName) {
      const u = layer.unicodeName;
      const bodyLen = 4 + u.length * 2;
      const buf = new Uint8Array(12 + ((bodyLen + 1) & ~1));
      buf.set([0x38, 0x42, 0x49, 0x4d, 0x6c, 0x75, 0x6e, 0x69], 0); // 8BIMluni
      const dv = new DataView(buf.buffer);
      dv.setUint32(8, bodyLen, false);
      dv.setUint32(12, u.length, false);
      for (let i = 0; i < u.length; i++) dv.setUint16(16 + i * 2, u.charCodeAt(i), false);
      extra.push(buf);
    }
    if (layer.isDivider) {
      const buf = new Uint8Array(16);
      buf.set([0x38, 0x42, 0x49, 0x4d, 0x6c, 0x73, 0x63, 0x74], 0); // 8BIMlsct
      new DataView(buf.buffer).setUint32(8, 4, false);
      new DataView(buf.buffer).setUint32(12, 1, false); // open folder divider
      extra.push(buf);
    }
    const extraBytes = concat(extra);
    p32(extraBytes.length);
    infoParts.push(extraBytes);
  }
  for (const el of encodedLayers) {
    for (const payload of el.chPayloads) infoParts.push(payload);
  }

  let layerInfo = concat(infoParts);
  if (layerInfo.length % 2 === 1) layerInfo = concat([layerInfo, new Uint8Array([0])]);

  // Header
  pushAscii('8BPS');
  pushU16(1); // PSD v1
  chunks.push(new Uint8Array(6));
  pushU16(4); // RGBA
  pushU32(height);
  pushU32(width);
  pushU16(8); // 8-bit
  pushU16(3); // RGB mode
  pushU32(0); // Color mode data
  pushU32(0); // Image resources
  pushU32(4 + layerInfo.length); // Layer & mask section length
  pushU32(layerInfo.length);
  chunks.push(layerInfo);
  return concat(chunks);
}

function solid(w: number, h: number, rgba: [number, number, number, number]): RawImage {
  const img = createImage(w, h);
  for (let i = 0; i < w * h; i++) img.data.set(rgba, i * 4);
  return img;
}

describe('PSD reader and See-through V3 layer assembler', () => {
  it('reads Raw, PackBits RLE, ZIP, ZIP+Predict channels, Unicode names, and skips dividers', () => {
    const psd = buildTestPsd(100, 100, [
      { name: 'folder', left: 0, top: 0, image: createImage(1, 1), isDivider: true },
      { name: 'raw_layer', left: 5, top: 10, image: solid(8, 6, [255, 10, 20, 200]), compression: 0 },
      { name: 'rle_layer', left: 12, top: 15, image: solid(10, 8, [30, 200, 90, 255]), compression: 1 },
      { name: 'zip_layer', left: 20, top: 25, image: solid(6, 6, [10, 20, 240, 180]), compression: 2 },
      { name: 'pred', unicodeName: '前髪', left: 30, top: 35, image: solid(8, 5, [120, 140, 160, 255]), compression: 3 },
    ]);

    const doc = readPsd(psd);
    expect(doc.width).toBe(100);
    expect(doc.height).toBe(100);
    expect(doc.layers.map((l) => l.name)).toEqual(['raw_layer', 'rle_layer', 'zip_layer', '前髪']);
    expect([...doc.layers[0].image.data.slice(0, 4)]).toEqual([255, 10, 20, 200]);
    expect([...doc.layers[1].image.data.slice(0, 4)]).toEqual([30, 200, 90, 255]);
    expect([...doc.layers[2].image.data.slice(0, 4)]).toEqual([10, 20, 240, 180]);
    expect([...doc.layers[3].image.data.slice(0, 4)]).toEqual([120, 140, 160, 255]);
  });

  it('imports a See-through V3 PSD (unsplit paired layers + depth sidecar) into a valid Live2D rig', () => {
    // Paired layers (eyewhite, irides, eyelash, eyebrow, handwear) with two separated blobs
    const makePair = (w: number, h: number, lx: number, rx: number, bw: number, bh: number, rgba: [number, number, number, number]) => {
      const img = createImage(w, h);
      for (let y = 0; y < bh; y++) {
        for (let x = lx; x < lx + bw; x++) img.data.set(rgba, (y * w + x) * 4);
        for (let x = rx; x < rx + bw; x++) img.data.set(rgba, (y * w + x) * 4);
      }
      return img;
    };

    const psd = buildTestPsd(200, 300, [
      { name: 'back hair', left: 40, top: 20, image: solid(120, 140, [60, 50, 110, 255]), compression: 1 },
      { name: 'topwear', left: 55, top: 120, image: solid(90, 100, [220, 220, 230, 255]), compression: 1 },
      { name: 'bottomwear', left: 50, top: 200, image: solid(100, 60, [50, 70, 130, 255]), compression: 1 },
      { name: 'handwear', left: 20, top: 125, image: makePair(160, 80, 0, 130, 30, 80, [210, 210, 225, 255]), compression: 1 },
      { name: 'face', left: 65, top: 40, image: solid(70, 80, [255, 224, 205, 255]), compression: 1 },
      { name: 'eyewhite', left: 72, top: 68, image: makePair(56, 14, 0, 38, 18, 14, [255, 255, 255, 255]), compression: 1 },
      { name: 'irides', left: 76, top: 70, image: makePair(48, 10, 0, 38, 10, 10, [60, 120, 230, 255]), compression: 1 },
      { name: 'eyelash', left: 72, top: 66, image: makePair(56, 6, 0, 38, 18, 6, [30, 20, 35, 255]), compression: 1 },
      { name: 'eyebrow', left: 72, top: 56, image: makePair(56, 5, 0, 38, 18, 5, [60, 45, 70, 255]), compression: 1 },
      { name: 'nose', left: 98, top: 88, image: solid(4, 6, [210, 160, 140, 255]), compression: 1 },
      { name: 'mouth', left: 92, top: 100, image: solid(16, 6, [200, 90, 100, 255]), compression: 1 },
      { name: 'front hair', left: 50, top: 20, image: solid(100, 65, [70, 60, 130, 255]), compression: 1 },
    ]);

    const sidecar = {
      parts: {
        'back hair': { depth_median: 0.9 },
        face: { depth_median: 0.45 },
        'front hair': { depth_median: 0.1 },
      },
    };

    const res = assemblePsdLayers(readPsd(psd), sidecar);
    const ids = res.parts.map((p) => p.id);
    expect(ids).toEqual(expect.arrayContaining([
      'back_hair', 'body', 'skirt', 'arm_l', 'arm_r', 'face',
      'eye_l_sclera', 'eye_r_sclera', 'eye_l_iris', 'eye_r_iris',
      'eye_l_lashes', 'eye_r_lashes', 'brow_l', 'brow_r',
      'nose_shadow', 'mouth', 'front_hair',
    ]));

    // PSD bottom-to-top Z ordering preserved (back_hair < face < front_hair)
    const byId = new Map(res.parts.map((p) => [p.id, p]));
    expect(byId.get('back_hair')!.z).toBeLessThan(byId.get('face')!.z);
    expect(byId.get('face')!.z).toBeLessThan(byId.get('front_hair')!.z);
    // Sidecar depth_median mapped to parallax depth (front_hair closer than back_hair)
    expect(byId.get('front_hair')!.depth!).toBeGreaterThan(byId.get('back_hair')!.depth!);
    // Arms get automatic shoulder pivots
    expect(byId.get('arm_l')!.pivot).toBeDefined();
    expect(byId.get('arm_r')!.pivot).toBeDefined();

    // Builds a full Live2D rig cleanly
    const rig = buildRig(res.parts, res.layout, res.canvas);
    expect(rig.parts.length).toBe(res.parts.length);
    expect(rig.deformers.some((d) => d.type === 'eyeOpen')).toBe(true);
    expect(rig.deformers.some((d) => d.type === 'brow')).toBe(true);
    expect(rig.deformers.some((d) => d.type === 'armSwing')).toBe(true);
  });

  it('resolves See-through anatomical -r/-l suffixes into viewer-side _l/_r by actual x center', () => {
    const psd = buildTestPsd(200, 200, [
      { name: 'face', left: 60, top: 40, image: solid(80, 80, [255, 224, 205, 255]) },
      // See-through tags viewer's LEFT arm as handwear-r and viewer's RIGHT arm as handwear-l
      { name: 'handwear-r', left: 20, top: 120, image: solid(30, 60, [100, 100, 200, 255]) },
      { name: 'handwear-l', left: 150, top: 120, image: solid(30, 60, [100, 100, 200, 255]) },
    ]);
    const res = assemblePsdLayers(readPsd(psd));
    const armL = res.parts.find((p) => p.id === 'arm_l')!;
    const armR = res.parts.find((p) => p.id === 'arm_r')!;
    expect(armL.x).toBe(20);
    expect(armR.x).toBe(150);
  });
});

describe('PSD writer and See-through / Live2D Studio PSD export', () => {
  it('writes spec-compliant PSDs (Raw, PackBits RLE, ZIP) with Unicode names, opacity, visibility, and merged preview', () => {
    for (const compression of [0, 1, 2] as const) {
      const psd = writePsd({
        width: 120,
        height: 100,
        compression,
        layers: [
          { name: 'back_hair', left: 10, top: 8, image: solid(40, 50, [60, 40, 120, 255]) },
          { name: '前髪・ハイライト', left: 20, top: 12, image: solid(30, 24, [240, 180, 90, 200]), opacity: 204 },
          { name: 'eye_l_closed', left: 30, top: 30, image: solid(16, 6, [30, 20, 40, 255]), visible: false },
        ],
      });

      // Verify PSD header & negative layer count (signals channel 4 transparency in merged composite)
      const view = new DataView(psd.buffer, psd.byteOffset, psd.byteLength);
      expect(String.fromCharCode(...psd.subarray(0, 4))).toBe('8BPS');
      expect(view.getUint16(4, false)).toBe(1);
      expect(view.getUint16(12, false)).toBe(4); // RGBA
      expect(view.getUint32(14, false)).toBe(100); // height
      expect(view.getUint32(18, false)).toBe(120); // width
      expect(view.getUint16(22, false)).toBe(8);
      expect(view.getUint16(24, false)).toBe(3); // RGB

      // Verify ResolutionInfo (0x03ED) resource block & non-empty merged Image Data section at end
      const resLen = view.getUint32(30, false);
      expect(resLen).toBe(28);
      const layerMaskOff = 34 + resLen;
      const layerMaskLen = view.getUint32(layerMaskOff, false);
      const layerCountSigned = view.getInt16(layerMaskOff + 8, false);
      expect(layerCountSigned).toBe(-3);
      const mergedOff = layerMaskOff + 4 + layerMaskLen;
      expect(psd.length).toBeGreaterThan(mergedOff + 2);

      // Lossless read-back
      const doc = readPsd(psd);
      expect(doc.width).toBe(120);
      expect(doc.height).toBe(100);
      expect(doc.layers.map((l) => l.name)).toEqual(['back_hair', '前髪・ハイライト', 'eye_l_closed']);
      expect(doc.layers[0].visible).toBe(true);
      expect(doc.layers[0].left).toBe(10);
      expect(doc.layers[0].top).toBe(8);
      expect([...doc.layers[0].image.data.slice(0, 4)]).toEqual([60, 40, 120, 255]);
      expect(doc.layers[1].opacity).toBe(204);
      expect(doc.layers[2].visible).toBe(false);
    }
  });

  it('exports Live2D Studio parts sorted by z, hides dynamic expression variants by default, and round-trips into a full rig', () => {
    const paddedFace = createImage(80, 90);
    for (let y = 5; y < 85; y++) {
      for (let x = 5; x < 75; x++) paddedFace.data.set([255, 224, 205, 255], (y * 80 + x) * 4);
    }
    const parts: Part[] = [
      // Deliberately unsorted to verify z-sorting (including occlusion-promoted arm_l above mouth)
      { id: 'front_hair', name: 'Front Hair', image: solid(100, 60, [70, 60, 130, 255]), x: 50, y: 20, z: 12 },
      { id: 'arm_l', name: 'Left Arm', image: solid(30, 70, [210, 210, 225, 255]), x: 35, y: 95, z: 10.5 },
      { id: 'mouth_open', name: 'Open Mouth', image: solid(16, 12, [190, 70, 90, 255]), x: 92, y: 98, z: 10 },
      { id: 'eye_l_closed', name: 'Left Closed Eye', image: solid(18, 6, [30, 20, 35, 255]), x: 72, y: 74, z: 10 },
      { id: 'mouth', name: 'Mouth', image: solid(16, 6, [200, 90, 100, 255]), x: 92, y: 100, z: 9 },
      { id: 'eye_l', name: 'Left Eye', image: solid(18, 14, [60, 120, 230, 255]), x: 72, y: 68, z: 8 },
      { id: 'eye_r', name: 'Right Eye', image: solid(18, 14, [60, 120, 230, 255]), x: 110, y: 68, z: 8 },
      { id: 'face', name: 'Face Base', image: paddedFace, x: 60, y: 35, z: 7 },
      { id: 'body', name: 'Body', image: solid(90, 110, [220, 220, 230, 255]), x: 55, y: 120, z: 4 },
      { id: 'back_hair', name: 'Back Hair', image: solid(120, 140, [60, 50, 110, 255]), x: 40, y: 20, z: 1 },
    ];

    const psd = buildPartsPsd(parts, { width: 200, height: 300 }, {
      opacity: new Map([['front_hair', 0.8]]),
    });
    const doc = readPsd(psd);

    // Bottom-to-top stacking order strictly follows part.z ascending
    expect(doc.layers.map((l) => l.name)).toEqual([
      'back_hair', 'body', 'face', 'eye_l', 'eye_r', 'mouth', 'mouth_open', 'eye_l_closed', 'arm_l', 'front_hair',
    ]);

    // Trimmed face bounds tightened by 5px margin on all sides
    const faceLayer = doc.layers.find((l) => l.name === 'face')!;
    expect([faceLayer.left, faceLayer.top, faceLayer.width, faceLayer.height]).toEqual([65, 40, 70, 80]);

    // Dynamic expression variants hidden by default so PSD opens cleanly as resting pose
    expect(doc.layers.find((l) => l.name === 'eye_l_closed')!.visible).toBe(false);
    expect(doc.layers.find((l) => l.name === 'mouth_open')!.visible).toBe(false);
    expect(doc.layers.find((l) => l.name === 'eye_l')!.visible).toBe(true);
    expect(doc.layers.find((l) => l.name === 'mouth')!.visible).toBe(true);
    expect(doc.layers.find((l) => l.name === 'front_hair')!.opacity).toBe(204);

    // Round-trip back into Live2D Studio preserves ALL parts including dynamic variants & occlusion z-order
    const reassembled = assemblePsdLayers(doc);
    expect(reassembled.parts.map((p) => p.id)).toEqual([
      'back_hair', 'body', 'face', 'eye_l', 'eye_r', 'mouth', 'mouth_open', 'eye_l_closed', 'arm_l', 'front_hair',
    ]);
    const byId = new Map(reassembled.parts.map((p) => [p.id, p]));
    expect(byId.get('arm_l')!.z).toBeGreaterThan(byId.get('mouth')!.z);
    expect(byId.get('arm_l')!.z).toBeLessThan(byId.get('front_hair')!.z);

    const rig = buildRig(reassembled.parts, reassembled.layout, reassembled.canvas);
    expect(rig.parts.length).toBe(10);
    expect(rig.deformers.some((d) => d.type === 'mouthVariant' && d.kind === 'open')).toBe(true);
  });

  it('supports See-through V3 naming, padToCanvas, and *.psd.json sidecar round-trip', () => {
    const parts: Part[] = [
      { id: 'back_hair', name: 'Back Hair', image: solid(120, 140, [60, 50, 110, 255]), x: 40, y: 20, z: 1, depth: 0.1 },
      { id: 'body', name: 'Body', image: solid(90, 100, [220, 220, 230, 255]), x: 55, y: 120, z: 4, depth: 0.3 },
      { id: 'arm_l', name: 'Left Arm', image: solid(30, 80, [210, 210, 225, 255]), x: 20, y: 125, z: 5, depth: 0.35 },
      { id: 'arm_r', name: 'Right Arm', image: solid(30, 80, [210, 210, 225, 255]), x: 150, y: 125, z: 5, depth: 0.35 },
      { id: 'face', name: 'Face', image: solid(70, 80, [255, 224, 205, 255]), x: 65, y: 40, z: 7, depth: 0.5 },
      { id: 'mouth', name: 'Mouth', image: solid(16, 6, [200, 90, 100, 255]), x: 92, y: 100, z: 9, depth: 0.9 },
      { id: 'front_hair', name: 'Front Hair', image: solid(100, 65, [70, 60, 130, 255]), x: 50, y: 20, z: 11, depth: 1.2 },
    ];

    const psd = buildPartsPsd(parts, { width: 200, height: 300 }, { naming: 'seethrough', padToCanvas: true });
    const sidecar = buildSeeThroughSidecar(parts, { width: 200, height: 300 }, { naming: 'seethrough' });

    expect(sidecar.frame_size).toEqual([300, 200]);
    expect(sidecar.parts['back hair'].xyxy).toEqual([40, 20, 160, 160]);
    expect(sidecar.parts['front hair'].depth_median!).toBeLessThan(sidecar.parts['back hair'].depth_median!);

    const doc = readPsd(psd);
    expect(doc.layers.map((l) => l.name)).toEqual([
      'back hair', 'topwear', 'handwear-r', 'handwear-l', 'face', 'mouth', 'front hair',
    ]);
    // padToCanvas places every layer at full canvas dimensions (0, 0, 200, 300)
    expect(doc.layers.every((l) => l.left === 0 && l.top === 0 && l.width === 200 && l.height === 300)).toBe(true);

    const reassembled = assemblePsdLayers(doc, sidecar);
    const byId = new Map(reassembled.parts.map((p) => [p.id, p]));
    expect(byId.get('arm_l')!.x).toBe(20);
    expect(byId.get('arm_r')!.x).toBe(150);
    expect(byId.get('front_hair')!.depth!).toBeGreaterThan(byId.get('back_hair')!.depth!);
  });

  it('round-trips Cubism clipping masks, Multiply/Add blend modes, and folder groups through PSD export & import', () => {
    const parts: Part[] = [
      { id: 'face', name: 'Face', group: 'head', image: solid(80, 90, [255, 224, 205, 255]), x: 60, y: 40, z: 7 },
      { id: 'hair_shadow', name: 'Hair Shadow', group: 'head', clippingId: 'face', blendMode: 'multiply', image: solid(70, 30, [140, 120, 160, 180]), x: 65, y: 40, z: 10.5 },
      { id: 'eye_l_sclera', name: 'Left Sclera', group: 'face', image: solid(20, 14, [255, 255, 255, 255]), x: 72, y: 70, z: 9 },
      { id: 'eye_l_iris', name: 'Left Iris', group: 'face', clippingId: 'eye_l_sclera', image: solid(12, 12, [60, 120, 230, 255]), x: 76, y: 71, z: 9.1 },
      { id: 'eye_l_highlight', name: 'Left Highlight', group: 'face', clippingId: 'eye_l_sclera', blendMode: 'add', image: solid(4, 4, [255, 255, 255, 255]), x: 79, y: 73, z: 9.2 },
      { id: 'front_hair', name: 'Front Hair', group: 'hair', image: solid(100, 60, [70, 60, 130, 255]), x: 50, y: 20, z: 11 },
    ];

    const psd = buildPartsPsd(parts, { width: 200, height: 200 }, { groupFolders: true });
    const doc = readPsd(psd);

    // Clipped hair_shadow was automatically placed immediately after its base target `face` with clipping=true & blendMode='multiply'
    const names = doc.layers.map((l) => l.name);
    expect(names.indexOf('hair_shadow')).toBe(names.indexOf('face') + 1);
    expect(doc.layers.find((l) => l.name === 'hair_shadow')!.clipping).toBe(true);
    expect(doc.layers.find((l) => l.name === 'hair_shadow')!.blendMode).toBe('multiply');
    expect(doc.layers.find((l) => l.name === 'hair_shadow')!.blendKey).toBe('mul ');
    expect(doc.layers.find((l) => l.name === 'eye_l_highlight')!.clipping).toBe(true);
    expect(doc.layers.find((l) => l.name === 'eye_l_highlight')!.blendMode).toBe('add');
    expect(doc.layers.find((l) => l.name === 'eye_l_highlight')!.blendKey).toBe('lddg');
    expect(doc.layers.find((l) => l.name === 'face')!.folder).toBe('head');
    expect(doc.layers.find((l) => l.name === 'front_hair')!.folder).toBe('hair');

    // Lossless re-assembly restores clippingId, blendMode, and parentId
    const reassembled = assemblePsdLayers(doc);
    const byId = new Map(reassembled.parts.map((p) => [p.id, p]));
    expect(byId.get('hair_shadow')!.clippingId).toBe('face');
    expect(byId.get('hair_shadow')!.blendMode).toBe('multiply');
    expect(byId.get('hair_shadow')!.parentId).toBe('head');
    expect(byId.get('eye_l_iris')!.clippingId).toBe('eye_l_sclera');
    expect(byId.get('eye_l_highlight')!.clippingId).toBe('eye_l_sclera');
    expect(byId.get('eye_l_highlight')!.blendMode).toBe('add');
    expect(byId.get('front_hair')!.parentId).toBe('hair');
  });
});
