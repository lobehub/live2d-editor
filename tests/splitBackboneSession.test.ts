import { beforeEach, describe, expect, it, vi } from 'vitest';

const checkBackboneStatusMock = vi.fn();
const runBackboneSplitMock = vi.fn();

vi.mock('../src/platform/index.ts', async (orig) => {
  const actual = await orig<typeof import('../src/platform/index.ts')>();
  return {
    ...actual,
    checkBackboneStatus: (...args: unknown[]) => checkBackboneStatusMock(...args),
  };
});

vi.mock('../src/ui/nbSplit.ts', () => ({
  assembleSplit: vi.fn(async () => ({ entries: [], manifest: { canvas: { height: 100, width: 100 }, format: 'lobehub-live2d-studio/parts@1', parts: [] }, warnings: {} })),
  cropGeomOf: vi.fn(() => undefined),
  detectExtras: vi.fn(async () => []),
  drawLayer: vi.fn(),
  layerDefaultPrompt: (id: string, tier: string) => `${tier}:${id}`,
  prepareSplit: vi.fn(async () => ({})),
  refineSplitCrops: vi.fn(async () => {}),
  runBackboneSplit: (...args: unknown[]) => runBackboneSplitMock(...args),
  startVisionFaceLayout: vi.fn(),
}));

import { NotSignedInError } from '../src/platform/index.ts';
import { SplitSession } from '../src/ui/splitSession.ts';

beforeEach(() => {
  checkBackboneStatusMock.mockReset();
  runBackboneSplitMock.mockReset();
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} });
});

describe('SplitSession hybrid backbone integration', () => {
  it('probes backbone availability on init and reflects provider metadata', async () => {
    checkBackboneStatusMock.mockResolvedValue({ available: true, provider: 'seethrough-v3' });
    const session = new SplitSession(new Blob(['x']), 'hero', { onAssemble: () => {}, onAuthError: () => {} });
    await session.init({ assemble: false });

    const snap = session.getSnapshot();
    expect(snap.phase).toBe('ready');
    expect(snap.backbone.available).toBe(true);
    expect(snap.backbone.provider).toBe('seethrough-v3');
    expect(snap.backbone.status).toBe('idle');
  });

  it('marks backbone unavailable when host returns available=false', async () => {
    checkBackboneStatusMock.mockResolvedValue({ available: false, provider: null });
    const session = new SplitSession(new Blob(['x']), 'hero', { onAssemble: () => {}, onAuthError: () => {} });
    await session.init({ assemble: false });

    expect(session.getSnapshot().backbone.available).toBe(false);
    expect(session.getSnapshot().backbone.status).toBe('unavailable');
  });

  it('runs hybrid backbone split, updates QA and stats, and settles stage model', async () => {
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
    runBackboneSplitMock.mockResolvedValue({
      entries: [],
      manifest: { canvas: { height: 1024, width: 1024 }, format: 'lobehub-live2d-studio/parts@1', name: 'hero', parts: [] },
      provider: 'seethrough-v3',
      qa,
      stats,
      warnings: {},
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
    await session.init({ assemble: false });

    const ok = await session.runBackbone();
    expect(ok).toBe(true);
    expect(assembledCalls).toEqual([[true, true]]);
    expect(started).toBe(1);
    expect(settled).toBe(1);

    const snap = session.getSnapshot();
    expect(snap.backbone.status).toBe('done');
    expect(snap.backbone.stats?.totalPartCount).toBe(38);
    expect(snap.qa?.psnr).toBe(31.2);
  });

  it('falls back cleanly to unavailable when backbone returns null (501)', async () => {
    checkBackboneStatusMock.mockResolvedValue({ available: true, provider: 'seethrough-v3' });
    runBackboneSplitMock.mockResolvedValue(null);
    const onAssemble = vi.fn();

    const session = new SplitSession(new Blob(['x']), 'hero', { onAssemble, onAuthError: () => {} });
    await session.init({ assemble: false });

    const ok = await session.runBackbone();
    expect(ok).toBe(false);
    expect(onAssemble).not.toHaveBeenCalled();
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
  });
});
