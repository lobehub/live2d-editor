import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setPlatform } from '../src/platform/index.ts';
import { createLocalPlatform } from '../src/platform/local.ts';
import type { RawImage } from '../src/core/types.ts';
import * as imageio from '../src/ui/imageio.ts';
import * as modelMod from '../src/ui/model.ts';
import type { Model } from '../src/ui/model.ts';
import { Studio } from '../src/ui/runtime.ts';

function fakeRaw(w = 8, h = 8): RawImage {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 200;
    data[i + 1] = 180;
    data[i + 2] = 160;
    data[i + 3] = 255;
  }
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

describe('opening historical project versions', () => {
  beforeEach(() => {
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    vi.spyOn(imageio, 'blobToRaw').mockImplementation(async () => fakeRaw());
    vi.spyOn(modelMod, 'layeredModel').mockImplementation((name, entries) =>
      fakeModel(name, entries.map((e) => e.name.replace(/\.png$/, ''))),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('dismisses loading as soon as main parts finish without blocking on slow split or extra look downloads', async () => {
    const base = createLocalPlatform();
    let releaseSplit!: () => void;
    let releaseLook!: () => void;
    const splitGate = new Promise<void>((r) => { releaseSplit = r; });
    const lookGate = new Promise<void>((r) => { releaseLook = r; });

    setPlatform({
      ...base,
      projects: {
        ...base.projects,
        fetchProjectFile: async (_id, name) => {
          if (name.startsWith('split-')) await splitGate;
          if (name.startsWith('l_alt-')) await lookGate;
          return new Blob(['png'], { type: 'image/png' });
        },
        getProject: async (id, version) => ({
          createdAt: '2026-12-27T00:00:00Z',
          id,
          manifest: {
            canvas: { height: 16, width: 16 },
            format: 'lobehub-live2d-studio/parts@1',
            lookName: 'Default',
            looks: [
              {
                canvas: { height: 16, width: 16 },
                id: 'l_alt',
                name: 'Alt Outfit',
                parts: [{ file: 'l_alt-body.png', id: 'body', x: 0, y: 0, z: 0 }],
              },
            ],
            name: `hero-v${version}`,
            parts: [{ file: 'body.png', id: 'body', x: 0, y: 0, z: 0 }],
            split: {
              layers: [{ file: 'split-body.png', id: 'body' }],
              source: { file: 'split-source.png' },
              tier: 'fine',
            },
          } as never,
          name: `hero-v${version}`,
          parts: 1,
          thumb: null,
          updatedAt: '2026-12-28T00:00:00Z',
          version: version ?? 1,
        }),
      },
    });

    const studio = new Studio();
    studio.setDraftsEnabled(true);
    const openPromise = studio.openProject('prj_abc123456789', 2);

    // Must settle quickly even while split and secondary look downloads are still pending!
    const settled = await Promise.race([
      openPromise.then(() => 'done'),
      new Promise((r) => setTimeout(() => r('stuck'), 250)),
    ]);
    expect(settled).toBe('done');
    expect(studio.getSnapshot().loading).toBe(false);
    expect(studio.getSnapshot().model?.name).toBe('hero-v2');
    expect(studio.getSnapshot().projectId).toBe('prj_abc123456789');

    // Once background downloads finish, extra looks and split data hydrate cleanly without re-entering loading
    releaseLook();
    releaseSplit();
    await new Promise((r) => setTimeout(r, 30));
    expect(studio.getSnapshot().looks).toEqual([
      { id: 'main', name: 'Default' },
      { id: 'l_alt', name: 'Alt Outfit' },
    ]);
    expect(studio.pendingSplit?.tierId).toBe('fine');
  });

  it('bounds concurrent fetchProjectFile calls when opening a project with many parts', async () => {
    const base = createLocalPlatform();
    const partCount = 40;
    let inFlight = 0;
    let maxInFlight = 0;

    setPlatform({
      ...base,
      projects: {
        ...base.projects,
        fetchProjectFile: async () => {
          inFlight++;
          maxInFlight = Math.max(maxInFlight, inFlight);
          await new Promise((r) => setTimeout(r, 10));
          inFlight--;
          return new Blob(['png'], { type: 'image/png' });
        },
        getProject: async (id, version) => ({
          createdAt: '2026-12-27T00:00:00Z',
          id,
          manifest: {
            canvas: { height: 16, width: 16 },
            format: 'lobehub-live2d-studio/parts@1',
            name: 'many-parts',
            parts: Array.from({ length: partCount }, (_, i) => ({
              file: `part_${i}.png`,
              id: `part_${i}`,
              x: 0,
              y: 0,
              z: i,
            })),
          } as never,
          name: 'many-parts',
          parts: partCount,
          thumb: null,
          updatedAt: '2026-12-28T00:00:00Z',
          version: version ?? 1,
        }),
      },
    });

    const studio = new Studio();
    studio.setDraftsEnabled(true);
    await studio.openProject('prj_manyparts01', 3);

    expect(studio.getSnapshot().loading).toBe(false);
    expect(maxInFlight).toBeLessThanOrEqual(16);
    expect(maxInFlight).toBeLessThan(partCount);
  });

  it('waits for in-flight background looks/split before saving and discards stale background loads on version switch', async () => {
    const base = createLocalPlatform();
    let releaseV1Look!: () => void;
    let releaseV2Look!: () => void;
    const v1LookGate = new Promise<void>((r) => { releaseV1Look = r; });
    const v2LookGate = new Promise<void>((r) => { releaseV2Look = r; });

    setPlatform({
      ...base,
      projects: {
        ...base.projects,
        fetchProjectFile: async (_id, name, version) => {
          if (name.startsWith('l_v1-') && version === 1) await v1LookGate;
          if (name.startsWith('l_v2-') && version === 2) await v2LookGate;
          return new Blob(['png'], { type: 'image/png' });
        },
        getProject: async (id, version) => ({
          createdAt: '2026-12-27T00:00:00Z',
          id,
          manifest: {
            canvas: { height: 16, width: 16 },
            format: 'lobehub-live2d-studio/parts@1',
            lookName: `Main-v${version}`,
            looks: [
              {
                canvas: { height: 16, width: 16 },
                id: `l_v${version}`,
                name: `Look-v${version}`,
                parts: [{ file: `l_v${version}-body.png`, id: 'body', x: 0, y: 0, z: 0 }],
              },
            ],
            name: `char-v${version}`,
            parts: [{ file: 'body.png', id: 'body', x: 0, y: 0, z: 0 }],
          } as never,
          name: `char-v${version}`,
          parts: 1,
          thumb: null,
          updatedAt: '2026-12-28T00:00:00Z',
          version: version ?? 1,
        }),
      },
    });

    const studio = new Studio();
    studio.setDraftsEnabled(true);
    await studio.openProject('prj_switchver01', 1);
    expect(studio.getSnapshot().model?.name).toBe('char-v1');

    // Switch to v2 while v1's background look is still in flight
    await studio.openProject('prj_switchver01', 2);
    expect(studio.getSnapshot().model?.name).toBe('char-v2');

    // Release stale v1 look first: MUST NOT attach l_v1 to v2!
    releaseV1Look();
    await new Promise((r) => setTimeout(r, 20));
    expect(studio.getSnapshot().looks.some((l) => l.id === 'l_v1')).toBe(false);

    // Triggering compose while v2's look is still loading must await v2's look before building the manifest
    vi.spyOn(imageio, 'canvasToPngBytes').mockResolvedValue(new Uint8Array([137, 80, 78, 71]));
    vi.spyOn(modelMod, 'projectThumbnail').mockResolvedValue(new Blob(['png'], { type: 'image/png' }));
    const composePromise = (studio as unknown as { compose: (name: string) => Promise<{ manifest: { looks?: { id: string }[] } }> }).compose('char-v2');
    setTimeout(() => releaseV2Look(), 15);
    const composed = await composePromise;
    expect(composed.manifest.looks?.map((l) => l.id)).toEqual(['l_v2']);
  });

  it('prevents an older slow openProject from overwriting a newer openProject or clearing loading prematurely', async () => {
    const base = createLocalPlatform();
    let releaseV1!: () => void;
    let releaseV2!: () => void;
    const v1Gate = new Promise<void>((r) => { releaseV1 = r; });
    const v2Gate = new Promise<void>((r) => { releaseV2 = r; });

    setPlatform({
      ...base,
      projects: {
        ...base.projects,
        fetchProjectFile: async (_id, _name, version) => {
          if (version === 1) await v1Gate;
          if (version === 2) await v2Gate;
          return new Blob(['png'], { type: 'image/png' });
        },
        getProject: async (id, version) => ({
          createdAt: '2026-12-27T00:00:00Z',
          id,
          manifest: {
            canvas: { height: 16, width: 16 },
            format: 'lobehub-live2d-studio/parts@1',
            name: `ver-${version}`,
            parts: [{ file: 'body.png', id: 'body', x: 0, y: 0, z: 0 }],
          } as never,
          name: `ver-${version}`,
          parts: 1,
          thumb: null,
          updatedAt: '2026-12-28T00:00:00Z',
          version: version ?? 1,
        }),
      },
    });

    const studio = new Studio();
    studio.setDraftsEnabled(true);
    const p1 = studio.openProject('prj_racever001', 1);
    await new Promise((r) => setTimeout(r, 40));
    const p2 = studio.openProject('prj_racever001', 2);
    await new Promise((r) => setTimeout(r, 40));

    // v1 finishes while v2 is still pending -> loading must remain true and v1 must NOT overwrite stage!
    releaseV1();
    await p1;
    expect(studio.getSnapshot().loading).toBe(true);
    expect(studio.getSnapshot().model).toBeNull();

    // Now v2 finishes -> stage gets v2 and loading becomes false
    releaseV2();
    await p2;
    expect(studio.getSnapshot().loading).toBe(false);
    expect(studio.getSnapshot().model?.name).toBe('ver-2');
  });
});
