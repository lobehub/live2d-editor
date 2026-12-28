import { beforeEach, describe, expect, it, vi } from 'vitest';

const checkBackboneStatusMock = vi.fn();
const analyzeArtworkMock = vi.fn();
const runBackboneSplitMock = vi.fn();
const assembleSplitMock = vi.fn(async (..._args: unknown[]) => ({
  entries: [],
  manifest: { canvas: { height: 100, width: 100 }, format: 'lobehub-live2d-studio/parts@1', parts: [] },
  warnings: {},
}));
const drawLayerMock = vi.fn();
const mergeBackboneOverlaysMock = vi.fn();

vi.mock('../src/platform/index.ts', async (orig) => {
  const actual = await orig<typeof import('../src/platform/index.ts')>();
  return {
    ...actual,
    checkBackboneStatus: (...args: unknown[]) => checkBackboneStatusMock(...args),
  };
});

vi.mock('../src/ui/nbSplit.ts', () => ({
  analyzeArtwork: (...args: unknown[]) => analyzeArtworkMock(...args),
  assembleSplit: (...args: unknown[]) => assembleSplitMock(...args),
  cropGeomOf: vi.fn(() => undefined),
  detectExtras: vi.fn(async () => []),
  drawLayer: (...args: unknown[]) => drawLayerMock(...args),
  layerDefaultPrompt: (id: string, tier: string, _extras?: unknown[], activeUltra?: string[]) =>
    `${tier}:${id}:${activeUltra ? activeUltra.join(',') : 'all'}`,
  mergeBackboneOverlays: (...args: unknown[]) => mergeBackboneOverlaysMock(...args),
  prepareSplit: vi.fn(async () => ({})),
  refineSplitCrops: vi.fn(async () => {}),
  runBackboneSplit: (...args: unknown[]) => runBackboneSplitMock(...args),
  startVisionFaceLayout: vi.fn(),
  syncCtxLayout: vi.fn(async () => {}),
}));

import {
  ANALYZABLE_PART_KEYS,
  defaultSubdivisionForTier,
  fallbackSplitAnalysis,
  parseSplitAnalysis,
  type SplitArtworkAnalysis,
  tierPrompt,
} from '../src/lib/splitPlan.ts';
import { SplitSession } from '../src/ui/splitSession.ts';

function makeVisionAnalysis(): SplitArtworkAnalysis {
  const groups = Object.fromEntries(
    ANALYZABLE_PART_KEYS.map((k) => [
      k,
      k === 'arms' || k === 'headwear' || k === 'cat_ears'
        ? { box: { h: 120, w: 180, x: 300, y: 100 }, present: true }
        : { present: false },
    ]),
  ) as SplitArtworkAnalysis['groups'];
  return {
    extras: [
      {
        box: { h: 160, w: 140, x: 180, y: 520 },
        description: 'small brown leather satchel on the left hip',
        id: 'acc_hard_body_satchel',
        name: 'Satchel',
        nameZh: '斜挎包',
        onHead: false,
        soft: false,
      },
    ],
    groups,
    source: 'vision',
  };
}

beforeEach(() => {
  checkBackboneStatusMock.mockReset();
  analyzeArtworkMock.mockReset();
  runBackboneSplitMock.mockReset();
  assembleSplitMock.mockClear();
  drawLayerMock.mockReset();
  mergeBackboneOverlaysMock.mockReset();
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} });
});

