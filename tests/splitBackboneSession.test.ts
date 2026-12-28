import { beforeEach, describe, expect, it, vi } from 'vitest';

const checkBackboneStatusMock = vi.fn();
const runBackboneSplitMock = vi.fn();
const assembleSplitMock = vi.fn(async (..._args: unknown[]) => ({
  entries: [],
  manifest: { canvas: { height: 100, width: 100 }, format: 'lobehub-live2d-studio/parts@1', parts: [] },
  warnings: {},
}));
const drawLayerMock = vi.fn();
const mergeBackboneOverlaysMock = vi.fn();
const syncCtxLayoutMock = vi.fn(async (..._args: unknown[]) => {});

vi.mock('../src/platform/index.ts', async (orig) => {
  const actual = await orig<typeof import('../src/platform/index.ts')>();
  return {
    ...actual,
    checkBackboneStatus: (...args: unknown[]) => checkBackboneStatusMock(...args),
  };
});

vi.mock('../src/ui/nbSplit.ts', () => ({
  assembleSplit: (...args: unknown[]) => assembleSplitMock(...args),
  cropGeomOf: vi.fn(() => undefined),
  detectExtras: vi.fn(async () => []),
  drawLayer: (...args: unknown[]) => drawLayerMock(...args),
  layerDefaultPrompt: (id: string, tier: string) => `${tier}:${id}`,
  mergeBackboneOverlays: (...args: unknown[]) => mergeBackboneOverlaysMock(...args),
  prepareSplit: vi.fn(async () => ({})),
  refineSplitCrops: vi.fn(async () => {}),
  runBackboneSplit: (...args: unknown[]) => runBackboneSplitMock(...args),
  startVisionFaceLayout: vi.fn(),
  syncCtxLayout: (...args: unknown[]) => syncCtxLayoutMock(...args),
}));

import { BACKBONE_EXPRESSION_IDS, backboneBaseCredits, backboneRedrawIdOf, backboneTierCredits, backboneTierExpressions, resolveBackbonePriceUsd } from '../src/lib/splitPlan.ts';
import { NotSignedInError } from '../src/platform/index.ts';
import { SplitSession } from '../src/ui/splitSession.ts';

beforeEach(() => {
  checkBackboneStatusMock.mockReset();
  runBackboneSplitMock.mockReset();
  assembleSplitMock.mockClear();
  drawLayerMock.mockReset();
  mergeBackboneOverlaysMock.mockReset();
  syncCtxLayoutMock.mockClear();
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} });
});

