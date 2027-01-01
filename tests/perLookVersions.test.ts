import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RawImage } from '../src/core/types.ts';
import {
  extractLookSnapshots,
  lookSnapshotFingerprint,
  mergeLookIntoProjectManifest,
  primaryLookIdOf,
} from '../src/platform/contract.ts';
import { setPlatform } from '../src/platform/index.ts';
import { createLocalPlatform } from '../src/platform/local.ts';
import { memoryDb } from '../src/platform/localDb.ts';
import * as imageio from '../src/ui/imageio.ts';
import * as modelMod from '../src/ui/model.ts';
import type { Model } from '../src/ui/model.ts';
import { Studio } from '../src/ui/runtime.ts';

const png = (n: number) => new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, n])], { type: 'image/png' });
const h = (ch: string) => ch.repeat(64);

function fakeRaw(w = 8, hPx = 8): RawImage {
  const data = new Uint8ClampedArray(w * hPx * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 200;
    data[i + 1] = 180;
    data[i + 2] = 160;
    data[i + 3] = 255;
  }
  return { data, height: hPx, width: w };
}

function fakeModel(name: string, partIds: string[] = ['body']): Model {
  const parts = partIds.map((id, i) => ({ id, image: fakeRaw(), x: 0, y: 0, z: i }));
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

describe('lookVersions pure helpers', () => {
  it('computes key-order-independent fingerprints ignoring character metadata and look display names', () => {
    const m1 = {
      canvas: { height: 100, width: 80 },
      character: { profile: { description: 'old bio', name: 'A' } },
      lookName: '日常服',
      looks: [
        {
          canvas: { height: 120, width: 90 },
          id: 'l_maid',
          name: '女仆装',
          parts: [{ file: 'l_maid-body.png', hash: h('2'), id: 'body', x: 0, y: 0 }],
          thumb: h('3'),
        },
      ],
      name: 'Char A',
      parts: [{ file: 'body.png', hash: h('1'), id: 'body', x: 0, y: 0 }],
      voice: [{ file: 'v1.mp3', hash: h('9'), text: 'hi' }],
    };
    const m2 = {
      canvas: { width: 80, height: 100 },
      character: { profile: { description: 'new bio', name: 'B' } },
      lookName: '改名后的日常服',
      looks: [
        {
          canvas: { width: 90, height: 120 },
          id: 'l_maid',
          name: '改名后的女仆装',
          parts: [{ y: 0, x: 0, id: 'body', hash: h('2'), file: 'l_maid-body.png' }],
          thumb: h('3'),
        },
      ],
      name: 'Char B',
      parts: [{ y: 0, x: 0, id: 'body', hash: h('1'), file: 'body.png' }],
      voice: [{ file: 'v2.mp3', hash: h('8'), text: 'hello' }],
    };
    const s1 = extractLookSnapshots(m1, h('0'));
    const s2 = extractLookSnapshots(m2, h('0'));
    expect(s1.map((s) => s.lookId)).toEqual(['main', 'l_maid']);
    expect(s1[0].fingerprint).toBe(s2[0].fingerprint);
    expect(s1[1].fingerprint).toBe(s2[1].fingerprint);
    // Changing a part hash changes ONLY that look's fingerprint
    const s3 = extractLookSnapshots({
      ...m2,
      looks: [{ ...m2.looks[0], parts: [{ file: 'l_maid-body.png', hash: h('4'), id: 'body', x: 0, y: 0 }] }],
    }, h('0'));
    expect(s3[0].fingerprint).toBe(s1[0].fingerprint);
    expect(s3[1].fingerprint).not.toBe(s1[1].fingerprint);
  });

  it('merges a single restored look without disturbing other looks, character settings, or look display names', () => {
    const current = {
      canvas: { height: 100, width: 80 },
      character: { profile: { description: 'keep me', name: '莉莉安' } },
      lookName: '蔷薇女仆',
      looks: [
        {
          canvas: { height: 120, width: 90 },
          id: 'l_sleep',
          name: '睡衣（新名）',
          parts: [{ file: 'l_sleep-body.png', hash: h('b'), id: 'body', x: 0, y: 0 }],
          thumb: h('c'),
        },
      ],
      name: '莉莉安',
      parts: [{ file: 'body.png', hash: h('a'), id: 'body', x: 0, y: 0 }],
      voice: [{ file: 'v1.mp3', hash: h('d'), text: '晚安' }],
    };

    const oldSleep = {
      canvas: { height: 120, width: 90 },
      lookId: 'l_sleep',
      name: '旧睡衣名',
      parts: [{ file: 'body.png', hash: h('e'), id: 'body', x: 1, y: 2 }],
    };
    const mergedSecondary = mergeLookIntoProjectManifest(current, h('1'), 'l_sleep', oldSleep, h('f'));
    expect(mergedSecondary).not.toBeNull();
    // Primary look, character, voice, and secondary's renamed display label stay intact
    expect(mergedSecondary!.thumb).toBe(h('1'));
    expect((mergedSecondary!.manifest.parts as { hash: string }[])[0].hash).toBe(h('a'));
    expect(mergedSecondary!.manifest.character).toEqual(current.character);
    expect(mergedSecondary!.manifest.voice).toEqual(current.voice);
    const restoredSleep = (mergedSecondary!.manifest.looks as { id: string; name: string; parts: { file: string; hash: string }[]; thumb: string }[])[0];
    expect(restoredSleep.name).toBe('睡衣（新名）');
    expect(restoredSleep.parts[0]).toMatchObject({ file: 'l_sleep-body.png', hash: h('e') });
    expect(restoredSleep.thumb).toBe(h('f'));

    // Restoring primary look keeps l_sleep and character/voice intact
    const oldMain = {
      canvas: { height: 100, width: 80 },
      lookId: 'main',
      parts: [{ file: 'body.png', hash: h('9'), id: 'body', x: 0, y: 0 }],
    };
    const mergedPrimary = mergeLookIntoProjectManifest(current, h('1'), 'main', oldMain, h('8'));
    expect(mergedPrimary).not.toBeNull();
    expect(mergedPrimary!.thumb).toBe(h('8'));
    expect((mergedPrimary!.manifest.parts as { hash: string }[])[0].hash).toBe(h('9'));
    expect(mergedPrimary!.manifest.looks).toEqual(current.looks);
    expect(mergedPrimary!.manifest.character).toEqual(current.character);
    expect(mergedPrimary!.manifest.voice).toEqual(current.voice);
    expect(primaryLookIdOf({ lookId: 'l_sleep' })).toBe('l_sleep');
    expect(lookSnapshotFingerprint({ lookId: 'l_sleep', manifest: oldSleep, thumb: h('f') })).toBeTruthy();
  });
});

describe('local platform per-look version history', () => {
  beforeEach(() => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x' }));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('tracks versions independently per look, skips character-only edits, and restores one look without affecting others', async () => {
    const db = memoryDb();
    const p = createLocalPlatform({ db });

    // v1 of main look
    const saved = await p.projects.saveProject({
      files: [{ blob: png(1), name: 'body.png' }],
      manifest: {
        canvas: { height: 10, width: 10 },
        character: { profile: { description: 'v1', name: '莉莉安' } },
        lookName: '日常',
        parts: [{ file: 'body.png', id: 'body', x: 0, y: 0 }],
      },
      name: '莉莉安',
      thumb: png(101),
    });
    expect((await p.projects.listVersions(saved.id, 'main')).map((v) => [v.version, v.current])).toEqual([[1, true]]);

    // Renaming character or editing character description / voice creates ZERO new versions on main
    await p.projects.renameProject(saved.id, '蔷薇少女');
    await p.projects.saveProject({
      auto: true,
      files: [{ blob: png(1), name: 'body.png' }],
      id: saved.id,
      manifest: {
        canvas: { height: 10, width: 10 },
        character: { profile: { description: 'updated bio', name: '蔷薇少女' } },
        lookName: '改名后的日常',
        parts: [{ file: 'body.png', id: 'body', x: 0, y: 0 }],
      },
      name: '蔷薇少女',
      thumb: png(101),
    });
    expect((await p.projects.listVersions(saved.id, 'main')).map((v) => v.version)).toEqual([1]);

    // Adding a second look `l_maid` creates v1 on `l_maid` while keeping `main` at v1
    await p.projects.saveProject({
      files: [
        { blob: png(1), name: 'body.png' },
        { blob: png(2), name: 'l_maid-body.png' },
        { blob: png(202), name: 'l_maid-thumb.png' },
      ],
      id: saved.id,
      manifest: {
        canvas: { height: 10, width: 10 },
        character: { profile: { description: 'updated bio', name: '蔷薇少女' } },
        lookName: '改名后的日常',
        looks: [{
          canvas: { height: 10, width: 10 },
          id: 'l_maid',
          name: '女仆装',
          parts: [{ file: 'l_maid-body.png', id: 'body', x: 0, y: 0 }],
          thumb: 'l_maid-thumb.png',
        }],
        parts: [{ file: 'body.png', id: 'body', x: 0, y: 0 }],
      },
      name: '蔷薇少女',
      thumb: png(101),
    });
    expect((await p.projects.listVersions(saved.id, 'main')).map((v) => v.version)).toEqual([1]);
    expect((await p.projects.listVersions(saved.id, 'l_maid')).map((v) => [v.version, v.current, v.parts])).toEqual([[1, true, 1]]);

    // Editing `l_maid` creates v2 ONLY on `l_maid`
    await p.projects.saveProject({
      files: [
        { blob: png(1), name: 'body.png' },
        { blob: png(3), name: 'l_maid-body.png' },
        { blob: png(4), name: 'l_maid-hat.png' },
        { blob: png(203), name: 'l_maid-thumb.png' },
      ],
      id: saved.id,
      lookId: 'l_maid',
      manifest: {
        canvas: { height: 10, width: 10 },
        character: { profile: { description: 'updated bio', name: '蔷薇少女' } },
        lookName: '改名后的日常',
        looks: [{
          canvas: { height: 10, width: 10 },
          id: 'l_maid',
          name: '女仆装',
          parts: [
            { file: 'l_maid-body.png', id: 'body', x: 0, y: 0 },
            { file: 'l_maid-hat.png', id: 'hat', x: 0, y: 0 },
          ],
          thumb: 'l_maid-thumb.png',
        }],
        parts: [{ file: 'body.png', id: 'body', x: 0, y: 0 }],
      },
      name: '蔷薇少女',
      note: '加了发饰',
      thumb: png(101),
    });
    expect((await p.projects.listVersions(saved.id, 'main')).map((v) => v.version)).toEqual([1]);
    expect((await p.projects.listVersions(saved.id, 'l_maid')).map((v) => [v.version, v.note, v.parts])).toEqual([
      [2, '加了发饰', 2],
      [1, '', 1],
    ]);

    // Restoring `l_maid` to v1 creates `l_maid` v3 without touching `main` or character bio!
    const restored = await p.projects.restoreVersion(saved.id, 1, 'l_maid');
    expect(restored.lookVersion).toBe(3);
    expect((await p.projects.listVersions(saved.id, 'main')).map((v) => v.version)).toEqual([1]);
    expect((await p.projects.listVersions(saved.id, 'l_maid')).map((v) => [v.version, v.note, v.parts])).toEqual([
      [3, 'Restored from v1', 1],
      [2, '加了发饰', 2],
      [1, '', 1],
    ]);
    const latest = await p.projects.getProject(saved.id);
    expect(latest.name).toBe('蔷薇少女');
    expect((latest.manifest.character as { profile: { description: string } }).profile.description).toBe('updated bio');
    expect(((latest.manifest.looks as { parts: unknown[] }[])[0]).parts).toHaveLength(1);
    // Refuses to delete current version of l_maid (v3), allows deleting v2
    await expect(p.projects.removeVersion(saved.id, 3, 'l_maid')).rejects.toThrow('current version');
    await p.projects.removeVersion(saved.id, 2, 'l_maid');
    expect((await p.projects.listVersions(saved.id, 'l_maid')).map((v) => v.version)).toEqual([3, 1]);
  });

  it('auto-migrates legacy StoredProject.versions into primary look history', async () => {
    const db = memoryDb();
    await db.put('projects', 'prj_legacy0001', {
      createdAt: '2026-12-01T00:00:00Z',
      id: 'prj_legacy0001',
      name: 'OldChar',
      updatedAt: '2026-12-02T00:00:00Z',
      versions: [
        {
          auto: false,
          createdAt: '2026-12-01T00:00:00Z',
          files: { 'body.png': h('1'), 'thumb.png': h('2') },
          manifest: { canvas: { height: 10, width: 10 }, parts: [{ file: 'body.png', hash: h('1'), id: 'body', x: 0, y: 0 }] },
          note: 'first',
          parts: 1,
          pinned: true,
          thumb: h('2'),
          version: 1,
        },
        {
          auto: false,
          createdAt: '2026-12-02T00:00:00Z',
          files: { 'body.png': h('3'), 'thumb.png': h('4') },
          manifest: {
            canvas: { height: 10, width: 10 },
            looks: [{ canvas: { height: 10, width: 10 }, id: 'l_alt', name: 'Alt', parts: [{ file: 'l_alt-body.png', hash: h('5'), id: 'body', x: 0, y: 0 }], thumb: h('6') }],
            parts: [{ file: 'body.png', hash: h('3'), id: 'body', x: 0, y: 0 }],
          },
          note: 'second',
          parts: 1,
          pinned: false,
          thumb: h('4'),
          version: 2,
        },
      ],
    });
    const p = createLocalPlatform({ db });
    const mainVers = await p.projects.listVersions('prj_legacy0001', 'main');
    expect(mainVers.map((v) => [v.version, v.note, v.pinned, v.current])).toEqual([
      [2, 'second', false, true],
      [1, 'first', true, false],
    ]);
    const altVers = await p.projects.listVersions('prj_legacy0001', 'l_alt');
    expect(altVers.map((v) => [v.version, v.current, v.thumb])).toEqual([[1, true, h('6')]]);
  });
});

