import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { cachedSamples, fetchSamples } from '../src/lib/samples.ts';
import { createLocalPlatform } from '../src/platform/local.ts';
import { type DraftRow, type ProjectRow, setPlatform } from '../src/platform/index.ts';
import type { Model } from '../src/ui/model.ts';
import { Studio } from '../src/ui/runtime.ts';
import { clearWorksCache, prefetchWorks, readWorksCache, removeWorkFromCache, writeWorksCache } from '../src/ui/worksCache.ts';

const fakeModel = (name: string): Model => ({
  canvas: { height: 100, width: 100 },
  name,
  parts: [],
  textures: new Map(),
} as unknown as Model);

const proj = (id: string, name: string): ProjectRow => ({
  createdAt: '2026-12-27T00:00:00Z',
  id,
  name,
  parts: 10,
  thumb: 'a'.repeat(64),
  updatedAt: '2026-12-28T00:00:00Z',
  version: 2,
});

const draft = (id: string, name: string): DraftRow => ({
  id,
  name,
  parts: 8,
  thumb: 'b'.repeat(64),
  updatedAt: '2026-12-29T00:00:00Z',
});

describe('character list worksCache & sync samples cache', () => {
  beforeEach(() => {
    clearWorksCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearWorksCache();
    setPlatform(createLocalPlatform());
  });

  it('isolates cached character lists per user and drops removed entries immediately', () => {
    writeWorksCache('user_a', [proj('prj_1', 'Alice'), proj('prj_2', 'Bob')], [draft('prj_3', 'Draft')]);

    expect(readWorksCache('user_a')?.items.map((p) => p.id)).toEqual(['prj_1', 'prj_2']);
    expect(readWorksCache('user_b')).toBeNull();
    expect(readWorksCache(null)).toBeNull();

    removeWorkFromCache('user_a', 'prj_1');
    removeWorkFromCache('user_a', 'prj_3');
    expect(readWorksCache('user_a')?.items.map((p) => p.id)).toEqual(['prj_2']);
    expect(readWorksCache('user_a')?.drafts).toEqual([]);
  });

  it('seeds worksCache during restoreLastWork and clears it on account change', async () => {
    const base = createLocalPlatform();
    const p1 = proj('prj_1', 'Alice');
    const d1 = draft('prj_2', 'WIP');
    setPlatform({
      ...base,
      projects: {
        ...base.projects,
        listDrafts: async () => [d1],
        listProjects: async () => [p1],
      },
    });

    const studio = new Studio();
    studio.openDraft = async (id) => {
      studio.setModel(fakeModel('WIP'), false, false);
      (studio as unknown as { set: (p: object) => void }).set({ draftId: id });
    };
    studio.loadSample = async () => undefined;

    await studio.restoreLastWork('user_a');

    expect(readWorksCache('user_a')).toEqual({ drafts: [d1], items: [p1], userId: 'user_a' });

    // Switching or signing out clears the cached list so another account never sees stale characters
    studio.setActiveUser(null);
    expect(readWorksCache('user_a')).toBeNull();
  });

  it('does not poison worksCache when restoreLastWork encounters a transient list error', async () => {
    const base = createLocalPlatform();
    setPlatform({
      ...base,
      projects: {
        ...base.projects,
        listDrafts: async () => [],
        listProjects: async () => { throw new Error('network error'); },
      },
    });

    const studio = new Studio();
    studio.loadSample = async () => undefined;

    await studio.restoreLastWork('user_a');
    expect(readWorksCache('user_a')).toBeNull();
  });

  it('coalesces concurrent prefetchWorks calls and populates both samples and worksCache', async () => {
    const base = createLocalPlatform();
    const listProjectsSpy = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 15));
      return [proj('prj_prefetched', 'Miko')];
    });
    const listDraftsSpy = vi.fn(async () => [draft('prj_draft', 'Sketch')]);
    setPlatform({
      ...base,
      projects: {
        ...base.projects,
        listDrafts: listDraftsSpy,
        listProjects: listProjectsSpy,
      },
    });

    prefetchWorks('user_a');
    prefetchWorks('user_a');
    await new Promise((r) => setTimeout(r, 40));

    expect(listProjectsSpy).toHaveBeenCalledTimes(1);
    expect(listDraftsSpy).toHaveBeenCalledTimes(1);
    expect(readWorksCache('user_a')?.items.map((p) => p.id)).toEqual(['prj_prefetched']);

    const list = await fetchSamples();
    expect(cachedSamples()).toEqual(list);
  });
});
