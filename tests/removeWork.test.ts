import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ProjectError, setPlatform } from '../src/platform/index.ts';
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

  it('refreshes the character list immediately after deletion without waiting for the next character to finish downloading', async () => {
    const base = createLocalPlatform();
    let releaseNextLoad!: () => void;
    const nextLoadGate = new Promise<void>((resolve) => { releaseNextLoad = resolve; });
    let nextProjectRequested = false;

    setPlatform({
      ...base,
      projects: {
        ...base.projects,
        deleteDraft: async () => undefined,
        deleteProject: async () => undefined,
        getProject: async (id) => {
          nextProjectRequested = true;
          await nextLoadGate;
          throw new ProjectError(`aborted ${id}`, 500);
        },
        listDrafts: async () => [],
        listProjects: async () => [
          { createdAt: '2026-12-27T00:00:00.000Z', id: 'p2', name: 'moon-pianist-ultra', parts: 43, thumb: null, updatedAt: '2026-12-27T00:00:00.000Z', version: 1 },
        ],
      },
    });

    const studio = new Studio();
    studio.setDraftsEnabled(true);
    studio.setModel(fake, false, true);
    (studio as unknown as { set: (p: object) => void }).set({ projectId: 'p1', projectName: '179820161000-320' });
    const revBefore = studio.getSnapshot().projectsRev;

    const removing = studio.removeProject('p1');
    // Let deleteProject + deleteDraft + listProjects + getProject(p2) kick off, while getProject(p2) is still pending
    for (let i = 0; i < 10 && !nextProjectRequested; i++) await new Promise((r) => setTimeout(r, 10));

    expect(nextProjectRequested).toBe(true);
    // The deleted character MUST already be dropped from the list while the next character is still loading in the background
    expect(studio.getSnapshot().projectsRev).toBeGreaterThan(revBefore);

    releaseNextLoad();
    await removing;
  });

  it('recovers cleanly when the server returns 404 Not found (already deleted) instead of leaving a ghost item', async () => {
    const base = createLocalPlatform();
    setPlatform({
      ...base,
      projects: {
        ...base.projects,
        deleteDraft: async () => { throw new ProjectError('Not found', 404); },
        deleteProject: async () => { throw new ProjectError('Not found', 404); },
        listDrafts: async () => [],
        listProjects: async () => [],
      },
    });

    const studio = new Studio();
    studio.setDraftsEnabled(true);
    studio.setModel(fake, false, true);
    (studio as unknown as { set: (p: object) => void }).set({ projectId: 'p1', projectName: '179820161000-320' });
    const revBefore = studio.getSnapshot().projectsRev;

    await expect(studio.removeProject('p1')).resolves.toBeUndefined();
    expect(studio.getSnapshot().projectsRev).toBeGreaterThan(revBefore);
    expect(studio.getSnapshot().projectId).toBeNull();
    expect(studio.getSnapshot().model).toBeNull();
  });

  it('prevents an in-flight autosave or explicit save from resurrecting a deleted character even after another character is opened', async () => {
    const base = createLocalPlatform();
    let releaseSave!: () => void;
    const saveGate = new Promise<void>((resolve) => { releaseSave = resolve; });
    const deleted: string[] = [];

    setPlatform({
      ...base,
      projects: {
        ...base.projects,
        deleteDraft: async () => undefined,
        deleteProject: async (id) => { deleted.push(id); },
        listDrafts: async () => [],
        listProjects: async () => [],
        saveProject: async (input) => {
          await saveGate;
          return { createdAt: '2026-12-27T00:00:00.000Z', id: input.id ?? 'p1', name: input.name, parts: 1, thumb: null, updatedAt: '2026-12-27T00:00:00.000Z', version: 1 };
        },
      },
    });

    const studio = new Studio();
    studio.setDraftsEnabled(true);
    studio.setModel(fake, false, true);
    (studio as unknown as { set: (p: object) => void }).set({ projectId: 'p1', projectName: '179820161000-320' });
    // Stub compose so saveProject doesn't need real canvas textures in Node
    (studio as unknown as { compose: () => Promise<object> }).compose = async () => ({
      files: [],
      manifest: { canvas: { height: 10, width: 10 }, format: 'live2d-studio/1', parts: [] },
      thumb: new Blob(),
    });

    const inFlightSave = studio.saveProject('179820161000-320');
    await new Promise((r) => setTimeout(r, 10));

    // Delete p1 while its save is still in flight, then switch to p2 on stage
    await studio.removeProject('p1');
    const fake2 = { name: 'other', parts: [{ id: 'b' }], rig: { parts: [] }, textures: new Map() } as unknown as Model;
    studio.setModel(fake2, false, false);
    (studio as unknown as { set: (p: object) => void }).set({ projectId: 'p2', projectName: 'other' });

    // Now the stale save for p1 resolves!
    releaseSave();
    const ok = await inFlightSave;

    expect(ok).toBe(false);
    // Must clean up the resurrected p1 on the server and keep p2 on stage
    expect(deleted.filter((id) => id === 'p1').length).toBeGreaterThanOrEqual(2);
    expect(studio.getSnapshot().projectId).toBe('p2');
    expect(studio.getSnapshot().projectName).toBe('other');
  });
});
