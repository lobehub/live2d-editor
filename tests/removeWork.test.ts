import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setPlatform } from '../src/platform/index.ts';
import { createLocalPlatform } from '../src/platform/local.ts';
import type { Model } from '../src/ui/model.ts';
import { Studio } from '../src/ui/runtime.ts';

const fake = { name: 'x', parts: [{ id: 'a' }], rig: { parts: [] }, textures: new Map() } as unknown as Model;

describe('deleting the work on the stage', () => {
  let drafts = 0;
  beforeEach(() => {
    drafts = 0;
    const base = createLocalPlatform();
    setPlatform({ ...base, projects: { ...base.projects, deleteProject: async () => undefined, saveDraft: async (i) => { drafts++; return base.projects.saveDraft(i); } } });
  });
  afterEach(() => vi.unstubAllGlobals());
  it('empties the stage and cancels autosave so the work does not come back', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { method?: string }) => { calls.push(`${init?.method ?? 'GET'} ${url}`); return new Response('{}', { status: 200 }); }));
    const studio = new Studio();
    studio.setDraftsEnabled(true);
    studio.setModel(fake, false, true);
    (studio as unknown as { set: (p: object) => void }).set({ projectId: 'p1', projectName: 'x' });
    await studio.removeProject('p1');
    const s = studio.getSnapshot();
    expect(s.model).toBeNull();
    expect(s.unsaved).toBe(false);
    expect(s.projectId).toBeNull();
    await studio.flushDraft();
    expect(drafts).toBe(0);
    expect(calls).toEqual([]);
  });
});