describe('SplitSession hybrid backbone integration', () => {
  it('probes backbone availability on init, defaults to backbone mode, and reflects provider and pricing metadata', async () => {
    checkBackboneStatusMock.mockResolvedValue({
      available: true,
      pricing: { '1024': 0.15, '1280': 0.25 },
      provider: 'seethrough-v3',
    });
    const session = new SplitSession(new Blob(['x']), 'hero', { onAssemble: () => {}, onAuthError: () => {} });
    await session.init({ assemble: false });

    const snap = session.getSnapshot();
    expect(snap.phase).toBe('ready');
    expect(snap.mode).toBe('backbone');
    expect(snap.backbone.available).toBe(true);
    expect(snap.backbone.provider).toBe('seethrough-v3');
    expect(snap.backbone.pricing).toEqual({ '1024': 0.15, '1280': 0.25 });
    expect(snap.backbone.unitPriceUsd).toBe(0.15);
    expect(snap.backbone.status).toBe('idle');
    expect(snap.backbone.stage).toBe('idle');
  });

  it('computes combined backbone + expression credits for all See-through tiers when host returns pricing', () => {
    const imgPricing = { units: [{ name: 'imageGeneration', rate: 0.044, strategy: 'fixed', unit: 'image' }] };
    const bbUsd = resolveBackbonePriceUsd({ '1024': 0.15, '1280': 0.25 });
    expect(bbUsd).toBe(0.15);
    expect(backboneBaseCredits(bbUsd)).toBe(150_000);
    // Basic tier includes $0.15 backbone pass even if image pricing is absent
    expect(backboneTierCredits('standard', null, bbUsd)).toBe(150_000);
    expect(backboneTierCredits('standard', imgPricing, bbUsd)).toBe(150_000);
    // Standard tier: $0.15 backbone + 4 x $0.044 expressions = $0.326
    expect(backboneTierCredits('fine', imgPricing, bbUsd)).toBe(326_000);
    // Fine tier: $0.15 backbone + 9 x $0.044 expressions = $0.546
    expect(backboneTierCredits('ultra', imgPricing, bbUsd)).toBe(546_000);
  });

  it('marks backbone unavailable and keeps layers mode when host returns available=false', async () => {
    checkBackboneStatusMock.mockResolvedValue({ available: false, provider: null });
    const session = new SplitSession(new Blob(['x']), 'hero', { onAssemble: () => {}, onAuthError: () => {} });
    await session.init({ assemble: false });

    expect(session.getSnapshot().mode).toBe('layers');
    expect(session.getSnapshot().backbone.available).toBe(false);
    expect(session.getSnapshot().backbone.status).toBe('unavailable');
  });

  it('tracks real-time backbone stages, caches layers, syncs layout, and settles stage model', async () => {
    checkBackboneStatusMock.mockResolvedValue({ available: true, provider: 'seethrough-v3' });
    const stats = {
      backbonePartCount: 21,
      dagChanged: ['front_hair'],
      proceduralParts: ['hair_shadow_on_face', 'eye_l_highlight'],
      residualAccessoryParts: ['acc_soft_head_ribbon'],
      restoredPixels: 42000,
      subdividedHairParts: ['hair_side_l', 'hair_side_r'],
      totalPartCount: 38,
    };
    const qa = {
      fgIoU: 0.99,
      flaggedLayers: [],
      holeRatio: 0.01,
      meanL1: 5.4,
      overflowRatio: 0.01,
      passed: true,
      perLayer: {},
      psnr: 31.2,
    };
    const layout = {
      axisX: 512,
      bounds: { h: 900, w: 600, x: 200, y: 60 },
      eyeL: { h: 40, w: 50, x: 430, y: 240 },
      eyeR: { h: 40, w: 50, x: 540, y: 240 },
      face: { h: 200, w: 180, x: 420, y: 150 },
      mouth: { h: 20, w: 40, x: 492, y: 310 },
      neckY: 360,
    };
    const observedStages: string[] = [];
    let observedStartedAt: number | null = null;
    runBackboneSplitMock.mockImplementation(async (_ctx, _name, _signal, onStatus?: (s: string) => void) => {
      onStatus?.('uploading');
      onStatus?.('queued');
      onStatus?.('running');
      onStatus?.('downloading');
      onStatus?.('assembling');
      return {
        entries: [],
        manifest: {
          canvas: { height: 1024, width: 1024 },
          format: 'lobehub-live2d-studio/parts@1',
          layout,
          name: 'hero',
          parts: [
            { file: 'front_hair.png', group: 'hair', id: 'front_hair', name: 'Front Hair', nameZh: '前发', x: 0, y: 0, z: 11 },
            { file: 'brow_l.png', group: 'face', id: 'brow_l', name: 'Left Brow', nameZh: '左眉', x: 0, y: 0, z: 9.6 },
            { file: 'eye_l_iris.png', group: 'face', id: 'eye_l_iris', name: 'Left Iris', nameZh: '左眼虹膜', x: 0, y: 0, z: 9.1 },
            { file: 'acc_res_1.png', group: 'accessory', id: 'acc_res_1', name: 'Accessory 1', nameZh: '配饰 1', x: 0, y: 0, z: 12 },
          ],
        },
        provider: 'seethrough-v3',
        qa,
        stats,
        warnings: {},
      };
    });

    const assembledCalls: [boolean, boolean][] = [];
    let started = 0;
    let settled = 0;
    const session = new SplitSession(new Blob(['x']), 'hero', {
      onAssemble: (_split, first, hasDrawn) => assembledCalls.push([first, hasDrawn]),
      onAuthError: () => {},
      onSettle: () => { settled++; },
      onStart: () => { started++; },
    });
    session.subscribe(() => {
      const s = session.getSnapshot().backbone;
      if (s.status === 'running' && s.startedAt !== null) observedStartedAt = s.startedAt;
      if (observedStages.at(-1) !== s.stage) observedStages.push(s.stage);
    });
    await session.init({ assemble: false });

    const ok = await session.runBackbone();
    expect(ok).toBe(true);
    expect(assembledCalls).toEqual([[true, true]]);
    expect(started).toBe(1);
    expect(settled).toBe(1);
    expect(syncCtxLayoutMock).toHaveBeenCalledTimes(1);
    expect(observedStartedAt).toBeTypeOf('number');
    expect(observedStages).toEqual(['idle', 'uploading', 'queued', 'running', 'downloading', 'assembling', 'done']);

    const snap = session.getSnapshot();
    expect(snap.backbone.status).toBe('done');
    expect(snap.backbone.stage).toBe('done');
    expect(snap.backbone.startedAt).toBeNull();
    expect(snap.backbone.stats?.totalPartCount).toBe(38);
    expect(snap.qa?.psnr).toBe(31.2);
    expect(snap.backbone.layers.map((l) => [l.id, l.redrawId])).toEqual([
      ['front_hair', 'front_hair'],
      ['brow_l', 'brow'],
      ['eye_l_iris', 'eye_iris'],
      ['acc_res_1', null],
    ]);
  });

  it('preserves cached backbone stage across mode/tier browsing and restores losslessly without re-billing', async () => {
    checkBackboneStatusMock.mockResolvedValue({ available: true, provider: 'seethrough-v3' });
    const baseSplit = {
      entries: [],
      manifest: {
        canvas: { height: 1024, width: 1024 },
        format: 'lobehub-live2d-studio/parts@1',
        name: 'hero',
        parts: [{ file: 'front_hair.png', group: 'hair', id: 'front_hair', name: 'Front Hair', nameZh: '前发', x: 0, y: 0, z: 11 }],
      },
      provider: 'seethrough-v3',
      stats: {
        backbonePartCount: 1,
        dagChanged: [],
        proceduralParts: [],
        residualAccessoryParts: [],
        restoredPixels: 0,
        subdividedHairParts: [],
        totalPartCount: 1,
      },
      warnings: {},
    };
    runBackboneSplitMock.mockResolvedValue(baseSplit);

    const onAssemble = vi.fn();
    const session = new SplitSession(new Blob(['x']), 'hero', { onAssemble, onAuthError: () => {} });
    await session.init({ assemble: false });
    await session.runBackbone();
    expect(onAssemble).toHaveBeenCalledTimes(1);

    // Switching to legacy layers mode and clicking tiers must NOT overwrite the cached backbone stage
    session.setMode('layers');
    session.setTier('fine');
    await new Promise((r) => setTimeout(r, 0));
    expect(assembleSplitMock).not.toHaveBeenCalled();
    expect(onAssemble).toHaveBeenCalledTimes(1);

    // Switching back to backbone mode restores the cached rig immediately with zero extra backbone calls
    session.setMode('backbone');
    await new Promise((r) => setTimeout(r, 0));
    expect(runBackboneSplitMock).toHaveBeenCalledTimes(1);
    expect(onAssemble).toHaveBeenCalledTimes(2);
    expect(onAssemble).toHaveBeenLastCalledWith(baseSplit, false, true);
  });

  it('merges Nano Banana expression add-ons and single-layer redraws onto the cached backbone rig', async () => {
    checkBackboneStatusMock.mockResolvedValue({ available: true, provider: 'seethrough-v3' });
    const baseSplit = {
      entries: [],
      manifest: {
        canvas: { height: 1024, width: 1024 },
        format: 'lobehub-live2d-studio/parts@1',
        name: 'hero',
        parts: [
          { file: 'front_hair.png', group: 'hair', id: 'front_hair', name: 'Front Hair', nameZh: '前发', x: 0, y: 0, z: 11 },
          { file: 'body.png', group: 'body', id: 'body', name: 'Body', nameZh: '身体', x: 0, y: 0, z: 3 },
        ],
      },
      provider: 'seethrough-v3',
      stats: {
        backbonePartCount: 2,
        dagChanged: [],
        proceduralParts: [],
        residualAccessoryParts: [],
        restoredPixels: 0,
        subdividedHairParts: [],
        totalPartCount: 2,
      },
      warnings: {},
    };
    runBackboneSplitMock.mockResolvedValue(baseSplit);
    drawLayerMock.mockImplementation(async (_ctx, id: string) => ({ name: `${id}.png` }) as unknown as File);
    mergeBackboneOverlaysMock.mockImplementation(async (_ctx, base, overlays: Map<string, unknown>) => ({
      ...base,
      stats: { ...base.stats, totalPartCount: base.stats.totalPartCount + overlays.size },
      warnings: {},
    }));

    const onAssemble = vi.fn();
    const session = new SplitSession(new Blob(['x']), 'hero', { onAssemble, onAuthError: () => {} });
    await session.init({ assemble: false });
    await session.runBackbone();

    session.runExpressions(['eyes_closed']);
    session.regenerate('front_hair');
    await new Promise((r) => setTimeout(r, 20));

    expect(assembleSplitMock).not.toHaveBeenCalled();
    expect(mergeBackboneOverlaysMock).toHaveBeenCalled();
    const lastOverlayKeys = [...(mergeBackboneOverlaysMock.mock.calls.at(-1)![2] as Map<string, unknown>).keys()].sort();
    expect(lastOverlayKeys).toEqual(['eyes_closed', 'front_hair']);

    const snap = session.getSnapshot();
    expect(snap.expressionLayers.find((e) => e.id === 'eyes_closed')?.status).toBe('done');
    expect(snap.backbone.layers.find((l) => l.id === 'front_hair')?.overridden).toBe(true);
    expect(snap.backbone.layers.find((l) => l.id === 'body')?.overridden).toBe(false);
  });

  it('falls back cleanly to unavailable and layers mode when backbone returns null (501)', async () => {
    checkBackboneStatusMock.mockResolvedValue({ available: true, provider: 'seethrough-v3' });
    runBackboneSplitMock.mockResolvedValue(null);
    const onAssemble = vi.fn();

    const session = new SplitSession(new Blob(['x']), 'hero', { onAssemble, onAuthError: () => {} });
    await session.init({ assemble: false });

    const ok = await session.runBackbone();
    expect(ok).toBe(false);
    expect(onAssemble).not.toHaveBeenCalled();
    expect(session.getSnapshot().mode).toBe('layers');
    expect(session.getSnapshot().backbone.available).toBe(false);
    expect(session.getSnapshot().backbone.status).toBe('unavailable');
  });

  it('calls onAuthError when backbone returns NotSignedInError', async () => {
    checkBackboneStatusMock.mockResolvedValue({ available: true, provider: 'seethrough-v3' });
    runBackboneSplitMock.mockRejectedValue(new NotSignedInError());
    const onAuthError = vi.fn();

    const session = new SplitSession(new Blob(['x']), 'hero', { onAssemble: () => {}, onAuthError });
    await session.init({ assemble: false });

    const ok = await session.runBackbone();
    expect(ok).toBe(false);
    expect(onAuthError).toHaveBeenCalledTimes(1);
    expect(session.getSnapshot().backbone.status).toBe('error');
    expect(session.getSnapshot().backbone.stage).toBe('error');
  });

  it('maps backbone part IDs to redrawable Nano Banana layer IDs accurately', () => {
    expect(backboneRedrawIdOf('front_hair')).toBe('front_hair');
    expect(backboneRedrawIdOf('brow_l')).toBe('brow');
    expect(backboneRedrawIdOf('brow_r')).toBe('brow');
    expect(backboneRedrawIdOf('eye_l_sclera')).toBe('eye_sclera');
    expect(backboneRedrawIdOf('eye_r_highlight')).toBe('eye_highlight');
    expect(backboneRedrawIdOf('nose')).toBe('nose_shadow');
    expect(backboneRedrawIdOf('blush')).toBe('blush');
    expect(backboneRedrawIdOf('acc_res_1')).toBeNull();
    expect(backboneRedrawIdOf('hair_shadow_on_face')).toBeNull();
  });

  it('defines See-through tier expressions and credits for Basic / Standard / Fine', () => {
    expect(backboneTierExpressions('standard')).toEqual([]);
    expect(backboneTierExpressions('fine')).toEqual(['eyes_closed', 'eyes_smile', 'mouth_open', 'mouth_smile']);
    expect(backboneTierExpressions('ultra')).toEqual(BACKBONE_EXPRESSION_IDS);

    const pricing = {
      units: [
        { name: 'imageInput', rate: 0.01, strategy: 'fixed', unit: 'image' },
        { name: 'imageGeneration', rate: 0.02, strategy: 'fixed', unit: 'image' },
      ],
    } as never;
    expect(backboneTierCredits('standard', pricing)).toBe(0);
    expect(backboneTierCredits('fine', pricing)).toBeGreaterThan(0);
    expect(backboneTierCredits('ultra', pricing)!).toBeGreaterThan(backboneTierCredits('fine', pricing)!);
  });

  it('keeps stage untouched during pre-start wizard browsing and chains tier expressions on start()', async () => {
    checkBackboneStatusMock.mockResolvedValue({ available: true, provider: 'seethrough-v3' });
    const baseSplit = {
      entries: [],
      manifest: {
        canvas: { height: 1024, width: 1024 },
        format: 'lobehub-live2d-studio/parts@1',
        name: 'hero',
        parts: [{ file: 'front_hair.png', group: 'hair', id: 'front_hair', name: 'Front Hair', nameZh: '前发', x: 0, y: 0, z: 11 }],
      },
      provider: 'seethrough-v3',
      stats: {
        backbonePartCount: 1,
        dagChanged: [],
        proceduralParts: [],
        residualAccessoryParts: [],
        restoredPixels: 0,
        subdividedHairParts: [],
        totalPartCount: 1,
      },
      warnings: {},
    };
    runBackboneSplitMock.mockResolvedValue(baseSplit);
    drawLayerMock.mockImplementation(async (_ctx, id: string) => ({ name: `${id}.png` }) as unknown as File);
    mergeBackboneOverlaysMock.mockImplementation(async (_ctx, base, overlays: Map<string, unknown>) => ({
      ...base,
      stats: { ...base.stats, totalPartCount: base.stats.totalPartCount + overlays.size },
      warnings: {},
    }));

    const onAssemble = vi.fn();
    const session = new SplitSession(new Blob(['x']), 'hero', { onAssemble, onAuthError: () => {} });
    await session.init({ assemble: false });

    // Pre-start browsing in the wizard must never clobber the current stage
    expect(session.getSnapshot().started).toBe(false);
    session.setMode('layers');
    session.setTier('ultra');
    await new Promise((r) => setTimeout(r, 0));
    expect(assembleSplitMock).not.toHaveBeenCalled();
    expect(onAssemble).not.toHaveBeenCalled();

    // Starting See-through at Standard (fine) tier puts the new character preview on stage immediately,
    // then swaps in the GPU backbone result and chains the 4 core expressions.
    let releaseBackbone!: () => void;
    const backboneGate = new Promise<void>((resolve) => { releaseBackbone = resolve; });
    runBackboneSplitMock.mockImplementationOnce(async () => {
      await backboneGate;
      return baseSplit;
    });
    const onStart = vi.fn();
    const gated = new SplitSession(new Blob(['x']), 'hero', { onAssemble, onAuthError: () => {}, onStart });
    await gated.init({ assemble: false });
    const startPromise = gated.start('backbone', 'fine');
    await new Promise((r) => setTimeout(r, 10));

    // Before GPU finishes, stage MUST already switch to the new character preview and notify onStart
    expect(assembleSplitMock).toHaveBeenCalledTimes(1);
    expect(onAssemble).toHaveBeenCalledTimes(1);
    expect(onAssemble.mock.calls[0][1]).toBe(true);
    expect(onAssemble.mock.calls[0][2]).toBe(false);
    expect(onStart).toHaveBeenCalledTimes(1);

    releaseBackbone();
    const ok = await startPromise;
    expect(ok).toBe(true);
    await new Promise((r) => setTimeout(r, 30));

    const snap = gated.getSnapshot();
    expect(snap.started).toBe(true);
    expect(snap.mode).toBe('backbone');
    expect(snap.backbone.tierId).toBe('fine');
    const drawnIds = drawLayerMock.mock.calls.map((c) => c[1]).sort();
    expect(drawnIds).toEqual(['eyes_closed', 'eyes_smile', 'mouth_open', 'mouth_smile']);
    // Second assembly is the GPU backbone result updating the preview in-place (first=false, hasDrawn=true)
    expect(onAssemble.mock.calls[1]).toEqual([baseSplit, false, true]);

    // When re-splitting an existing look (`previewFirst: false`), skip local preview so the existing look stays until GPU finishes
    assembleSplitMock.mockClear();
    onAssemble.mockClear();
    runBackboneSplitMock.mockResolvedValueOnce(baseSplit);
    const okReplace = await session.start('backbone', 'standard', { previewFirst: false });
    expect(okReplace).toBe(true);
    expect(assembleSplitMock).not.toHaveBeenCalled();
    expect(onAssemble).toHaveBeenCalledWith(baseSplit, true, true);
  });

  it('starts Nano Banana layer-by-layer split cleanly via start("layers", tier)', async () => {
    checkBackboneStatusMock.mockResolvedValue({ available: true, provider: 'seethrough-v3' });
    drawLayerMock.mockImplementation(async (_ctx, id: string) => ({ name: `${id}.png` }) as unknown as File);

    const onAssemble = vi.fn();
    const session = new SplitSession(new Blob(['x']), 'hero', { onAssemble, onAuthError: () => {} });
    await session.init({ assemble: false });

    const ok = await session.start('layers', 'standard');
    expect(ok).toBe(true);
    await new Promise((r) => setTimeout(r, 40));

    const snap = session.getSnapshot();
    expect(snap.started).toBe(true);
    expect(snap.mode).toBe('layers');
    expect(snap.tierId).toBe('standard');
    expect(runBackboneSplitMock).not.toHaveBeenCalled();
    expect(drawLayerMock).toHaveBeenCalledTimes(9);
    expect(assembleSplitMock).toHaveBeenCalled();
  });

  it('executes QA-driven targeted AI redraws with idempotent diagnostic prompt addenda', async () => {
    checkBackboneStatusMock.mockResolvedValue({ available: false, provider: null });
    drawLayerMock.mockImplementation(async (_ctx, id: string) => ({ name: `${id}.png` }) as unknown as File);

    const session = new SplitSession(new Blob(['x']), 'hero', { onAssemble: () => {}, onAuthError: () => {} });
    await session.init({ assemble: false });

    const addendum = 'QA SEAM FIX: Extend the upper neck smoothly 15–20% higher behind the chin.';
    const queued = session.repairTargeted([
      {
        issueCodes: ['neck_seam_gap'],
        layerId: 'body',
        partIds: ['body'],
        promptAddendum: addendum,
        severity: 'warn',
      },
      {
        issueCodes: ['missing_facial_parts'],
        layerId: 'brow',
        partIds: ['brow_l', 'brow_r'],
        promptAddendum: 'QA FACIAL FIX: Extract brows cleanly.',
        severity: 'warn',
      },
    ]);

    expect(queued).toEqual(['body', 'brow']);
    await new Promise((r) => setTimeout(r, 40));

    expect(drawLayerMock).toHaveBeenCalledTimes(2);
    const bodyCall = drawLayerMock.mock.calls.find((c) => c[1] === 'body');
    const browCall = drawLayerMock.mock.calls.find((c) => c[1] === 'brow');
    expect(bodyCall?.[2]).toContain(addendum);
    expect(browCall?.[2]).toContain('QA FACIAL FIX');

    // Calling repairTargeted again with the same plan must not duplicate the prompt addendum
    drawLayerMock.mockClear();
    session.repairTargeted([
      {
        issueCodes: ['neck_seam_gap'],
        layerId: 'body',
        partIds: ['body'],
        promptAddendum: addendum,
        severity: 'warn',
      },
    ]);
    await new Promise((r) => setTimeout(r, 40));
    const secondPrompt = drawLayerMock.mock.calls[0]?.[2] as string;
    expect(secondPrompt.split(addendum).length - 1).toBe(1);
  });
});