describe('Studio.openLookVersion isolation', () => {
  beforeEach(() => {
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    vi.spyOn(imageio, 'blobToRaw').mockImplementation(async () => fakeRaw());
    vi.spyOn(modelMod, 'layeredModel').mockImplementation((name, entries) =>
      fakeModel(name, entries.map((e) => e.name.replace(/^[^-]+-/, '').replace(/\.png$/, ''))),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('replaces only the target look on stage without resetting other looks or character profile', async () => {
    const base = createLocalPlatform();
    setPlatform({
      ...base,
      projects: {
        ...base.projects,
        fetchProjectFile: async () => new Blob(['png'], { type: 'image/png' }),
        getProject: async (id, version, lookId) => {
          if (lookId === 'l_maid' && version === 1) {
            return {
              createdAt: '2027-01-01T00:00:00Z',
              id,
              manifest: {
                canvas: { height: 16, width: 16 },
                lookId: 'l_maid',
                name: '女仆装',
                parts: [{ file: 'l_maid-oldbody.png', id: 'oldbody', x: 0, y: 0, z: 0 }],
              } as never,
              name: '莉莉安',
              parts: 1,
              thumb: null,
              updatedAt: '2027-01-01T00:00:00Z',
              version: 1,
            };
          }
          return {
            createdAt: '2027-01-01T00:00:00Z',
            id,
            manifest: {
              canvas: { height: 16, width: 16 },
              character: { profile: { description: '温柔大小姐', name: '莉莉安' } },
              lookName: '日常',
              looks: [{
                canvas: { height: 16, width: 16 },
                id: 'l_maid',
                name: '女仆装',
                parts: [
                  { file: 'l_maid-body.png', id: 'body', x: 0, y: 0, z: 0 },
                  { file: 'l_maid-hat.png', id: 'hat', x: 0, y: 0, z: 1 },
                ],
              }],
              name: '莉莉安',
              parts: [{ file: 'mainbody.png', id: 'mainbody', x: 0, y: 0, z: 0 }],
            } as never,
            name: '莉莉安',
            parts: 1,
            thumb: null,
            updatedAt: '2027-01-01T00:00:00Z',
            version: 1,
          };
        },
      },
    });

    const studio = new Studio();
    studio.setDraftsEnabled(true);
    await studio.openProject('prj_lookiso0001');
    await new Promise((r) => setTimeout(r, 30));
    studio.switchLook('l_maid');
    expect(studio.getSnapshot().lookId).toBe('l_maid');
    expect(studio.getSnapshot().model?.parts.map((p) => p.id)).toEqual(['body', 'hat']);

    await studio.openLookVersion('prj_lookiso0001', 'l_maid', 1);
    expect(studio.getSnapshot().lookId).toBe('l_maid');
    expect(studio.getSnapshot().unsaved).toBe(false);
    expect(studio.getSnapshot().model?.parts.map((p) => p.id)).toEqual(['oldbody']);
    // Character profile and primary look remain intact
    expect(studio.pack.get().profile.description).toBe('温柔大小姐');
    expect(studio.looksWithModels().map((l) => [l.id, l.model.parts.map((p) => p.id)])).toEqual([
      ['main', ['mainbody']],
      ['l_maid', ['oldbody']],
    ]);
  });
});
