import { beforeEach, describe, expect, it, vi } from 'vitest';

const assembled: string[][] = [];
const cacheSizes: number[] = [];
const drawLayerMock = vi.fn();
let recoveredLayersImpl: ((done: Map<string, unknown>) => Record<string, { data: Uint8ClampedArray; height: number; width: number }> | undefined) | null = null;

vi.mock('../src/ui/nbSplit.ts', () => ({
  assembleSplit: vi.fn(async (_ctx: unknown, _name: string, _ids: string[], done: Map<string, unknown>, cache: Map<string, unknown>) => {
    cacheSizes.push(cache.size);
    cache.set('cached-entry', { parts: [] });
    assembled.push([...done.keys()].sort());
    const recoveredLayers = recoveredLayersImpl ? recoveredLayersImpl(done) : undefined;
    return { ...(recoveredLayers ? { recoveredLayers } : {}), warnings: {} };
  }),
  cropGeomOf: vi.fn(() => undefined),
  detectExtras: vi.fn(async () => []),
  drawLayer: (...args: unknown[]) => drawLayerMock(...args),
  layerDefaultPrompt: (id: string, tier: string) => `${tier}:${id}`,
  prepareSplit: vi.fn(async () => ({})),
  refineSplitCrops: vi.fn(async () => {}),
  startVisionFaceLayout: vi.fn(),
}));

import { SplitSession } from '../src/ui/splitSession.ts';

const file = (id: string) => ({ id, name: `${id}.png` }) as unknown as File;
const layers = (...ids: string[]) => new Map(ids.map((id) => [id as never, file(id)]));

beforeEach(() => {
  assembled.length = 0;
  cacheSizes.length = 0;
  drawLayerMock.mockReset();
  recoveredLayersImpl = null;
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} });
});

/** The ultra tier redraws the body and front hair without the skirt, legs and hat, so the other tiers' versions of them must not be mixed in. */
describe('the body and front hair of the ultra tier and of the lower tiers are kept apart', () => {
  const open = async (tierId: string, ...ids: string[]) => {
    const session = new SplitSession(new Blob(['x']), 'work', { onAssemble: () => {}, onAuthError: () => {} });
    await session.init({ assemble: false });
    await session.restore(layers(...ids), { assemble: false, tierId });
    return session;
  };
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it('leaves the standard body and front hair out when going up to ultra, and brings them back', async () => {
    const session = await open('standard', 'back_hair', 'front_hair', 'body', 'arm_l', 'arm_r');
    session.setTier('ultra');
    await flush();
    const up = assembled.at(-1)!;
    expect(up).toContain('back_hair');
    expect(up).not.toContain('body');
    expect(up).not.toContain('front_hair');
    session.setTier('standard');
    await flush();
    expect(assembled.at(-1)).toContain('body');
  });
});

/** Going down from a split drawn at a higher tier showed a body without its skirt and legs and a front hair without its hat. */
describe('a split cannot go down a tier once the higher one is drawn', () => {
  it('stays at the ultra tier', async () => {
    const session = new SplitSession(new Blob(['x']), 'work', { onAssemble: () => {}, onAuthError: () => {} });
    await session.init({ assemble: false });
    await session.restore(layers('back_hair', 'front_hair', 'body', 'skirt', 'leg_l', 'headwear'), { assemble: false, tierId: 'ultra' });
    expect(session.getSnapshot().floorTierId).toBe('ultra');
    session.setTier('standard');
    session.setTier('fine');
    expect(session.getSnapshot().tierId).toBe('ultra');
  });

  it('can go down while nothing of the higher tier is drawn', async () => {
    const session = new SplitSession(new Blob(['x']), 'work', { onAssemble: () => {}, onAuthError: () => {} });
    await session.init({ assemble: false });
    session.setTier('fine');
    session.setTier('standard');
    expect(session.getSnapshot().tierId).toBe('standard');
  });
});

