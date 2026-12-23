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
