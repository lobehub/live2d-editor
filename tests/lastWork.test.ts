import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setPlatform } from '../src/platform/index.ts';
import { createLocalPlatform } from '../src/platform/local.ts';
import { forgetLastWork, readLastLook, readLastWork, writeLastWork } from '../src/ui/lastWork.ts';
import type { Model } from '../src/ui/model.ts';
import { Studio } from '../src/ui/runtime.ts';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() { return map.size; },
    removeItem: (k: string) => { map.delete(k); },
    setItem: (k: string, v: string) => { map.set(k, v); },
  };
}

describe('lastWork storage', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', memoryStorage());
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('scopes remembered character and per-character look by userId', () => {
    writeLastWork('user_a', { id: 'prj_1', kind: 'project', lookId: 'l_winter' });
    writeLastWork('user_b', { id: 'prj_2', kind: 'project', lookId: 'main' });

    expect(readLastWork('user_a')).toEqual({ id: 'prj_1', kind: 'project', lookId: 'l_winter' });
    expect(readLastWork('user_b')).toEqual({ id: 'prj_2', kind: 'project', lookId: 'main' });
    expect(readLastLook('user_a', 'prj_1')).toBe('l_winter');
    expect(readLastLook('user_b', 'prj_1')).toBeUndefined();
  });

  it('preserves each character last look when switching between characters and forgets on delete', () => {
    writeLastWork('user_a', { id: 'prj_1', kind: 'project', lookId: 'l_dress' });
    writeLastWork('user_a', { id: 'prj_2', kind: 'project', lookId: 'main' });

    expect(readLastWork('user_a')).toEqual({ id: 'prj_2', kind: 'project', lookId: 'main' });
    expect(readLastLook('user_a', 'prj_1')).toBe('l_dress');

    forgetLastWork('user_a', 'prj_2');
    expect(readLastWork('user_a')).toBeNull();
    expect(readLastLook('user_a', 'prj_1')).toBe('l_dress');
  });

  it('ignores malformed JSON gracefully', () => {
    localStorage.setItem('l2d-last-work:user_a', '{broken');
    expect(readLastWork('user_a')).toBeNull();
    expect(readLastLook('user_a', 'prj_1')).toBeUndefined();
  });
});