describe('reassemble without redrawing', () => {
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it('clears cached placements, re-assembles restored layers with first=false, and never calls drawLayer', async () => {
    const firstFlags: boolean[] = [];
    const session = new SplitSession(new Blob(['x']), 'work', {
      onAssemble: (_split, first) => firstFlags.push(first),
      onAuthError: () => {},
    });
    await session.init({ assemble: false });
    await session.restore(layers('back_hair', 'front_hair', 'body', 'headwear', 'chest_bow'), { assemble: false, tierId: 'ultra' });

    // First reassemble on a restored work must pass first=false so projectId/name/view stay intact
    session.reassemble();
    await flush();
    expect(assembled).toEqual([['back_hair', 'body', 'chest_bow', 'front_hair', 'headwear']]);
    expect(firstFlags).toEqual([false]);
    expect(drawLayerMock).not.toHaveBeenCalled();

    // A second reassemble clears the cache so every layer runs fresh through assembleSplit
    session.reassemble();
    await flush();
    expect(cacheSizes).toEqual([0, 0]);
    expect(firstFlags).toEqual([false, false]);
    expect(drawLayerMock).not.toHaveBeenCalled();
  });

  it('does nothing when no layers have been drawn yet', async () => {
    const session = new SplitSession(new Blob(['x']), 'work', { onAssemble: () => {}, onAuthError: () => {} });
    await session.init({ assemble: false });
    session.reassemble();
    await flush();
    expect(assembled).toEqual([]);
  });

  it('calls onSettle immediately after a draw batch finishes assembling and after reassemble', async () => {
    let settled = 0;
    drawLayerMock.mockImplementation(async (_ctx: unknown, id: string) => file(id));
    const session = new SplitSession(new Blob(['x']), 'work', {
      onAssemble: () => {},
      onAuthError: () => {},
      onSettle: () => { settled++; },
    });
    await session.init({ assemble: false });
    session.run(['back_hair', 'front_hair']);
    await flush();
    await flush();
    expect(settled).toBe(1);

    session.reassemble();
    await flush();
    expect(settled).toBe(2);
  });

  it('passes hasDrawn=false on initial empty preview and hasDrawn=true once a layer is drawn', async () => {
    const calls: [boolean, boolean][] = [];
    drawLayerMock.mockImplementation(async (_ctx: unknown, id: string) => file(id));
    const session = new SplitSession(new Blob(['x']), 'work', {
      onAssemble: (_split, first, hasDrawn) => calls.push([first, hasDrawn]),
      onAuthError: () => {},
    });
    await session.init({ assemble: true });
    await flush();
    expect(calls).toEqual([[true, false]]);

    session.run(['back_hair']);
    await flush();
    await flush();
    expect(calls).toEqual([[true, false], [false, true]]);
  });

  it('restores custom ultra accessory layers instead of dropping them', async () => {
    const session = new SplitSession(new Blob(['x']), 'work', { onAssemble: () => {}, onAuthError: () => {} });
    await session.init({ assemble: false });
    await session.restore(layers('back_hair', 'body', 'acc_hard_head_beret', 'acc_soft_body_choker'), { assemble: false, tierId: 'ultra' });

    const snap = session.getSnapshot();
    expect(snap.tierId).toBe('ultra');
    expect(snap.ids).toContain('acc_hard_head_beret');
    expect(snap.ids).toContain('acc_soft_body_choker');
    expect(session.exportState().layers.map((l) => l.id).sort()).toEqual(['acc_hard_head_beret', 'acc_soft_body_choker', 'back_hair', 'body']);
  });

  it('calls onStart immediately when generation begins (even at 0/N before any draw resolves) and never during preview only', async () => {
    const events: string[] = [];
    let finishLayer!: () => void;
    drawLayerMock.mockImplementation(() => new Promise((ok) => { finishLayer = () => ok(file('back_hair')); }));
    const session = new SplitSession(new Blob(['x']), 'work', {
      onAssemble: (_split, first, hasDrawn) => events.push(`assemble:${first}:${hasDrawn}`),
      onAuthError: () => {},
      onStart: () => events.push('start'),
    });
    await session.init({ assemble: true });
    await flush();
    // Preview alone must not fire onStart
    expect(events).toEqual(['assemble:true:false']);

    // Kicking off generation fires onStart right away before the first AI layer returns
    session.run(['back_hair']);
    expect(events).toEqual(['assemble:true:false', 'start']);

    // Subsequent runs do not fire onStart a second time
    session.run(['front_hair']);
    expect(events.filter((e) => e === 'start')).toHaveLength(1);

    finishLayer();
    await flush();
  });

  it('circuit-breaks immediately on billing errors without retrying or pumping remaining queued layers', async () => {
    const { BillingError } = await import('../src/platform/contract.ts');
    let calls = 0;
    let billingHookCalls = 0;
    drawLayerMock.mockImplementation(async () => {
      calls++;
      throw new BillingError('FreePlanLimit', 'Insufficient balance');
    });
    const session = new SplitSession(new Blob(['x']), 'work', {
      onAssemble: () => {},
      onAuthError: () => {},
      onBillingError: () => { billingHookCalls++; },
    });
    await session.init({ assemble: false });
    // Standard tier has 9 layers (5 full-canvas + 4 close-ups).
    // On billing failure, each in-flight layer must fail once (no RETRIES) and queued close-ups must be paused back to idle.
    session.run();
    await flush();
    await flush();
    expect(calls).toBe(5);
    expect(billingHookCalls).toBeGreaterThanOrEqual(1);
    const snap = session.getSnapshot();
    expect(snap.billingError).toBeInstanceOf(BillingError);
    // Close-up layers that were waiting in queue should be reset to idle, never error
    expect(snap.layers.filter((l) => l.status === 'idle').length).toBeGreaterThan(0);
    expect(snap.layers.some((l) => l.status === 'queued')).toBe(false);

    // Retrying clears billingError and succeeds once credits arrive
    drawLayerMock.mockImplementation(async (_ctx: unknown, id: string) => file(id));
    session.run();
    await flush();
    await flush();
    expect(session.getSnapshot().billingError).toBeNull();
    expect(session.getSnapshot().layers.every((l) => l.status === 'done')).toBe(true);
  });

  it('automatically retries with a safe neutral prompt on Content policy errors and stops after one safe attempt if still blocked', async () => {
    const seenPrompts: string[] = [];
    drawLayerMock.mockImplementation(async (_ctx: unknown, id: string, prompt: string) => {
      seenPrompts.push(prompt);
      if (seenPrompts.length === 1) throw new Error('Content policy check failed. Please revise your prompt.');
      return file(id);
    });

    const session = new SplitSession(new Blob(['x']), 'work', { onAssemble: () => {}, onAuthError: () => {} });
    await session.init({ assemble: false });
    session.setTier('ultra');
    session.run(['leg_l']);
    await flush();
    await flush();

    expect(seenPrompts).toHaveLength(2);
    expect(seenPrompts[1]).not.toBe(seenPrompts[0]);
    expect(seenPrompts[1]).toContain('isolate only the visible LEFT leg');
    expect(session.getSnapshot().layers.find((l) => l.id === 'leg_l')?.status).toBe('done');

    // If the safe fallback prompt ALSO fails with Content policy, stop immediately without retrying the same fallback again
    const blockedPrompts: string[] = [];
    drawLayerMock.mockImplementation(async (_ctx: unknown, _id: string, prompt: string) => {
      blockedPrompts.push(prompt);
      throw new Error('Content policy check failed. Please revise your prompt.');
    });
    session.run(['leg_r']);
    await flush();
    await flush();

    expect(blockedPrompts).toHaveLength(2);
    expect(blockedPrompts[1]).not.toBe(blockedPrompts[0]);
    const legR = session.getSnapshot().layers.find((l) => l.id === 'leg_r');
    expect(legR?.status).toBe('error');
    expect(legR?.error).toContain('Content policy check failed');

    // Normal transient errors still retry once with the original prompt (not switched to safe fallback)
    const transientPrompts: string[] = [];
    drawLayerMock.mockImplementation(async (_ctx: unknown, id: string, prompt: string) => {
      transientPrompts.push(prompt);
      if (transientPrompts.length === 1) throw new Error('502 Bad Gateway');
      return file(id);
    });
    session.run(['body']);
    await flush();
    await flush();

    expect(transientPrompts).toHaveLength(2);
    expect(transientPrompts[1]).toBe(transientPrompts[0]);
    expect(session.getSnapshot().layers.find((l) => l.id === 'body')?.status).toBe('done');
  });

  it('syncs locally recovered headwear into layer state (clearing policy error) and preserves recovered state on manual redraw failure', async () => {
    const recoveredRaw = { data: new Uint8ClampedArray(4 * 4 * 4), height: 4, width: 4 };
    recoveredLayersImpl = (done) => (done.has('body') && !done.has('headwear') ? { headwear: recoveredRaw } : undefined);

    drawLayerMock.mockImplementation(async (_ctx: unknown, id: string) => {
      if (id === 'headwear') throw new Error('Content policy check failed. Please revise your prompt.');
      return file(id);
    });

    const session = new SplitSession(new Blob(['x']), 'work', { onAssemble: () => {}, onAuthError: () => {} });
    await session.init({ assemble: false });
    session.setTier('ultra');
    // Core layer finishes first: unattempted headwear stays idle until actually attempted
    session.run(['body']);
    await flush();
    await flush();
    expect(session.getSnapshot().layers.find((l) => l.id === 'headwear')?.status).toBe('idle');

    // Now headwear fails after core layer finished — catch path must trigger re-assembly and sync recovered state
    session.run(['headwear']);
    await flush();
    await flush();
    await flush();

    const afterRecover = session.getSnapshot().layers.find((l) => l.id === 'headwear');
    expect(afterRecover?.status).toBe('done');
    expect(afterRecover?.recovered).toBe(true);
    expect(afterRecover?.error).toBe('');
    expect(session.pending()).not.toContain('headwear');

    // Manual redraw failure on an already-recovered layer keeps status done + recovered while surfacing the redraw error
    session.regenerate('headwear');
    await flush();
    await flush();
    const afterManualFail = session.getSnapshot().layers.find((l) => l.id === 'headwear');
    expect(afterManualFail?.status).toBe('done');
    expect(afterManualFail?.recovered).toBe(true);
    expect(afterManualFail?.error).toContain('Content policy check failed');

    // Subsequent successful AI redraw clears the recovered flag and error
    drawLayerMock.mockImplementation(async (_ctx: unknown, id: string) => file(id));
    session.regenerate('headwear');
    await flush();
    await flush();
    const afterAiSuccess = session.getSnapshot().layers.find((l) => l.id === 'headwear');
    expect(afterAiSuccess?.status).toBe('done');
    expect(afterAiSuccess?.recovered).toBe(false);
    expect(afterAiSuccess?.error).toBe('');
  });
});
