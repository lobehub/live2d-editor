import { describe, expect, it } from 'vitest';
import {
  applyCommercialStage2,
  buildPartsZip,
  buildRig,
  CLOSEUPS,
  deriveProceduralLayers,
  extendLegUnderSkirt,
  LAYERS,
  makeManifest,
  PARAMS,
  planLayerBatches,
  readZip,
  separateBackSkirt,
  TIERS,
  trimTransparent,
  type Layout,
  type Part,
} from '../src/index.ts';

function solidPart(id: string, x: number, y: number, w: number, h: number, z: number): Part {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 220;
    data[i + 1] = 180;
    data[i + 2] = 190;
    data[i + 3] = 255;
  }
  return { group: 'head', id, image: { data, height: h, width: w }, name: id, x, y, z };
}

describe('package root exports for headless / Agent skill pipelines', () => {
  it('exposes split plans, Stage 2 commercial pipeline, rig builder, and ZIP packer', () => {
    expect(TIERS.map((t) => t.id)).toContain('ultra_plus');
    expect(Object.keys(LAYERS).length).toBeGreaterThan(10);
    expect(Object.keys(CLOSEUPS).length).toBeGreaterThan(10);
    expect(PARAMS.length).toBeGreaterThan(20);
    expect(typeof planLayerBatches).toBe('function');
    expect(typeof applyCommercialStage2).toBe('function');
    expect(typeof deriveProceduralLayers).toBe('function');
    expect(typeof extendLegUnderSkirt).toBe('function');
    expect(typeof separateBackSkirt).toBe('function');
    expect(typeof trimTransparent).toBe('function');
  });

  it('builds a valid rig and round-trips manifest + parts through buildPartsZip / readZip', () => {
    const canvas = { height: 256, width: 256 };
    const parts: Part[] = [
      solidPart('face', 88, 40, 80, 96, 7),
      solidPart('eye_l_sclera', 102, 74, 18, 12, 9),
      solidPart('eye_r_sclera', 136, 74, 18, 12, 9),
      solidPart('mouth_lip', 118, 110, 20, 8, 9.4),
    ];
    const layout: Layout = {
      axisX: 128,
      bounds: { h: 96, w: 80, x: 88, y: 40 },
      eyeL: { h: 12, w: 18, x: 102, y: 74 },
      eyeR: { h: 12, w: 18, x: 136, y: 74 },
      face: { h: 96, w: 80, x: 88, y: 40 },
      mouth: { h: 8, w: 20, x: 118, y: 110 },
      neckY: 136,
    };

    const rig = buildRig(parts, layout, canvas);
    expect(rig.parameters.length).toBe(PARAMS.length);
    expect(rig.parts.length).toBe(parts.length);

    const manifest = makeManifest(parts, canvas, layout);
    manifest.name = 'Export Smoke Test';

    const dummyPng = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const pngs: Record<string, Uint8Array> = {};
    for (const p of parts) pngs[p.id] = dummyPng;

    const zipBytes = buildPartsZip(pngs, manifest, rig);
    const parsed = readZip(zipBytes);
    expect(parsed.manifest?.name).toBe('Export Smoke Test');
    expect(parsed.manifest?.parts.map((p) => p.id)).toEqual(parts.map((p) => p.id));
    expect(parsed.pngs.length).toBe(parts.length);
  });
});