describe('Studio.restoreLastWork', () => {
  const fakeModel = (name: string): Model => ({
    canvas: { height: 16, width: 16 },
    name,
    parts: [{ id: 'body' }],
    rig: { parts: [] },
    textures: new Map(),
  }) as unknown as Model;

  beforeEach(() => {
    vi.stubGlobal('localStorage', memoryStorage());
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('restores the remembered project and switches to its remembered look', async () => {
    const base = createLocalPlatform();
    setPlatform({
      ...base,
      projects: {
        ...base.projects,
        listDrafts: async () => [],
        listProjects: async () => [
          { createdAt: '2026-12-27T00:00:00Z', id: 'prj_saved', name: 'Alice', parts: 1, thumb: null, updatedAt: '2026-12-27T01:00:00Z', version: 1 },
        ],
      },
    });
    writeLastWork('user_a', { id: 'prj_saved', kind: 'project', lookId: 'l_party' });

    const studio = new Studio();
    const opened: { id: string; lookId?: string }[] = [];
    studio.openProject = async (id, _version, lookId) => {
      opened.push({ id, lookId });
      studio.setModel(fakeModel('Alice'), false, false);
      (studio as unknown as { set: (p: object) => void }).set({ lookId: lookId ?? 'main', projectId: id, projectName: 'Alice' });
    };
    const sampleSpy = vi.fn(async () => undefined);
    studio.loadSample = sampleSpy;

    await studio.restoreLastWork('user_a');

    expect(opened).toEqual([{ id: 'prj_saved', lookId: 'l_party' }]);
    expect(studio.getSnapshot().projectId).toBe('prj_saved');
    expect(studio.getSnapshot().lookId).toBe('l_party');
    expect(sampleSpy).not.toHaveBeenCalled();
  });

  it('prefers the pending autosaved draft when the remembered project also has a draft', async () => {
    const base = createLocalPlatform();
    setPlatform({
      ...base,
      projects: {
        ...base.projects,
        listDrafts: async () => [
          { id: 'prj_saved', name: 'Alice', parts: 1, thumb: null, updatedAt: '2026-12-27T02:00:00Z' },
        ],
        listProjects: async () => [
          { createdAt: '2026-12-27T00:00:00Z', id: 'prj_saved', name: 'Alice', parts: 1, thumb: null, updatedAt: '2026-12-27T01:00:00Z', version: 1 },
        ],
      },
    });
    writeLastWork('user_a', { id: 'prj_saved', kind: 'project', lookId: 'l_school' });

    const studio = new Studio();
    const openedDrafts: { id: string; lookId?: string; ofProject?: boolean }[] = [];
    studio.openDraft = async (id, ofProject, lookId) => {
      openedDrafts.push({ id, lookId, ofProject });
      studio.setModel(fakeModel('Alice'), false, true);
      (studio as unknown as { set: (p: object) => void }).set({ draftId: id, lookId: lookId ?? 'main', projectId: ofProject ? id : null, projectName: 'Alice' });
    };
    studio.loadSample = vi.fn(async () => undefined);

    await studio.restoreLastWork('user_a');

    expect(openedDrafts).toEqual([{ id: 'prj_saved', lookId: 'l_school', ofProject: true }]);
  });

  it('opens the user most recently updated work when signed in with no localStorage record yet', async () => {
    const base = createLocalPlatform();
    setPlatform({
      ...base,
      projects: {
        ...base.projects,
        listDrafts: async () => [],
        listProjects: async () => [
          { createdAt: '2026-12-25T00:00:00Z', id: 'prj_old', name: 'Old', parts: 1, thumb: null, updatedAt: '2026-12-25T00:00:00Z', version: 1 },
          { createdAt: '2026-12-27T00:00:00Z', id: 'prj_new', name: 'New', parts: 1, thumb: null, updatedAt: '2026-12-27T12:00:00Z', version: 1 },
        ],
      },
    });

    const studio = new Studio();
    const opened: string[] = [];
    studio.openProject = async (id) => {
      opened.push(id);
      studio.setModel(fakeModel('New'), false, false);
      (studio as unknown as { set: (p: object) => void }).set({ projectId: id, projectName: 'New' });
    };
    const sampleSpy = vi.fn(async () => undefined);
    studio.loadSample = sampleSpy;

    await studio.restoreLastWork('user_a');

    expect(opened).toEqual(['prj_new']);
    expect(sampleSpy).not.toHaveBeenCalled();
  });

  it('respects an explicitly remembered built-in sample even when signed in with projects', async () => {
    const base = createLocalPlatform();
    const listProjectsSpy = vi.fn(async () => [
      { createdAt: '2026-12-27T00:00:00Z', id: 'prj_1', name: 'Alice', parts: 1, thumb: null, updatedAt: '2026-12-27T12:00:00Z', version: 1 },
    ]);
    setPlatform({ ...base, projects: { ...base.projects, listDrafts: async () => [], listProjects: listProjectsSpy } });
    writeLastWork('user_a', { id: 'minimax', kind: 'sample', lookId: 'main' });

    const studio = new Studio();
    const loadedSamples: (string | undefined)[] = [];
    studio.loadSample = async (id) => {
      loadedSamples.push(id);
      studio.setModel(fakeModel(id ?? 'default'), false, false);
    };

    await studio.restoreLastWork('user_a');

    expect(loadedSamples).toEqual(['minimax']);
    expect(listProjectsSpy).not.toHaveBeenCalled();
  });

  it('falls back to the default sample when signed out or when restoring fails', async () => {
    const base = createLocalPlatform();
    setPlatform({ ...base, projects: { ...base.projects, listDrafts: async () => [], listProjects: async () => [] } });

    const studio = new Studio();
    const loadedSamples: (string | undefined)[] = [];
    studio.loadSample = async (id) => {
      loadedSamples.push(id);
      studio.setModel(fakeModel(id ?? 'default'), false, false);
    };

    await studio.restoreLastWork(null);
    expect(loadedSamples).toEqual([undefined]);
  });

  it('remembers lookId when switching looks on an open character', () => {
    const studio = new Studio();
    studio.setActiveUser('user_a');
    studio.setModel(fakeModel('Alice'), false, false);
    (studio as unknown as { set: (p: object) => void }).set({ projectId: 'prj_alice', projectName: 'Alice' });
    studio.addLook(fakeModel('Alice Dress'), 'Dress');
    const dressId = studio.getSnapshot().lookId;

    expect(dressId).not.toBe('main');
    expect(readLastWork('user_a')).toEqual({ id: 'prj_alice', kind: 'project', lookId: dressId });

    studio.switchLook('main');
    expect(readLastWork('user_a')).toEqual({ id: 'prj_alice', kind: 'project', lookId: 'main' });

    studio.switchLook(dressId);
    expect(readLastWork('user_a')).toEqual({ id: 'prj_alice', kind: 'project', lookId: dressId });
  });

  it('preserves pendingLooks inside guard() so reopening a multi-look project restores looks and switches to the remembered look', async () => {
    const studio = new Studio();
    studio.setActiveUser('user_a');
    const mainModel = fakeModel('Naifu');
    const winterModel = fakeModel('Winter Coat');
    const internal = studio as unknown as {
      guard: (label: string, fn: () => Promise<Model>, openInspector: boolean, pristine: boolean, after: (m: Model) => void) => Promise<void>;
      pendingLookName: string;
      pendingLooks: { id: string; model: Model; name: string }[];
      restoreLooks: () => void;
    };

    await internal.guard('', async () => {
      internal.pendingLookName = 'Default';
      internal.pendingLooks = [{ id: 'l_winter', model: winterModel, name: 'Winter Coat' }];
      return mainModel;
    }, false, true, () => {
      internal.restoreLooks();
      (studio as unknown as { set: (p: object) => void }).set({ projectId: 'prj_naifu', projectName: 'Naifu' });
      studio.switchLook('l_winter');
    });

    expect(studio.getSnapshot().message?.text).toContain('Naifu');
    expect(studio.getSnapshot().looks).toEqual([
      { id: 'main', name: 'Default' },
      { id: 'l_winter', name: 'Winter Coat' },
    ]);
    expect(studio.getSnapshot().lookId).toBe('l_winter');
    expect(studio.getSnapshot().model).toBe(winterModel);
  });
});
