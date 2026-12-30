import { describe, expect, it, vi } from 'vitest';

import { setPlatform } from '../src/platform/index.ts';
import { createLocalPlatform } from '../src/platform/local.ts';
import { saveButtonState } from '../src/ui/components/TopBar.tsx';
import type { Model } from '../src/ui/model.ts';
import { Studio } from '../src/ui/runtime.ts';

const fake = { name: 'x', parts: [], rig: { parts: [] }, textures: new Map() } as unknown as Model;

describe('unsaved model', () => {
  it('asks before a new load replaces a model that was never exported, and keeps it on cancel', async () => {
    const studio = new Studio();
    studio.setModel(fake, false, true);
    expect(studio.getSnapshot().unsaved).toBe(true);
    await studio.loadSample();
    expect(studio.getSnapshot().confirmLoad).toBe(true);
    expect(studio.getSnapshot().loading).toBe(false);
    await studio.resolveLoad('cancel');
    expect(studio.getSnapshot().confirmLoad).toBe(false);
    expect(studio.getSnapshot().model).toBe(fake);
    expect(studio.getSnapshot().unsaved).toBe(true);
  });
  it('a pristine model (the built-in sample) is replaced without asking', async () => {
    const studio = new Studio();
    studio.setModel(fake, false, false);
    expect(studio.getSnapshot().unsaved).toBe(false);
    await studio.loadSample().catch(() => undefined);
    expect(studio.getSnapshot().confirmLoad).toBe(false);
  });
});

describe('save button state', () => {
  it('disables and shows saved when linked to a project with no unsaved changes', () => {
    expect(saveButtonState({ projectId: 'p1', saving: null, unsaved: false })).toEqual({
      disabled: true,
      labelKey: 'proj.savedShort',
      loading: false,
      primary: false,
      saved: true,
      titleKey: 'proj.saved',
    });
  });

  it('re-enables as primary once a saved project has unsaved changes', () => {
    expect(saveButtonState({ projectId: 'p1', saving: null, unsaved: true })).toEqual({
      disabled: false,
      labelKey: 'proj.updateShort',
      loading: false,
      primary: true,
      saved: false,
      titleKey: 'proj.update',
    });
  });

  it('keeps save enabled for a pristine sample not yet saved as a project', () => {
    expect(saveButtonState({ projectId: null, saving: null, unsaved: false })).toEqual({
      disabled: false,
      labelKey: 'proj.saveShort',
      loading: false,
      primary: false,
      saved: false,
      titleKey: 'proj.save',
    });
  });

  it('disables with loading while a save is in progress', () => {
    expect(saveButtonState({ projectId: 'p1', saving: { done: 1, total: 3 }, unsaved: true })).toEqual({
      disabled: true,
      labelKey: 'proj.saving',
      loading: true,
      primary: true,
      saved: false,
      titleKey: 'proj.update',
    });
  });

  it('keeps unsaved true when edits occur while saveProject is in flight', async () => {
    let finishSave!: () => void;
    const base = createLocalPlatform();
    setPlatform({
      ...base,
      projects: {
        ...base.projects,
        saveProject: vi.fn(async (input) => {
          await new Promise<void>((r) => { finishSave = r; });
          return {
            createdAt: '2026-01-01T00:00:00Z',
            id: input.id ?? 'p1',
            name: input.name,
            parts: 0,
            thumb: '',
            updatedAt: '2026-01-01T00:00:00Z',
            version: 1,
          };
        }),
      },
    });
    const studio = new Studio();
    studio.setModel(fake, false, true);
    vi.spyOn(studio as unknown as { compose: () => Promise<object> }, 'compose').mockResolvedValue({ files: [], manifest: { parts: [] }, thumb: new Blob() });

    const saving = studio.saveProject('Hero');
    await Promise.resolve();
    expect(studio.getSnapshot().saving).not.toBeNull();

    // Edit arrives while save is still in flight
    studio.pack.onEdit?.();
    finishSave();
    await saving;

    const snap = studio.getSnapshot();
    expect(snap.projectId).toBe('p1');
    expect(snap.saving).toBeNull();
    expect(snap.unsaved).toBe(true);
    expect(saveButtonState(snap).disabled).toBe(false);

    // Subsequent save with no concurrent edits marks it saved and disables the button
    const saving2 = studio.saveProject('Hero');
    await Promise.resolve();
    finishSave();
    await saving2;

    const snap2 = studio.getSnapshot();
    expect(snap2.unsaved).toBe(false);
    expect(saveButtonState(snap2)).toMatchObject({ disabled: true, labelKey: 'proj.savedShort', saved: true });
  });
});

