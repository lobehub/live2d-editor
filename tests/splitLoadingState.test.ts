import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RawImage } from '../src/core/types.ts';
import { setPlatform } from '../src/platform/index.ts';
import { createLocalPlatform } from '../src/platform/local.ts';
import * as imageio from '../src/ui/imageio.ts';
import * as modelMod from '../src/ui/model.ts';
import type { Model } from '../src/ui/model.ts';
import * as nbSplit from '../src/ui/nbSplit.ts';
import { Studio } from '../src/ui/runtime.ts';
import { SplitSession } from '../src/ui/splitSession.ts';

function fakeRaw(w = 8, h = 8): RawImage {
  const data = new Uint8ClampedArray(w * h * 4);
  data.fill(255);
  return { data, height: h, width: w };
}

function fakeModel(name: string, partIds: string[] = ['body']): Model {
  const parts = partIds.map((id, i) => ({
    id,
    image: fakeRaw(),
    x: 0,
    y: 0,
    z: i,
  }));
  const textures = new Map(partIds.map((id) => [id, { height: 8, width: 8 } as unknown as HTMLCanvasElement]));
  return {
    canvas: { height: 16, width: 16 },
    layout: {} as Model['layout'],
    mode: 'layered',
    name,
    notes: [],
    owner: null,
    parts: parts as unknown as Model['parts'],
    rig: { parts: [] } as unknown as Model['rig'],
    source: fakeRaw(),
    textures,
  };
}