describe('Pre-split artwork analysis and custom skip plan', () => {
  it('parses valid vision analysis JSON and ignores boxes for absent parts', () => {
    const rawGroups = Object.fromEntries(
      ANALYZABLE_PART_KEYS.map((k) => [
        k,
        k === 'headwear'
          ? { box: { h: 140, w: 320, x: 340, y: 40 }, present: true }
          : { box: { h: 50, w: 50, x: 10, y: 10 }, present: false },
      ]),
    );
    const parsed = parseSplitAnalysis({
      extras: [
        {
          box: { h: 80, w: 90, x: 400, y: 300 },
          description: 'round golden glasses',
          name: 'Glasses',
          nameZh: '眼镜',
          onHead: true,
          soft: false,
        },
      ],
      groups: rawGroups,
    });
    expect(parsed).not.toBeNull();
    expect(parsed!.source).toBe('vision');
    expect(parsed!.groups.headwear.present).toBe(true);
    expect(parsed!.groups.headwear.box).toEqual({ h: 140, w: 320, x: 340, y: 40 });
    expect(parsed!.groups.skirt.present).toBe(false);
    expect(parsed!.groups.skirt.box).toBeUndefined();
    expect(parsed!.extras).toHaveLength(1);
    expect(parsed!.extras[0].id).toBe('acc_hard_head_glasses');
    expect(parsed!.extras[0].box).toEqual({ h: 80, w: 90, x: 400, y: 300 });
  });

  it('fallbackSplitAnalysis marks legs and skirt absent on bust-up crops and present on full-body crops', () => {
    const bust = fallbackSplitAnalysis(
      {
        axisX: 500,
        bounds: { h: 520, w: 480, x: 260, y: 80 },
        eyeL: { h: 40, w: 50, x: 410, y: 240 },
        eyeR: { h: 40, w: 50, x: 540, y: 240 },
        face: { h: 240, w: 220, x: 390, y: 160 },
        mouth: { h: 20, w: 40, x: 480, y: 340 },
        neckY: 400,
      },
      1000,
      1000,
    );
    expect(bust.source).toBe('heuristic');
    expect(bust.groups.legs.present).toBe(false);
    expect(bust.groups.skirt.present).toBe(false);

    const full = fallbackSplitAnalysis(
      {
        axisX: 500,
        bounds: { h: 920, w: 460, x: 270, y: 40 },
        eyeL: { h: 30, w: 40, x: 420, y: 170 },
        eyeR: { h: 30, w: 40, x: 540, y: 170 },
        face: { h: 180, w: 170, x: 415, y: 100 },
        mouth: { h: 16, w: 30, x: 485, y: 240 },
        neckY: 280,
      },
      1000,
      1000,
    );
    expect(full.groups.legs.present).toBe(true);
    expect(full.groups.skirt.present).toBe(true);
    expect(full.groups.arms.present).toBe(true);
  });

  it('scales Stage 2 subdivision defaults by tier and keeps non-artwork FX off', () => {
    expect(defaultSubdivisionForTier('standard')).toEqual({
      arms: false,
      eyes: false,
      fineHair: false,
      legs: false,
      mouth: false,
      residual: true,
      skirt: false,
    });
    expect(defaultSubdivisionForTier('fine')).toEqual({
      arms: false,
      eyes: true,
      fineHair: true,
      legs: false,
      mouth: true,
      residual: true,
      skirt: false,
    });
    expect(defaultSubdivisionForTier('ultra')).toEqual({
      arms: true,
      eyes: true,
      fineHair: true,
      legs: true,
      mouth: true,
      residual: true,
      skirt: true,
    });
    expect(defaultSubdivisionForTier('ultra_plus')).toEqual({
      arms: true,
      eyes: true,
      fineHair: true,
      legs: true,
      mouth: true,
      residual: true,
      skirt: true,
    });
  });

  it('tierPrompt keeps skipped ultra parts inside body and front_hair prompts so nothing goes missing', () => {
    const bodyAll = tierPrompt('body', 'ultra', [], ['skirt', 'leg_l', 'leg_r', 'chest_bow'])!;
    expect(bodyAll).toContain('the skirt');
    expect(bodyAll).toContain('legs, socks and shoes');

    const bodySkippedSkirt = tierPrompt('body', 'ultra', [], ['chest_bow'])!;
    expect(bodySkippedSkirt).not.toContain('the skirt');
    expect(bodySkippedSkirt).not.toContain('legs, socks and shoes');
    expect(bodySkippedSkirt).toContain('bow, brooch or necklace');

    const hairSkippedHeadwear = tierPrompt('front_hair', 'ultra', [], ['hair_ornament'])!;
    expect(hairSkippedHeadwear).not.toContain('any hat, cap');
    expect(hairSkippedHeadwear).toContain('hair clips');
  });

  it('caches SplitSession.analyze() across repeated calls and honors skipped parts & expressions in backbone mode', async () => {
    checkBackboneStatusMock.mockResolvedValue({ available: true, provider: 'seethrough-v3' });
    analyzeArtworkMock.mockResolvedValue(makeVisionAnalysis());
    runBackboneSplitMock.mockResolvedValue({
      entries: [],
      manifest: { canvas: { height: 1024, width: 1024 }, format: 'lobehub-live2d-studio/parts@1', name: 'hero', parts: [] },
      provider: 'seethrough-v3',
      stats: {
        backbonePartCount: 18,
        dagChanged: [],
        proceduralParts: [],
        residualAccessoryParts: [],
        restoredPixels: 0,
        subdividedHairParts: [],
        totalPartCount: 18,
      },
      warnings: {},
    });
    drawLayerMock.mockImplementation(async (_ctx, id: string) => ({ name: `${id}.png` }) as unknown as File);
    mergeBackboneOverlaysMock.mockImplementation(async (_ctx, base) => base);

    const session = new SplitSession(new Blob(['x']), 'hero', { onAssemble: () => {}, onAuthError: () => {} });
    await session.init({ assemble: false });

    const a1 = await session.analyze();
    const a2 = await session.analyze();
    expect(a1).toBe(a2);
    expect(analyzeArtworkMock).toHaveBeenCalledTimes(1);

    await session.start('backbone', 'ultra', {
      plan: {
        enabledExpressions: ['eyes_closed', 'mouth_open'],
        enabledExtraIds: [],
        skippedLayerIds: ['skirt', 'leg_l', 'leg_r'],
        subdivisions: { arms: false, eyes: true, fineHair: true, mouth: true, residual: true },
      },
    });
    await new Promise((r) => setTimeout(r, 20));

    // Backbone received exact skipParts & subdivisions
    expect(runBackboneSplitMock).toHaveBeenCalledTimes(1);
    const planArg = runBackboneSplitMock.mock.calls[0][4];
    expect([...planArg.skipParts]).toEqual(['skirt', 'leg_l', 'leg_r']);
    expect(planArg.subdivisions.arms).toBe(false);

    // Only the 2 user-checked expression closeups were drawn (not all 9 ultra expressions)
    const drawnExprs = drawLayerMock.mock.calls.map((c) => c[1]).sort();
    expect(drawnExprs).toEqual(['eyes_closed', 'mouth_open']);
  });

  it('skips unchecked layers, extras, and expressions in Nano Banana layer-by-layer mode', async () => {
    checkBackboneStatusMock.mockResolvedValue({ available: false, provider: null });
    analyzeArtworkMock.mockResolvedValue(makeVisionAnalysis());
    drawLayerMock.mockImplementation(async (_ctx, id: string) => ({ name: `${id}.png` }) as unknown as File);

    const session = new SplitSession(new Blob(['x']), 'hero', { onAssemble: () => {}, onAuthError: () => {} });
    await session.init({ assemble: false });
    await session.analyze();

    await session.start('layers', 'ultra', {
      plan: {
        enabledExpressions: ['eyes_closed'],
        enabledExtraIds: [], // skipped detected satchel
        skippedLayerIds: ['skirt', 'leg_l', 'leg_r', 'waist_ornament'],
        subdivisions: { arms: false, eyes: true, fineHair: false, mouth: true, residual: false },
      },
    });

    const ids = session.getSnapshot().ids;
    expect(ids).not.toContain('skirt');
    expect(ids).not.toContain('leg_l');
    expect(ids).not.toContain('leg_r');
    expect(ids).not.toContain('waist_ornament');
    expect(ids).not.toContain('acc_hard_body_satchel');
    expect(ids).toContain('eyes_closed');
    expect(ids).not.toContain('eyes_starry');
    expect(ids).not.toContain('mouth_o');
  });
});
