import { beforeEach, describe, expect, it, vi } from 'vitest';

const events: string[] = [];
const deferred = new Map<string, () => void>();
let currentGeom = { canvasH: 1536, canvasW: 1152, ch: 200, cw: 200, cx: 500, cy: 500, ox: 0, oy: 0, ratio: '3:4' as const, u: 5 };
const recordedDoneGeoms = new Map<string, unknown>();

vi.mock('../src/ui/nbSplit.ts', () => ({
  assembleSplit: vi.fn(async (_ctx: unknown, _name: string, _ids: string[], done: Map<string, { geom?: unknown }>) => {
    for (const [id, entry] of done) if (entry.geom) recordedDoneGeoms.set(id, entry.geom);
    return { warnings: {} };
  }),
  cropGeomOf: vi.fn((_ctx: unknown, id: string) => (id === 'face' || id === 'eye_l' || id === 'eye_r' || id === 'mouth' ? currentGeom : undefined)),
  detectExtras: vi.fn(async () => []),
  drawLayer: vi.fn((_ctx: unknown, id: string) => {
    events.push(`start:${id}`);
    return new Promise((resolve) => {
      deferred.set(id, () => {
        events.push(`done:${id}`);
        resolve({ id, name: `${id}.png` } as unknown as File);
      });
    });
  }),
  layerDefaultPrompt: (id: string, tier: string) => `${tier}:${id}`,
  prepareSplit: vi.fn(async () => ({})),
  refineSplitCrops: vi.fn(async (_ctx: unknown, done: Map<string, unknown>) => {
    events.push(`refine:${[...done.keys()].sort().join(',')}`);
    currentGeom = { ...currentGeom, cx: 600, cy: 180 };
    return true;
  }),
  startVisionFaceLayout: vi.fn(() => {
    if (!events.includes('vision:start')) events.push('vision:start');
  }),
}));

import { SplitSession } from '../src/ui/splitSession.ts';

beforeEach(() => {
  events.length = 0;
  deferred.clear();
  recordedDoneGeoms.clear();
  currentGeom = { canvasH: 1536, canvasW: 1152, ch: 200, cw: 200, cx: 500, cy: 500, ox: 0, oy: 0, ratio: '3:4', u: 5 };
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} });
});

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('SplitSession closeup wave gating and crop refinement', () => {
  it('waits for all base full-canvas anchors and refines closeup crops before drawing face/eyes/mouth', async () => {
    const session = new SplitSession(new Blob(['x']), 'work', { onAssemble: () => {}, onAuthError: () => {} });
    await session.init({ assemble: false });

    session.run();
    await flush();

    // First wave starts vision face layout in parallel with the 5 full-canvas layers; none of the closeups start yet
    expect(events).toEqual(['vision:start', 'start:back_hair', 'start:front_hair', 'start:body', 'start:arm_l', 'start:arm_r']);

    // Finish 4 of the 5 anchors: closeups must STILL wait for the last anchor (`arm_r`)
    for (const id of ['back_hair', 'front_hair', 'body', 'arm_l']) {
      deferred.get(id)!();
      await flush();
    }
    expect(events.some((e) => e.startsWith('start:face') || e.startsWith('start:eye_') || e.startsWith('start:mouth'))).toBe(false);

    // Finish the 5th anchor: crops refine ONCE with all 5 anchors, then all 4 closeups start with the refined geom
    deferred.get('arm_r')!();
    await flush();
    await flush();

    const refineIdx = events.findIndex((e) => e.startsWith('refine:'));
    expect(refineIdx).toBeGreaterThan(-1);
    expect(events[refineIdx]).toBe('refine:arm_l,arm_r,back_hair,body,front_hair');
    expect(events.filter((e) => e.startsWith('refine:'))).toHaveLength(1);

    for (const id of ['face', 'eye_l', 'eye_r', 'mouth']) {
      const startIdx = events.indexOf(`start:${id}`);
      expect(startIdx).toBeGreaterThan(refineIdx);
      deferred.get(id)!();
    }
    await flush();
    await flush();

    // Each closeup recorded the refined geom (cy: 180) rather than the initial wrong geom (cy: 500)
    expect((recordedDoneGeoms.get('face') as { cy: number }).cy).toBe(180);
    expect((recordedDoneGeoms.get('eye_l') as { cy: number }).cy).toBe(180);
    expect((recordedDoneGeoms.get('mouth') as { cy: number }).cy).toBe(180);
  });

  it('regenerateGroup redraws only the requested group on a restored work, refining crops once and settling at the end', async () => {
    let settled = 0;
    const session = new SplitSession(new Blob(['x']), 'work', {
      onAssemble: () => {},
      onAuthError: () => {},
      onSettle: () => {
        settled++;
      },
    });
    await session.init({ assemble: false });
    const restored = new Map(
      (['back_hair', 'front_hair', 'body', 'arm_l', 'arm_r', 'face', 'eye_l', 'eye_r', 'mouth'] as const).map((id) => [
        id,
        { id, name: `${id}.png` } as unknown as File,
      ]),
    );
    await session.restore(restored, { assemble: false, tierId: 'standard' });

    // Regenerate only the face & mouth group (plus a non-tier id that should be ignored)
    session.regenerateGroup(['face', 'mouth', 'nonexistent_layer' as never]);
    await flush();
    await flush();

    expect(events.filter((e) => e.startsWith('refine:'))).toHaveLength(1);
    expect(events.filter((e) => e.startsWith('start:'))).toEqual(['start:face', 'start:mouth']);

    deferred.get('face')!();
    deferred.get('mouth')!();
    await flush();
    await flush();

    expect(settled).toBe(1);
    expect((recordedDoneGeoms.get('face') as { cy: number }).cy).toBe(180);
    expect((recordedDoneGeoms.get('mouth') as { cy: number }).cy).toBe(180);
  });

  it('pins restored closeups to their original geom so regenerating one closeup or refining crops never shifts other restored closeups, and exports saved geoms', async () => {
    const session = new SplitSession(new Blob(['x']), 'work', { onAssemble: () => {}, onAuthError: () => {} });
    await session.init({ assemble: false });
    const restored = new Map(
      (['back_hair', 'front_hair', 'body', 'arm_l', 'arm_r', 'face', 'eye_l', 'eye_r', 'mouth'] as const).map((id) => [
        id,
        { id, name: `${id}.png` } as unknown as File,
      ]),
    );
    // Initial crop geometry active at restore time has cy: 500
    await session.restore(restored, { assemble: false, tierId: 'standard' });

    // Regenerate ONLY `eye_l`: refineSplitCrops shifts currentGeom to cy: 180
    session.regenerate('eye_l');
    await flush();
    await flush();
    deferred.get('eye_l')!();
    await flush();
    await flush();

    // Newly drawn `eye_l` gets the new geom (cy: 180), while untouched restored `face` and `mouth` MUST keep their original geom (cy: 500)!
    expect((recordedDoneGeoms.get('eye_l') as { cy: number }).cy).toBe(180);
    expect((recordedDoneGeoms.get('face') as { cy: number }).cy).toBe(500);
    expect((recordedDoneGeoms.get('mouth') as { cy: number }).cy).toBe(500);

    // exportState persists per-layer geoms so a subsequent reload preserves each closeup's exact crop geometry
    const exported = session.exportState();
    expect(exported.crops?.eye_l?.cy).toBe(180);
    expect(exported.crops?.face?.cy).toBe(500);
    expect(exported.crops?.mouth?.cy).toBe(500);
  });
});
