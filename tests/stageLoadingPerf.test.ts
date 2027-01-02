import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RawImage } from '../src/core/types.ts';
import * as samplesMod from '../src/lib/samples.ts';
import { setPlatform } from '../src/platform/index.ts';
import { createLocalPlatform } from '../src/platform/local.ts';
import * as imageio from '../src/ui/imageio.ts';
import { writeLastWork } from '../src/ui/lastWork.ts';
import * as modelMod from '../src/ui/model.ts';
import type { Model } from '../src/ui/model.ts';
import { Studio } from '../src/ui/runtime.ts';

function fakeRaw(w = 16, h = 16): RawImage {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 180;
    data[i + 1] = 140;
    data[i + 2] = 200;
    data[i + 3] = 255;
  }
  return { data, height: h, width: w };
}

function fakeModel(name: string, partIds: string[]): Model {
  const parts = partIds.map((id, i) => ({ id, image: fakeRaw(8, 8), x: 0, y: 0, z: i }));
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
    source: fakeRaw(8, 8),
    textures,
  };
}

describe('stage loading performance & progress state', () => {
  const storage = new Map<string, string>();

  beforeEach(() => {
    storage.clear();
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => storage.get(k) ?? null,
      removeItem: (k: string) => { storage.delete(k); },
      setItem: (k: string, v: string) => { storage.set(k, v); },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('loadSample fetches manifest once, does not block stage on sample split, and reports stageLoading progress', async () => {
    let releaseSplit!: () => void;
    const splitGate = new Promise<void>((r) => { releaseSplit = r; });

    vi.spyOn(samplesMod, 'fetchSamples').mockResolvedValue([
      { base: 'https://example.test/sample/hero/', id: 'hero', name: 'Hero', nameZh: '主角' },
    ]);
    const splitSpy = vi.spyOn(samplesMod, 'readSampleSplit').mockImplementation(async (_base, _mf, onProgress) => {
      await splitGate;
      onProgress?.(2, 2);
      return {
        layers: new Map([['body', new File(['x'], 'body.png', { type: 'image/png' })]]),
        source: new Blob(['s'], { type: 'image/png' }),
        tierId: 'standard',
      };
    });

    const manifestUrls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.endsWith('manifest.json')) {
        manifestUrls.push(url);
        return new Response(JSON.stringify({
          canvas: { height: 16, width: 16 },
          format: 'lobehub-live2d-studio/parts@1',
          parts: [{ file: 'body.png', id: 'body', x: 0, y: 0, z: 0 }],
          split: { layers: [{ file: 'split-body.webp', id: 'body' }], source: { file: 'split-source.webp' }, tier: 'standard' },
        }), { headers: { 'content-type': 'application/json' }, status: 200 });
      }
      return new Response(new Blob(['png'], { type: 'image/png' }), { status: 200 });
    }));

    const seenPhases: string[] = [];
    vi.spyOn(modelMod, 'loadLayeredFromUrl').mockImplementation(async (name, _base, opts) => {
      expect(opts?.manifest).toBeTruthy();
      opts?.onProgress?.(0, 2);
      opts?.onProgress?.(1, 2);
      opts?.onProgress?.(2, 2);
      return fakeModel(name, ['body']);
    });

    const studio = new Studio();
    studio.subscribe(() => {
      const st = studio.getSnapshot().stageLoading;
      if (st) seenPhases.push(`${st.phase}:${st.done}/${st.total}:${st.name ?? ''}`);
    });

    await studio.loadSample('hero', '主角');

    // Stage must already be ready while readSampleSplit is still gated
    expect(studio.getSnapshot().loading).toBe(false);
    expect(studio.getSnapshot().stageLoading).toBeNull();
    expect(studio.getSnapshot().model?.name).toBe('hero');
    expect(manifestUrls).toHaveLength(1);
    expect(seenPhases.some((p) => p.includes('parts:1/2:主角'))).toBe(true);
    expect(seenPhases.some((p) => p.includes('build:2/2:主角'))).toBe(true);
    expect(splitSpy).toHaveBeenCalledTimes(1);
    expect(studio.getSnapshot().splitLoading).toEqual({ done: 0, total: 2 });

    // Background sample split completes afterward and bumps splitReadyRev
    const beforeRev = studio.getSnapshot().splitReadyRev;
    releaseSplit();
    await vi.waitFor(() => {
      expect(studio.getSnapshot().splitLoading).toBeNull();
      expect(studio.getSnapshot().splitReadyRev).toBe(beforeRev + 1);
    });
  });

  it('restoreLastWork speculatively prefetches remembered project in parallel with works list', async () => {
    writeLastWork('user_1', { id: 'prj_fastboot01', kind: 'project', lookId: 'main' });

    const callOrder: string[] = [];
    let releaseList!: () => void;
    const listGate = new Promise<void>((r) => { releaseList = r; });

    vi.spyOn(imageio, 'blobToRaw').mockImplementation(async () => fakeRaw(8, 8));
    vi.spyOn(modelMod, 'layeredModel').mockImplementation((name, entries) =>
      fakeModel(name, entries.map((e) => e.name.replace(/\.png$/, ''))),
    );
    vi.spyOn(samplesMod, 'fetchSamples').mockResolvedValue([]);

    const base = createLocalPlatform();
    const projectHash = 'd'.repeat(64);
    const passedHashes: (string | undefined)[] = [];
    let getProjectCalls = 0;

    setPlatform({
      ...base,
      projects: {
        ...base.projects,
        fetchProjectFile: async (_id, _name, _v, _d, _l, hash) => {
          passedHashes.push(hash);
          return new Blob(['png'], { type: 'image/png' });
        },
        getProject: async (id) => {
          getProjectCalls++;
          callOrder.push('getProject:start');
          return {
            createdAt: '2026-12-27T00:00:00Z',
            id,
            manifest: {
              canvas: { height: 16, width: 16 },
              format: 'lobehub-live2d-studio/parts@1',
              name: '胡桃·粉色洛丽塔',
              parts: [{ file: 'body.png', hash: projectHash, id: 'body', x: 0, y: 0, z: 0 }],
            } as never,
            name: '胡桃·粉色洛丽塔',
            parts: 1,
            thumb: null,
            updatedAt: '2026-12-28T00:00:00Z',
            version: 1,
          };
        },
        listDrafts: async () => [],
        listProjects: async () => {
          callOrder.push('listProjects:start');
          await listGate;
          callOrder.push('listProjects:end');
          return [{
            createdAt: '2026-12-27T00:00:00Z',
            id: 'prj_fastboot01',
            name: '胡桃·粉色洛丽塔',
            parts: 1,
            thumb: null,
            updatedAt: '2026-12-28T00:00:00Z',
            version: 1,
          }];
        },
      },
    });

    const studio = new Studio();
    const restorePromise = studio.restoreLastWork('user_1');
    await Promise.resolve();
    await Promise.resolve();

    // Speculative getProject must already have started BEFORE listProjects resolved!
    expect(callOrder).toContain('getProject:start');
    expect(callOrder).not.toContain('listProjects:end');

    releaseList();
    await restorePromise;

    // Only one getProject call total (reused prefetched detail) and part hash forwarded directly
    expect(getProjectCalls).toBe(1);
    expect(passedHashes).toEqual([projectHash]);
    expect(studio.getSnapshot().projectName).toBe('胡桃·粉色洛丽塔');
    expect(studio.getSnapshot().loading).toBe(false);
    expect(studio.getSnapshot().stageLoading).toBeNull();
  });

  it('makeModel defers lazy source compositing until model.source is actually accessed', () => {
    const compSpy = vi.fn(() => fakeRaw(16, 16));
    const parts = [{ id: 'body', image: fakeRaw(8, 8), name: 'Body', x: 0, y: 0, z: 0 }];
    const tex = new Map([['body', { height: 8, width: 8 } as unknown as HTMLCanvasElement]]);
    const layout = {
      axisX: 8,
      bounds: { h: 16, w: 16, x: 0, y: 0 },
      eyeL: { h: 2, w: 2, x: 4, y: 4 },
      eyeR: { h: 2, w: 2, x: 10, y: 4 },
      face: { h: 6, w: 8, x: 4, y: 2 },
      mouth: { h: 2, w: 4, x: 6, y: 6 },
      neckY: 8,
    };

    const m = modelMod.makeModel('lazy-test', compSpy, parts, layout, null, 'layered', [], tex, { height: 16, width: 16 });
    expect(m.canvas).toEqual({ height: 16, width: 16 });
    expect(compSpy).toHaveBeenCalledTimes(0);

    const first = m.source;
    const second = m.source;
    expect(compSpy).toHaveBeenCalledTimes(1);
    expect(first).toBe(second);
    expect(first.width).toBe(16);
  });
});
