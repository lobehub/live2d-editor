import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RawImage } from '../src/core/types.ts';
import { setPlatform } from '../src/platform/index.ts';
import { createLocalPlatform } from '../src/platform/local.ts';
import * as imageio from '../src/ui/imageio.ts';
import * as modelMod from '../src/ui/model.ts';
import type { Model } from '../src/ui/model.ts';
import { Studio } from '../src/ui/runtime.ts';
import { clearWorksCache } from '../src/ui/worksCache.ts';

function fakeRaw(w = 8, h = 8): RawImage {
  const data = new Uint8ClampedArray(w * h * 4);
  data.fill(255);
  return { data, height: h, width: w };
}

function fakeModel(name: string, partIds: string[] = ['body', 'head']): Model {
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

describe('rename & metadata save performance regressions', () => {
  beforeEach(() => {
    clearWorksCache();
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    vi.spyOn(imageio, 'canvasToPngBytes').mockResolvedValue(new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4]));
    vi.spyOn(imageio, 'blobToRaw').mockResolvedValue(fakeRaw());
    vi.spyOn(modelMod, 'layeredModel').mockImplementation((name, entries) => {
      const parts = entries.map((e, i) => ({
        id: e.name.replace(/\.png$/, ''),
        image: e.image,
        x: 0,
        y: 0,
        z: i,
      }));
      const textures = new Map(parts.map((p) => [p.id, { height: 8, width: 8 } as unknown as HTMLCanvasElement]));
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
    });
  });

  afterEach(() => {
    clearWorksCache();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('reopened project caches thumbHash so metadata-only save does not show 0 / 1 upload or regenerate thumbnail', async () => {
    const local = createLocalPlatform();
    const saveCalls: { thumbHash?: string }[] = [];
    const origSave = local.projects.saveProject.bind(local.projects);
    setPlatform({
      ...local,
      projects: {
        ...local.projects,
        async saveProject(input) {
          saveCalls.push({ thumbHash: input.thumbHash });
          return origSave(input);
        },
      },
    });

    const thumbSpy = vi.spyOn(modelMod, 'projectThumbnail').mockResolvedValue(
      new Blob([new Uint8Array([137, 80, 78, 71, 9, 9, 9, 9])], { type: 'image/png' }),
    );

    const studio = new Studio();
    studio.setModel(fakeModel('原角色'), false, false);
    expect(await studio.saveProject('原角色')).toBe(true);
    const projectId = studio.getSnapshot().projectId!;
    const savedDetail = await local.projects.getProject(projectId);
    expect(savedDetail.thumb).toMatch(/^[a-f0-9]{64}$/);

    // Reopen in a fresh Studio instance
    thumbSpy.mockClear();
    saveCalls.length = 0;
    const reopened = new Studio();
    await reopened.openProject(projectId);

    // Track every saving state transition during a metadata-only edit + save
    const savingTotals: number[] = [];
    reopened.subscribe(() => {
      const sv = reopened.getSnapshot().saving;
      if (sv) savingTotals.push(sv.total);
    });

    reopened.pack.setProfile({ description: 'updated bio' });
    expect(await reopened.saveProject(reopened.getSnapshot().projectName)).toBe(true);

    // Must reuse existing thumbHash, never regenerate thumbnail, and never show 0 / 1 pending upload
    expect(savingTotals.every((total) => total === 0)).toBe(true);
    expect(thumbSpy).not.toHaveBeenCalled();
    expect(saveCalls[0]?.thumbHash).toBe(savedDetail.thumb);
  });

  it('CharacterPane name input uses syncProfileName on saved projects so typing does not dirty unsaved', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/ui/components/pack/CharacterPane.tsx'), 'utf8');
    // Character name input onChange uses pack.syncProfileName(next) when projectId exists,
    // avoiding dirtying unsaved=true and triggering full-project saves / "更新" button on every keystroke.
    expect(src).toMatch(/if\s*\(projectId\)\s*pack\.syncProfileName\(next\)/);
  });

  it('renaming a saved character stays clean (unsaved=false), never triggers saveProject, and coalesces with concurrent saveProject', async () => {
    const local = createLocalPlatform();
    const saveSpy = vi.spyOn(local.projects, 'saveProject');
    let releaseRename!: () => void;
    const origRename = local.projects.renameProject.bind(local.projects);
    const renameSpy = vi.fn(async (id: string, name: string) => {
      await new Promise<void>((r) => { releaseRename = r; });
      return origRename(id, name);
    });
    setPlatform({
      ...local,
      projects: {
        ...local.projects,
        renameProject: renameSpy,
      },
    });
    vi.spyOn(modelMod, 'projectThumbnail').mockResolvedValue(
      new Blob([new Uint8Array([137, 80, 78, 71, 7, 7, 7, 7])], { type: 'image/png' }),
    );

    const studio = new Studio();
    studio.setDraftsEnabled(true);
    studio.setModel(fakeModel('原名'), false, false);
    expect(await studio.saveProject('原名')).toBe(true);
    saveSpy.mockClear();

    // Simulate typing in CharacterPane on a saved project (syncProfileName does not dirty unsaved)
    studio.pack.syncProfileName('新名字');
    expect(studio.getSnapshot().unsaved).toBe(false);

    // Trigger rename on blur and concurrently trigger saveProject with the stale pre-rename name
    const renameP = studio.renameCharacter('新名字');
    const saveP = studio.saveProject('原名');
    releaseRename();
    await renameP;
    await saveP;

    expect(renameSpy).toHaveBeenCalledTimes(1);
    expect(studio.getSnapshot().projectName).toBe('新名字');
    expect(studio.characterName()).toBe('新名字');
    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect(saveSpy.mock.calls[0][0].name).toBe('新名字');
  });
});