describe('background split hydration loading state', () => {
  beforeEach(() => {
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} });
    vi.spyOn(imageio, 'blobToRaw').mockImplementation(async () => fakeRaw());
    vi.spyOn(modelMod, 'layeredModel').mockImplementation((name, entries) =>
      fakeModel(name, entries.map((e) => e.name.replace(/\.png$/, ''))),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('tracks splitLoading progress while saved split files hydrate in the background and clears it when ready', async () => {
    const base = createLocalPlatform();
    const gates = new Map<string, () => void>();
    const waitFor = (name: string) => new Promise<void>((resolve) => { gates.set(name, resolve); });

    setPlatform({
      ...base,
      projects: {
        ...base.projects,
        fetchProjectFile: async (_id, name) => {
          if (name.startsWith('split-')) await waitFor(name);
          return new Blob(['png'], { type: 'image/png' });
        },
        getProject: async (id) => ({
          createdAt: '2026-12-27T00:00:00Z',
          id,
          manifest: {
            canvas: { height: 16, width: 16 },
            format: 'lobehub-live2d-studio/parts@1',
            name: 'santa-girl',
            parts: [{ file: 'body.png', id: 'body', x: 0, y: 0, z: 0 }],
            split: {
              layers: [
                { file: 'split-back_hair.png', id: 'back_hair' },
                { file: 'split-front_hair.png', id: 'front_hair' },
              ],
              source: { file: 'split-source.png' },
              tier: 'fine',
            },
          } as never,
          name: 'santa-girl',
          parts: 1,
          thumb: null,
          updatedAt: '2026-12-28T00:00:00Z',
          version: 1,
        }),
      },
    });

    const studio = new Studio();
    const seen: ({ done: number; total: number } | null)[] = [];
    studio.subscribe(() => {
      const cur = studio.getSnapshot().splitLoading;
      const prev = seen[seen.length - 1];
      if (JSON.stringify(cur) !== JSON.stringify(prev)) seen.push(cur);
    });

    await studio.openProject('prj_splitprogress1');

    // Immediately after main model opens, stage loading is false and splitLoading is already active (0/3)
    expect(studio.getSnapshot().loading).toBe(false);
    expect(studio.getSnapshot().splitLoading).toEqual({ done: 0, total: 3 });
    expect(studio.getSnapshot().splitReadyRev).toBe(0);

    // Source completes -> 1/3
    gates.get('split-source.png')?.();
    await new Promise((r) => setTimeout(r, 20));
    expect(studio.getSnapshot().splitLoading).toEqual({ done: 1, total: 3 });

    // First layer completes -> 2/3
    gates.get('split-back_hair.png')?.();
    await new Promise((r) => setTimeout(r, 20));
    expect(studio.getSnapshot().splitLoading).toEqual({ done: 2, total: 3 });

    // Final layer completes -> splitLoading clears and splitReadyRev increments atomically
    gates.get('split-front_hair.png')?.();
    await new Promise((r) => setTimeout(r, 20));
    expect(studio.getSnapshot().splitLoading).toBeNull();
    expect(studio.getSnapshot().splitReadyRev).toBe(1);
    expect(studio.pendingSplit?.layers.size).toBe(2);
    expect(seen).toContainEqual({ done: 0, total: 3 });
    expect(seen).toContainEqual({ done: 1, total: 3 });
    expect(seen).toContainEqual({ done: 2, total: 3 });
    expect(seen[seen.length - 1]).toBeNull();
  });

  it('clears splitLoading gracefully if saved split hydration fails', async () => {
    const base = createLocalPlatform();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    setPlatform({
      ...base,
      projects: {
        ...base.projects,
        fetchProjectFile: async (_id, name) => {
          if (name.startsWith('split-')) throw new Error('network down');
          return new Blob(['png'], { type: 'image/png' });
        },
        getProject: async (id) => ({
          createdAt: '2026-12-27T00:00:00Z',
          id,
          manifest: {
            canvas: { height: 16, width: 16 },
            format: 'lobehub-live2d-studio/parts@1',
            name: 'broken-split',
            parts: [{ file: 'body.png', id: 'body', x: 0, y: 0, z: 0 }],
            split: {
              layers: [{ file: 'split-body.png', id: 'body' }],
              source: { file: 'split-source.png' },
              tier: 'standard',
            },
          } as never,
          name: 'broken-split',
          parts: 1,
          thumb: null,
          updatedAt: '2026-12-28T00:00:00Z',
          version: 1,
        }),
      },
    });

    const studio = new Studio();
    await studio.openProject('prj_splitfail001');
    await new Promise((r) => setTimeout(r, 30));

    expect(studio.getSnapshot().splitLoading).toBeNull();
    expect(studio.getSnapshot().splitReadyRev).toBe(0);
    expect(studio.pendingSplit).toBeNull();
    expect(warn).toHaveBeenCalled();
  });

  it('resets splitLoading on project switch and ignores stale progress from previous load', async () => {
    const base = createLocalPlatform();
    let releaseOldSplit!: () => void;
    const oldSplitGate = new Promise<void>((r) => { releaseOldSplit = r; });

    setPlatform({
      ...base,
      projects: {
        ...base.projects,
        fetchProjectFile: async (id, name) => {
          if (id === 'prj_old0000001' && name.startsWith('split-')) await oldSplitGate;
          return new Blob(['png'], { type: 'image/png' });
        },
        getProject: async (id) => ({
          createdAt: '2026-12-27T00:00:00Z',
          id,
          manifest: {
            canvas: { height: 16, width: 16 },
            format: 'lobehub-live2d-studio/parts@1',
            name: id,
            parts: [{ file: 'body.png', id: 'body', x: 0, y: 0, z: 0 }],
            ...(id === 'prj_old0000001'
              ? {
                  split: {
                    layers: [{ file: 'split-body.png', id: 'body' }],
                    source: { file: 'split-source.png' },
                    tier: 'fine',
                  },
                }
              : {}),
          } as never,
          name: id,
          parts: 1,
          thumb: null,
          updatedAt: '2026-12-28T00:00:00Z',
          version: 1,
        }),
      },
    });

    const studio = new Studio();
    await studio.openProject('prj_old0000001');
    expect(studio.getSnapshot().splitLoading).toEqual({ done: 0, total: 2 });

    // Switch to another character without split metadata
    await studio.openProject('prj_new0000002');
    expect(studio.getSnapshot().splitLoading).toBeNull();

    // Stale download completes -> must NOT re-populate splitLoading or bump splitReadyRev
    releaseOldSplit();
    await new Promise((r) => setTimeout(r, 30));
    expect(studio.getSnapshot().splitLoading).toBeNull();
    expect(studio.getSnapshot().splitReadyRev).toBe(0);
    expect(studio.pendingSplit).toBeNull();
  });

  it('keeps SplitSession in preparing phase until restored layers are populated so ready never flashes empty', async () => {
    vi.spyOn(nbSplit, 'prepareSplit').mockResolvedValue({} as never);
    vi.spyOn(nbSplit, 'cropGeomOf').mockReturnValue(undefined);

    const session = new SplitSession(new Blob(['src']), 'santa-girl', {
      onAssemble: () => {},
      onAuthError: () => {},
    });

    const readySnapshots: { doneCount: number; mode: string; started: boolean; tierId: string }[] = [];
    session.subscribe(() => {
      const snap = session.getSnapshot();
      if (snap.phase === 'ready') {
        readySnapshots.push({
          doneCount: snap.layers.filter((l) => l.status === 'done').length,
          mode: snap.mode,
          started: snap.started,
          tierId: snap.tierId,
        });
      }
    });

    const layers = new Map<string, File>([
      ['back_hair', new File([new Blob(['a'])], 'back_hair.png', { type: 'image/png' })],
      ['front_hair', new File([new Blob(['b'])], 'front_hair.png', { type: 'image/png' })],
    ]);

    await session.init({
      assemble: false,
      probeBackbone: false,
      restore: { assemble: false, layers: layers as never, tierId: 'fine' },
    });

    expect(readySnapshots).toHaveLength(1);
    expect(readySnapshots[0]).toEqual({
      doneCount: 2,
      mode: 'layers',
      started: true,
      tierId: 'fine',
    });
  });
});
