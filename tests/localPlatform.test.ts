import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createLocalPlatform } from '../src/platform/local.ts';
import { memoryDb } from '../src/platform/localDb.ts';
import type { PlatformServices } from '../src/platform/types.ts';
import { workThumbUrl } from '../src/ui/components/ProjectSwitcher.tsx';

const png = (n: number) => new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, n])], { type: 'image/png' });
const manifest = { canvas: { height: 10, width: 10 }, parts: [{ file: 'a.png', id: 'a' }] };
const input = (n: number, extra: Record<string, unknown> = {}) => ({ files: [{ blob: png(n), name: 'a.png' }], manifest, name: 'Work', thumb: png(100 + n), ...extra });

let p: PlatformServices;
beforeEach(() => {
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x' }));
  p = createLocalPlatform({ db: memoryDb() });
});

describe('local platform projects', () => {
  it('saves, lists and reopens a work with hashes on its parts', async () => {
    const row = await p.projects.saveProject(input(1));
    expect(row.version).toBe(1);
    expect((await p.projects.listProjects()).map((r) => r.id)).toEqual([row.id]);
    const d = await p.projects.getProject(row.id);
    expect((d.manifest.parts[0] as { hash?: string }).hash).toMatch(/^[a-f0-9]{64}$/);
    expect((await p.projects.fetchProjectFile(row.id, 'a.png')).size).toBe(9);
  });

  it('adds versions, an autosave replaces the autosave before it, and restore goes forward', async () => {
    const a = await p.projects.saveProject(input(1));
    await p.projects.saveProject(input(2, { auto: true, id: a.id }));
    await p.projects.saveProject(input(3, { auto: true, id: a.id }));
    expect((await p.projects.listVersions(a.id)).map((v) => v.version)).toEqual([2, 1]);
    const r = await p.projects.restoreVersion(a.id, 1);
    expect(r.version).toBe(3);
  });

  it('refuses to remove the current version and keeps pinned ones', async () => {
    const a = await p.projects.saveProject(input(1));
    await p.projects.saveProject(input(2, { id: a.id }));
    await expect(p.projects.removeVersion(a.id, 2)).rejects.toThrow('current version');
    await p.projects.pinVersion(a.id, 1, true);
    expect((await p.projects.listVersions(a.id)).find((v) => v.version === 1)?.pinned).toBe(true);
  });

  it('keeps one draft per work and drops it once the work is saved', async () => {
    const id = p.projects.newProjectId();
    await p.projects.saveDraft({ ...input(1), id });
    await p.projects.saveDraft({ ...input(2), id });
    const drafts = await p.projects.listDrafts();
    expect(drafts).toHaveLength(1);
    expect(workThumbUrl(null, drafts[0], p.projects.projectFileUrl)).toBe('blob:x');
    await p.projects.saveProject(input(3, { id }));
    expect(await p.projects.listDrafts()).toHaveLength(0);
  });

  it('resolves draft thumbnails via draft=1 and project thumbnails with version', () => {
    const fakeUrl = (id: string, name: string, version?: number, draft?: boolean) => `${id}/${name}?v=${version ?? ''}&d=${draft ? 1 : 0}`;
    expect(workThumbUrl(null, { id: 'prj_draft1', thumb: 'hash1' }, fakeUrl)).toBe('prj_draft1/thumb.png?v=&d=1');
    expect(workThumbUrl({ id: 'prj_1', thumb: 'hash0', version: 3 }, null, fakeUrl)).toBe('prj_1/thumb.png?v=3&d=0');
    expect(workThumbUrl({ id: 'prj_1', thumb: 'hash0', version: 3 }, { id: 'prj_1', thumb: 'hash2' }, fakeUrl)).toBe('prj_1/thumb.png?v=&d=1');
    expect(workThumbUrl(null, { id: 'prj_empty', thumb: null }, fakeUrl)).toBeUndefined();
  });

  it('renames and deletes', async () => {
    const a = await p.projects.saveProject(input(1));
    expect((await p.projects.renameProject(a.id, 'New')).name).toBe('New');
    await p.projects.deleteProject(a.id);
    await expect(p.projects.getProject(a.id)).rejects.toThrow('not found');
  });
});

describe('local platform gallery and account', () => {
  it('adds a picture once per source and serves it back', async () => {
    vi.stubGlobal('createImageBitmap', async () => ({ close() {}, height: 4, width: 6 }));
    const one = await p.gallery.addToGallery(png(1), { name: 'x', origin: 'uploaded', sourceId: 's1' });
    const two = await p.gallery.addToGallery(png(1), { name: 'x', origin: 'uploaded', sourceId: 's1' });
    expect([one.created, two.created]).toEqual([true, false]);
    expect((await p.gallery.listGallery('uploaded')).length).toBe(1);
    expect((await p.gallery.fetchGalleryBlob(one.item.id)).size).toBe(9);
    await p.gallery.deleteGalleryItem(one.item.id);
    expect(await p.gallery.listGallery()).toHaveLength(0);
  });

  it('is a local account with no workshop and AI that says what is missing', async () => {
    expect((await p.account.fetchSession()).user?.id).toBe('local');
    expect(p.workshop).toBeUndefined();
    await expect(p.ai.generateImage({} as never)).rejects.toThrow('AI provider');
  });
});