describe('autosave on split settle and before switching works', () => {
  const nonEmptyModel = { name: 'goth', parts: [{ id: 'body' }], rig: { parts: [] }, textures: new Map() } as unknown as Model;

  it('settleSplit flushes immediately once an in-flight initial save finishes instead of waiting 30s', async () => {
    let finishFirst!: () => void;
    const savedCalls: { auto?: boolean; id?: string; name: string }[] = [];
    const base = createLocalPlatform();
    setPlatform({
      ...base,
      projects: {
        ...base.projects,
        saveProject: vi.fn(async (input) => {
          savedCalls.push({ auto: input.auto, id: input.id, name: input.name });
          if (savedCalls.length === 1) await new Promise<void>((r) => { finishFirst = r; });
          return {
            createdAt: '2026-01-01T00:00:00Z',
            id: input.id ?? 'prj_goth000001',
            name: input.name,
            parts: 1,
            thumb: '',
            updatedAt: '2026-01-01T00:00:00Z',
            version: savedCalls.length,
          };
        }),
      },
    });
    const studio = new Studio();
    studio.setDraftsEnabled(true);
    studio.setModel(nonEmptyModel, false, true);
    vi.spyOn(studio as unknown as { compose: () => Promise<object> }, 'compose').mockResolvedValue({ files: [], manifest: { parts: [] }, thumb: new Blob() });

    const initialSave = studio.saveProject('goth');
    await Promise.resolve();

    // New split layer arrives and settles while the initial save is still uploading
    studio.pack.onEdit?.();
    studio.settleSplit();

    finishFirst();
    await initialSave;
    // Allow immediate follow-up autosave microtasks to finish
    await new Promise((r) => setTimeout(r, 10));

    expect(savedCalls).toEqual([
      { auto: undefined, id: undefined, name: 'goth' },
      { auto: true, id: 'prj_goth000001', name: 'goth' },
    ]);
    expect(studio.getSnapshot().unsaved).toBe(false);
  });

  it('flushes unsaved project edits before switching characters instead of prompting', async () => {
    const saveProjectMock = vi.fn(async (input) => ({
      createdAt: '2026-01-01T00:00:00Z',
      id: input.id ?? 'prj_goth000001',
      name: input.name,
      parts: 1,
      thumb: '',
      updatedAt: '2026-01-01T00:00:00Z',
      version: 2,
    }));
    const base = createLocalPlatform();
    setPlatform({ ...base, projects: { ...base.projects, saveProject: saveProjectMock } });

    const studio = new Studio();
    studio.setDraftsEnabled(true);
    studio.setModel(nonEmptyModel, false, true);
    vi.spyOn(studio as unknown as { compose: () => Promise<object> }, 'compose').mockResolvedValue({ files: [], manifest: { parts: [] }, thumb: new Blob() });
    await studio.saveProject('goth');
    // Make an edit so unsaved=true with a pending 30s timer
    studio.pack.onEdit?.();
    expect(studio.getSnapshot().unsaved).toBe(true);

    // Switching characters flushes automatically without popping confirmLoad
    await studio.loadSample().catch(() => undefined);
    expect(studio.getSnapshot().confirmLoad).toBe(false);
    expect(saveProjectMock).toHaveBeenCalledTimes(2);
    expect(saveProjectMock.mock.calls[1][0].auto).toBe(true);
  });

  it('resolveLoad("save") saves to project before running pending load, and aborts if save fails', async () => {
    let shouldFail = true;
    const base = createLocalPlatform();
    setPlatform({
      ...base,
      projects: {
        ...base.projects,
        saveProject: vi.fn(async (input) => {
          if (shouldFail) throw new Error('network down');
          return {
            createdAt: '2026-01-01T00:00:00Z',
            id: input.id ?? 'prj_goth000001',
            name: input.name,
            parts: 1,
            thumb: '',
            updatedAt: '2026-01-01T00:00:00Z',
            version: 1,
          };
        }),
      },
    });
    const studio = new Studio();
    studio.setModel(nonEmptyModel, false, true);
    vi.spyOn(studio as unknown as { compose: () => Promise<object> }, 'compose').mockResolvedValue({ files: [], manifest: { parts: [] }, thumb: new Blob() });

    const nextLoad = vi.fn(async () => {});
    await studio.confirmReplace(nextLoad);
    expect(studio.getSnapshot().confirmLoad).toBe(true);

    await studio.resolveLoad('save');
    expect(nextLoad).not.toHaveBeenCalled();
    expect(studio.getSnapshot().model).toBe(nonEmptyModel);

    shouldFail = false;
    await studio.confirmReplace(nextLoad);
    await studio.resolveLoad('save');
    expect(nextLoad).toHaveBeenCalledTimes(1);
    expect(studio.getSnapshot().projectId).toBe('prj_goth000001');
  });

  it('preserves heldSplit when live splitProvider has not restored layers yet', () => {
    const studio = new Studio();
    const dummyFile = new File(['x'], 'body.png', { type: 'image/png' });
    const dummySource = new Blob(['src'], { type: 'image/png' });
    (studio as unknown as { heldSplit: unknown }).heldSplit = {
      layers: [{ file: dummyFile, id: 'body' }],
      source: dummySource,
      tierId: 'ultra',
    };
    studio.splitProvider = () => ({ layers: [], source: dummySource, tierId: 'standard' });

    const out = (studio as unknown as { splitFiles: () => { meta: { layers: { id: string }[]; tier: string } | null } }).splitFiles();
    expect(out.meta?.tier).toBe('ultra');
    expect(out.meta?.layers.map((l) => l.id)).toEqual(['body']);
  });

  it('exposes live autosave progress on snapshot.saving with auto=true and labels TopBar as proj.autoSaving', async () => {
    let release!: () => void;
    let capturedOnProgress: ((done: number, total: number) => void) | undefined;
    const base = createLocalPlatform();
    setPlatform({
      ...base,
      projects: {
        ...base.projects,
        saveProject: vi.fn(async (input) => {
          capturedOnProgress = input.onProgress;
          await new Promise<void>((r) => { release = r; });
          return {
            createdAt: '2026-01-01T00:00:00Z',
            id: input.id ?? 'prj_goth000001',
            name: input.name,
            parts: 1,
            thumb: '',
            updatedAt: '2026-01-01T00:00:00Z',
            version: 2,
          };
        }),
      },
    });
    const studio = new Studio();
    studio.setDraftsEnabled(true);
    studio.setModel(nonEmptyModel, false, true);
    (studio as unknown as { set: (p: object) => void }).set({ projectId: 'prj_goth000001', projectName: 'goth' });
    vi.spyOn(studio as unknown as { compose: () => Promise<object> }, 'compose').mockResolvedValue({ files: [], manifest: { parts: [] }, thumb: new Blob() });

    const flushing = studio.flushDraft();
    await new Promise((r) => setTimeout(r, 10));

    expect(studio.getSnapshot().saving).toEqual({ auto: true, done: 0, total: 2 });
    expect(saveButtonState(studio.getSnapshot())).toMatchObject({ disabled: true, labelKey: 'proj.autoSaving', loading: true });

    capturedOnProgress?.(1, 2);
    expect(studio.getSnapshot().saving).toEqual({ auto: true, done: 1, total: 2 });

    release();
    await flushing;

    expect(studio.getSnapshot().saving).toBeNull();
    expect(studio.getSnapshot().unsaved).toBe(false);
  });

  it('coalesces manual saveProject with an in-flight autosave instead of firing duplicate parallel uploads', async () => {
    let release!: () => void;
    const saveProjectMock = vi.fn(async (input) => {
      await new Promise<void>((r) => { release = r; });
      return {
        createdAt: '2026-01-01T00:00:00Z',
        id: input.id ?? 'prj_goth000001',
        name: input.name,
        parts: 1,
        thumb: '',
        updatedAt: '2026-01-01T00:00:00Z',
        version: 2,
      };
    });
    const base = createLocalPlatform();
    setPlatform({ ...base, projects: { ...base.projects, saveProject: saveProjectMock } });

    const studio = new Studio();
    studio.setDraftsEnabled(true);
    studio.setModel(nonEmptyModel, false, true);
    (studio as unknown as { set: (p: object) => void }).set({ projectId: 'prj_goth000001', projectName: 'goth' });
    vi.spyOn(studio as unknown as { compose: () => Promise<object> }, 'compose').mockResolvedValue({ files: [], manifest: { parts: [] }, thumb: new Blob() });

    const flushing = studio.flushDraft();
    await new Promise((r) => setTimeout(r, 10));
    expect(saveProjectMock).toHaveBeenCalledTimes(1);

    // User clicks Save while autosave is already uploading the exact same state
    const manual = studio.saveProject('goth');
    await Promise.resolve();
    expect(saveProjectMock).toHaveBeenCalledTimes(1);

    release();
    await flushing;
    await expect(manual).resolves.toBe(true);
    expect(saveProjectMock).toHaveBeenCalledTimes(1);
    expect(studio.getSnapshot().unsaved).toBe(false);
  });

  it('retries autosave with backoff after a transient failure instead of giving up permanently', async () => {
    vi.useFakeTimers();
    try {
      let attempts = 0;
      const saveProjectMock = vi.fn(async (input) => {
        attempts++;
        if (attempts === 1) throw new DOMException('signal timed out', 'TimeoutError');
        return {
          createdAt: '2026-01-01T00:00:00Z',
          id: input.id ?? 'prj_goth000001',
          name: input.name,
          parts: 1,
          thumb: '',
          updatedAt: '2026-01-01T00:00:00Z',
          version: 2,
        };
      });
      const base = createLocalPlatform();
      setPlatform({ ...base, projects: { ...base.projects, saveProject: saveProjectMock } });

      const studio = new Studio();
      studio.setDraftsEnabled(true);
      studio.setModel(nonEmptyModel, false, true);
      (studio as unknown as { set: (p: object) => void }).set({ projectId: 'prj_goth000001', projectName: 'goth' });
      vi.spyOn(studio as unknown as { compose: () => Promise<object> }, 'compose').mockResolvedValue({ files: [], manifest: { parts: [] }, thumb: new Blob() });

      await studio.flushDraft();
      expect(attempts).toBe(1);
      expect(studio.getSnapshot().saving).toBeNull();
      expect(studio.getSnapshot().unsaved).toBe(true);

      // Without any further user edits, backoff timer automatically retries and succeeds
      await vi.advanceTimersByTimeAsync(15_000);
      expect(attempts).toBe(2);
      expect(studio.getSnapshot().unsaved).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
