import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RawImage } from '../src/core/types.ts';
import { setPlatform } from '../src/platform/index.ts';
import { createLocalPlatform } from '../src/platform/local.ts';
import { packIdentity } from '../src/ui/components/pack/PackExport.tsx';
import * as imageio from '../src/ui/imageio.ts';
import * as modelMod from '../src/ui/model.ts';
import type { Model } from '../src/ui/model.ts';
import { autoCharacterId, PackDraft } from '../src/ui/packDraft.ts';
import { Controller } from '../src/core/controller.ts';
import { Studio } from '../src/ui/runtime.ts';
import { clearWorksCache, readWorksCache, writeWorksCache } from '../src/ui/worksCache.ts';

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

describe('character & look renaming', () => {
  beforeEach(() => {
    clearWorksCache();
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    vi.spyOn(imageio, 'canvasToPngBytes').mockResolvedValue(new Uint8Array([137, 80, 78, 71]));
    vi.spyOn(imageio, 'blobToRaw').mockResolvedValue(fakeRaw());
    vi.spyOn(modelMod, 'projectThumbnail').mockResolvedValue(new Blob(['png'], { type: 'image/png' }));
    vi.spyOn(modelMod, 'layeredModel').mockImplementation((name, entries) =>
      fakeModel(name, entries.map((e) => e.name.replace(/\.png$/, ''))),
    );
  });

  afterEach(() => {
    clearWorksCache();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('syncs character card name, stage model name, pack profile name, and works cache when renaming the active project', async () => {
    const local = createLocalPlatform();
    setPlatform(local);

    const studio = new Studio();
    studio.setActiveUser('user_1');
    const initialHash = '89b3ae7b96ba1e4174d525a9feaf8633';
    studio.setModel(fakeModel(initialHash), false, false);
    const saved = await studio.saveProject(initialHash);
    expect(saved).toBe(true);
    const projectId = studio.getSnapshot().projectId!;

    // Seed works cache so we verify cache updates immediately too
    const rows = await local.projects.listProjects();
    writeWorksCache('user_1', rows, []);

    // Rename the active project (the path SettingsTab & ProjectSwitcher call)
    await studio.renameProject(projectId, '蔷薇少女');

    expect(studio.getSnapshot().projectName).toBe('蔷薇少女');
    expect(studio.characterName()).toBe('蔷薇少女');
    expect(studio.getSnapshot().model?.name).toBe('蔷薇少女');
    expect(packIdentity(studio.pack.get(), studio.characterName()).name).toBe('蔷薇少女');
    expect(studio.getSnapshot().unsaved).toBe(false);
    expect(readWorksCache('user_1')?.items.find((p) => p.id === projectId)?.name).toBe('蔷薇少女');

    // Also verify when pack.profile.name was previously customized: renaming the project updates it and persists across reload
    studio.pack.setProfile({ name: '旧名字' });
    await studio.saveProject('蔷薇少女');
    await studio.renameProject(projectId, '水银灯');

    expect(studio.pack.get().profile.name).toBe('水银灯');
    expect(packIdentity(studio.pack.get(), studio.characterName()).name).toBe('水银灯');
    expect(studio.getSnapshot().unsaved).toBe(false);

    // Reload into a fresh Studio instance and verify the renamed character persists
    const reloaded = new Studio();
    await reloaded.openProject(projectId);
    expect(reloaded.characterName()).toBe('水银灯');
    expect(packIdentity(reloaded.pack.get(), reloaded.characterName()).name).toBe('水银灯');
  });

  it('does not mutate the active stage when renaming a different project', async () => {
    const local = createLocalPlatform();
    setPlatform(local);

    const studio = new Studio();
    studio.setModel(fakeModel('角色A'), false, false);
    await studio.saveProject('角色A');
    const idA = studio.getSnapshot().projectId!;

    studio.setModel(fakeModel('角色B'), false, false);
    await studio.saveProject('角色B');
    const idB = studio.getSnapshot().projectId!;

    const revBefore = studio.getSnapshot().projectsRev;
    await studio.renameProject(idA, '角色A-新');

    expect(studio.getSnapshot().projectId).toBe(idB);
    expect(studio.getSnapshot().projectName).toBe('角色B');
    expect(studio.characterName()).toBe('角色B');
    expect(studio.getSnapshot().projectsRev).toBe(revBefore + 1);
  });

  it('supports renaming a single look, reflects it in currentLookName, persists across save/open, and preserves it when adding looks', async () => {
    const local = createLocalPlatform();
    setPlatform(local);

    const studio = new Studio();
    studio.setModel(fakeModel('蔷薇少女'), false, false);
    await studio.saveProject('蔷薇少女');
    const projectId = studio.getSnapshot().projectId!;

    // Single look starts with no custom lookName -> currentLookName() is empty (CharacterCard falls back to "默认形象")
    expect(studio.getSnapshot().looks).toEqual([]);
    expect(studio.currentLookName()).toBe('');

    // Rename the single look
    studio.renameLook('main', '哥特礼服');
    expect(studio.getSnapshot().lookName).toBe('哥特礼服');
    expect(studio.currentLookName()).toBe('哥特礼服');
    expect(studio.looksWithModels()[0].name).toBe('哥特礼服');
    expect(studio.getSnapshot().unsaved).toBe(true);

    // Save and reopen in a fresh Studio instance — single-look name must survive!
    await studio.saveProject('蔷薇少女');
    const reloaded = new Studio();
    await reloaded.openProject(projectId);
    expect(reloaded.getSnapshot().lookName).toBe('哥特礼服');
    expect(reloaded.currentLookName()).toBe('哥特礼服');
    expect(reloaded.looksWithModels()[0].name).toBe('哥特礼服');

    // Adding a second look keeps the first look's custom name
    const secondId = reloaded.addLook(fakeModel('泳装模型'), '泳装');
    expect(secondId).toBeTruthy();
    expect(reloaded.getSnapshot().looks).toEqual([
      { id: 'main', name: '哥特礼服' },
      { id: secondId, name: '泳装' },
    ]);
    expect(reloaded.currentLookName()).toBe('泳装');

    // Switching back to the first look still shows its custom name
    reloaded.switchLook('main');
    expect(reloaded.currentLookName()).toBe('哥特礼服');

    // Promoting the second look to default puts it first, updates characterModel/primaryLookId, and survives save/reload
    reloaded.setDefaultLook(secondId!);
    expect(reloaded.primaryLookId()).toBe(secondId);
    expect(reloaded.getSnapshot().looks.map((l) => l.id)).toEqual([secondId, 'main']);
    expect(reloaded.characterModel()?.name).toBe('泳装模型');
    await reloaded.saveProject('蔷薇少女');
    const afterDefault = new Studio();
    await afterDefault.openProject(projectId);
    expect(afterDefault.primaryLookId()).toBe(secondId);
    await vi.waitFor(() => {
      expect(afterDefault.getSnapshot().looks.map((l) => l.id)).toEqual([secondId, 'main']);
    });
    expect(afterDefault.getSnapshot().lookName).toBe('泳装');

    // Removing the default look promotes the surviving look's name to single-look lookName
    afterDefault.removeLook(secondId!);
    expect(afterDefault.getSnapshot().looks).toEqual([]);
    expect(afterDefault.currentLookName()).toBe('哥特礼服');
    expect(afterDefault.looksWithModels()[0].name).toBe('哥特礼服');
  });

  it('auto-generates a stable LobePet-valid character id and keeps it unchanged across renames and reloads', async () => {
    const local = createLocalPlatform();
    setPlatform(local);

    const studio = new Studio();
    const initialId = studio.pack.get().id;
    expect(initialId).toMatch(/^[a-z0-9-]{3,40}$/);
    expect(initialId.endsWith('-clips')).toBe(false);
    expect(initialId.endsWith('-adult')).toBe(false);

    studio.setModel(fakeModel('89b3ae7b96ba1e4174d525a9feaf8633'), false, false);
    await studio.saveProject('89b3ae7b96ba1e4174d525a9feaf8633');
    const projectId = studio.getSnapshot().projectId!;

    // Renaming via character panel keeps the auto-generated id unchanged even for Chinese names
    await studio.renameCharacter('小樱');
    expect(studio.getSnapshot().projectName).toBe('小樱');
    expect(studio.characterName()).toBe('小樱');
    expect(studio.pack.get().profile.name).toBe('小樱');
    expect(studio.pack.get().id).toBe(initialId);
    expect(packIdentity(studio.pack.get(), studio.characterName())).toEqual({ id: initialId, name: '小樱' });

    // Persists across reload
    const reloaded = new Studio();
    await reloaded.openProject(projectId);
    expect(reloaded.characterName()).toBe('小樱');
    expect(reloaded.pack.get().id).toBe(initialId);

    // Legacy manifests with empty character.id get a deterministic valid id from projectId, while preserving explicit ids
    const draft = new PackDraft(new Controller());
    draft.restore({ id: '', profile: { name: '测试角色' } }, 'prj_AbCdEf123456');
    expect(draft.get().id).toBe(autoCharacterId('prj_AbCdEf123456'));
    expect(draft.get().id).toBe('prj-abcdef123456');

    draft.restore({ id: 'custom-legacy-id', profile: { name: '测试角色' } }, 'prj_AbCdEf123456');
    expect(draft.get().id).toBe('custom-legacy-id');
  });

  it('syncs unsaved/draft character name when renaming via renameCharacter', async () => {
    const local = createLocalPlatform();
    setPlatform(local);

    const studio = new Studio();
    studio.setModel(fakeModel('89b3ae7b96ba1e4174d525a9feaf8633'), false, false);
    const idBefore = studio.pack.get().id;

    await studio.renameCharacter('星野爱');
    expect(studio.getSnapshot().projectId).toBeNull();
    expect(studio.getSnapshot().projectName).toBe('星野爱');
    expect(studio.characterName()).toBe('星野爱');
    expect(studio.getSnapshot().model?.name).toBe('星野爱');
    expect(studio.pack.get().profile.name).toBe('星野爱');
    expect(studio.pack.get().id).toBe(idBefore);
    expect(studio.getSnapshot().unsaved).toBe(true);
  });
});
