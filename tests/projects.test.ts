import { afterEach, describe, expect, it, vi } from 'vitest';
import superjson from 'superjson';

import { resolveActorFromLobehub } from '../src/server/projects/actor.ts';
import { getObjectStore, type ObjectStore, r2ObjectStore, sha256Hex, sniffFileType, sniffImageType } from '../src/server/projects/files.ts';
import { handleGallery, handleGalleryFile, handleProjectDrafts, handleProjectFile, handleProjects, handleProjectVersions } from '../src/server/projects/handlers.ts';
import { type Actor, AUTO_NOTE, ConflictError, type DraftDetail, type DraftInput, ForbiddenError, type GalleryInput, type GalleryRow, MAX_DRAFTS, MAX_VERSIONS, NotFoundError, type ProjectDetail, type ProjectStore, type SaveInput, type VersionRow } from '../src/server/projects/store.ts';

const A: Actor = { userId: 'user_a', workspaceId: null };
const png = (n: number) => new Uint8Array([137, 80, 78, 71, n, n, n]).buffer;
const manifestOf = (hashes: Record<string, string>) => ({ canvas: { height: 20, width: 10 }, format: 'x', parts: Object.entries(hashes).map(([id, hash], i) => ({ file: `${id}.png`, hash, id, x: 0, y: 0, z: i })) });

/** An in-memory stand-in with the same rules as the SQL store: ownership by account and space, versions that never overwrite, picture references. */
const fakes = () => {
  type V = { createdAt: string; manifest: unknown; note: string; parts: number; pinned: boolean; thumb: string | null; version: number };
  const projects = new Map<string, { current: number; name: string; owner: string; versions: V[]; ws: string | null }>();
  const refs = new Map<string, Set<string>>(); // owner -> hashes still referenced
  const objects = new Map<string, ArrayBuffer>();
  const types = new Map<string, string>();
  const drafts = new Map<string, DraftDetail & { owner: string; seq: number; ws: string | null }>();
  const gallery = new Map<string, GalleryRow & { owner: string; source: string | null; ws: string | null }>();
  let seq = 0;
  const same = (a: Actor, p: { owner: string; ws: string | null }) => p.owner === a.userId && p.ws === a.workspaceId;
  const detail = (id: string, p: { current: number; name: string; versions: V[] }, v?: number): ProjectDetail | null => {
    const ver = p.versions.find((x) => x.version === (v ?? p.current));
    return ver ? { createdAt: 'c', id, manifest: ver.manifest, name: p.name, parts: ver.parts, thumb: ver.thumb, updatedAt: 'u', version: ver.version } : null;
  };
  const rebuildRefs = () => {
    refs.clear();
    for (const p of projects.values()) for (const v of p.versions) { const set = refs.get(p.owner) ?? new Set<string>(); refs.set(p.owner, set); for (const part of (v.manifest as { parts: { hash: string }[] }).parts) set.add(part.hash); if (v.thumb) set.add(v.thumb); }
  };
  const splitHashes = (m: unknown): string[] => { const sp = (m as { split?: { layers: { hash: string }[]; source: { hash: string } } }).split; return sp ? [sp.source.hash, ...sp.layers.map((l) => l.hash)] : []; };
  const draftHashes = (d: { manifest: unknown; thumb: string | null }) => [...(d.manifest as { parts: { hash: string }[] }).parts.map((x) => x.hash), ...splitHashes(d.manifest), ...(d.thumb ? [d.thumb] : [])];
  const inGallery = (owner: string, h: string) => [...gallery.values()].some((g) => g.owner === owner && (g.hash === h || g.thumb === h));
  const unref = (owner: string, hashes: string[]) => hashes.filter((h) => !refs.get(owner)?.has(h) && !inGallery(owner, h) && ![...drafts.values()].some((d) => d.owner === owner && draftHashes(d).includes(h)));
  const used = (p: { versions: V[] }) => p.versions.flatMap((v) => [...(v.manifest as { parts: { hash: string }[] }).parts.map((x) => x.hash), ...(v.thumb ? [v.thumb] : [])]);
  const store: ProjectStore = {
    async galleryList(a, origin) { return [...gallery.values()].filter((g) => same(a, { owner: g.owner, ws: g.ws }) && (!origin || g.origin === origin)).sort((x, y) => y.createdAt.localeCompare(x.createdAt)); },
    async galleryGet(a, id) { const g = gallery.get(id); return g && same(a, { owner: g.owner, ws: g.ws }) ? g : null; },
    async galleryAdd(a, i: GalleryInput) {
      const dup = i.sourceId ? [...gallery.values()].find((g) => g.owner === a.userId && g.source === i.sourceId) : undefined;
      if (dup) { if (dup.ws !== a.workspaceId) throw new ForbiddenError(); return { created: false, item: dup }; }
      if (gallery.has(i.id)) throw new ForbiddenError();
      const item = { bytes: i.bytes, createdAt: `t${String(++seq).padStart(6, '0')}`, description: i.description, hash: i.hash, height: i.height, id: i.id, name: i.name, origin: i.origin, owner: a.userId, source: i.sourceId, thumb: i.thumb, width: i.width, ws: a.workspaceId };
      gallery.set(i.id, item);
      return { created: true, item };
    },
    async galleryRemove(a, id) { const g = gallery.get(id); if (!g || !same(a, { owner: g.owner, ws: g.ws })) return { released: [], removed: false }; gallery.delete(id); return { released: unref(a.userId, [g.hash, ...(g.thumb ? [g.thumb] : [])]), removed: true }; },
    async draftGet(a, id) { const d = drafts.get(id); return d && same(a, { owner: d.owner, ws: d.ws }) ? d : null; },
    async draftList(a) { return [...drafts.values()].filter((d) => same(a, { owner: d.owner, ws: d.ws })).sort((x, y) => y.seq - x.seq); },
    async draftRemove(a, id) { const d = drafts.get(id); if (!d || !same(a, { owner: d.owner, ws: d.ws })) return { released: [], removed: false }; drafts.delete(id); return { released: unref(a.userId, draftHashes(d)), removed: true }; },
    async draftSave(a, i: DraftInput) {
      const prev = drafts.get(i.id);
      if (prev && !same(a, { owner: prev.owner, ws: prev.ws })) throw new ForbiddenError();
      const gone = prev ? draftHashes(prev) : [];
      drafts.set(i.id, { id: i.id, manifest: i.manifest, name: i.name, owner: a.userId, parts: i.parts, seq: ++seq, thumb: i.thumb, updatedAt: 'u', ws: a.workspaceId });
      const mine = [...drafts.values()].filter((d) => same(a, { owner: d.owner, ws: d.ws })).sort((x, y) => y.seq - x.seq);
      for (const d of mine.slice(MAX_DRAFTS)) { gone.push(...draftHashes(d)); drafts.delete(d.id); }
      return { draft: drafts.get(i.id)!, released: unref(a.userId, gone) };
    },
    async get(a, id, v) { const p = projects.get(id); return p && same(a, p) ? detail(id, p, v) : null; },
    async list(a) { return [...projects.entries()].filter(([, p]) => same(a, p)).map(([id, p]) => detail(id, p)!); },
    async prune(a, id, keep = MAX_VERSIONS) {
      const p = projects.get(id); if (!p || !same(a, p)) throw new NotFoundError();
      const drop = p.versions.filter((v) => !v.pinned && v.version !== p.current).sort((x, y) => y.version - x.version).slice(Math.max(0, keep - 1));
      const gone: string[] = [];
      for (const v of drop) gone.push(...(await store.removeVersion(a, id, v.version, true)));
      return gone;
    },
    async remove(a, id) {
      const p = projects.get(id); if (!p || !same(a, p)) return { released: [], removed: false };
      const hashes = used(p); projects.delete(id); rebuildRefs(); return { released: unref(a.userId, hashes), removed: true };
    },
    async removeVersion(a, id, version, internal = false) {
      const p = projects.get(id); if (!p || !same(a, p)) throw new NotFoundError();
      if (p.current === version && !internal) throw new ConflictError('The current version cannot be removed');
      const v = p.versions.find((x) => x.version === version); if (!v) return [];
      const hashes = used({ versions: [v] }); p.versions = p.versions.filter((x) => x !== v); rebuildRefs(); return unref(a.userId, hashes);
    },
    async save(a, i: SaveInput) {
      let p = projects.get(i.id);
      if (p && !same(a, p)) throw new ForbiddenError();
      if (!p) { p = { current: 0, name: i.name, owner: a.userId, versions: [], ws: a.workspaceId }; projects.set(i.id, p); }
      const last = p.versions.find((x) => x.version === p.current);
      if (i.auto && last && last.note === AUTO_NOTE && !last.pinned) p.versions.splice(p.versions.indexOf(last), 1);
      p.current += 1; p.name = i.name;
      p.versions.push({ createdAt: 'c', manifest: i.manifest, note: i.note, parts: i.parts, pinned: false, thumb: i.thumb, version: p.current });
      rebuildRefs();
      drafts.delete(i.id);
      const released = await store.prune(a, i.id);
      return { project: detail(i.id, p)!, released };
    },
    async setNote(a, id, version, note) { const v = projects.get(id)?.versions.find((x) => x.version === version); if (!v || !same(a, projects.get(id)!)) throw new NotFoundError(); v.note = note; },
    async setPinned(a, id, version, pinned) { const v = projects.get(id)?.versions.find((x) => x.version === version); if (!v || !same(a, projects.get(id)!)) throw new NotFoundError(); v.pinned = pinned; },
    async versions(a, id): Promise<VersionRow[]> { const p = projects.get(id); if (!p || !same(a, p)) throw new NotFoundError(); return [...p.versions].sort((x, y) => y.version - x.version); },
  };
  const owned = (owner: string, hash: string) => `${owner}/${hash}`;
  const objectStore: ObjectStore = {
    async get(o, h) { const b = objects.get(owned(o, h)); return b ? { body: new Blob([b]).stream(), type: types.get(owned(o, h)) ?? 'image/png' } : null; },
    async has(o, h) { return objects.has(owned(o, h)); },
    async put(o, h, b, type) { objects.set(owned(o, h), b); types.set(owned(o, h), type ?? 'image/png'); },
    async remove(o, hs) { for (const h of hs) objects.delete(owned(o, h)); },
  };
  return { drafts, gallery, objectStore, objects, projects, store };
};
type F = ReturnType<typeof fakes>;
const as = (actor: Actor | null) => async () => actor;
const req = (url: string, init: RequestInit = {}) => new Request(`https://live2d.lobehub.com${url}`, { ...init, headers: { origin: 'https://live2d.lobehub.com', ...(init.headers as Record<string, string>) } });
const json = (body: unknown, method = 'POST') => ({ body: JSON.stringify(body), method });
const deps = (f: F, actor: Actor | null = A) => ({ objects: f.objectStore, resolveActor: as(actor), store: f.store });

/** Stores a picture the way the page does and returns its hash. */
const upload = async (f: F, n: number, actor: Actor = A) => {
  const bytes = png(n);
  const hash = await sha256Hex(bytes);
  const res = await handleProjectFile(req(`/api/project-file?hash=${hash}`, { body: bytes, headers: { 'content-type': 'image/png' }, method: 'PUT' }), deps(f, actor));
  expect(res.status).toBe(200);
  return hash;
};
const save = async (f: F, body: Record<string, unknown>, actor: Actor = A) => handleProjects(req('/api/projects', json(body)), deps(f, actor));

describe('pictures', () => {
  it('stores a picture only if its bytes match the hash it is sent under, and reports which are still missing', async () => {
    const f = fakes();
    const h = await sha256Hex(png(1));
    const put = (hash: string, body: BodyInit, type = 'image/png') => handleProjectFile(req(`/api/project-file?hash=${hash}`, { body, headers: { 'content-type': type }, method: 'PUT' }), deps(f));
    expect((await put(h, png(2))).status).toBe(400);
    expect((await put(h, png(1), 'text/html')).status).toBe(415);
    expect((await put('nope', png(1))).status).toBe(400);
    expect((await put(h, new Uint8Array(0))).status).toBe(400);
    expect((await put(h, new Uint8Array(4 * 1024 * 1024 + 1))).status).toBe(413);
    expect((await put(h, png(1))).status).toBe(200);
    const other = await sha256Hex(png(2));
    const missing = await (await handleProjectFile(req('/api/project-file', json({ hashes: [h, other, h] })), deps(f))).json() as { missing: string[] };
    expect(missing.missing).toEqual([other]);
    expect((await handleProjectFile(req('/api/project-file', json({ hashes: [] })), deps(f))).status).toBe(400);
  });
});

describe('projects API', () => {
  it('needs a signed-in actor and a same-origin write', async () => {
    const f = fakes();
    expect((await handleProjects(req('/api/projects'), deps(f, null))).status).toBe(401);
    const cross = new Request('https://live2d.lobehub.com/api/projects', { body: '{}', headers: { origin: 'https://evil.test' }, method: 'POST' });
    expect((await handleProjects(cross, deps(f))).status).toBe(403);
  });

  it('refuses a save whose pictures were not uploaded, or whose manifest is not plain parts', async () => {
    const f = fakes();
    const h = await upload(f, 1);
    const ghost = await sha256Hex(png(9));
    const missing = await save(f, { manifest: manifestOf({ face: h, body: ghost }), name: 'x' });
    expect(missing.status).toBe(400);
    expect(((await missing.json()) as { missing: string[] }).missing).toEqual([ghost]);
    for (const bad of [{ name: 'x' }, { manifest: { ...manifestOf({ a: h }), parts: [] }, name: 'x' }, { manifest: { ...manifestOf({ a: h }), parts: [{ file: '../x.png', hash: h, id: 'a', x: 0, y: 0 }] }, name: 'x' }, { manifest: { ...manifestOf({ a: h }), parts: [{ file: 'a.png', hash: 'short', id: 'a', x: 0, y: 0 }] }, name: 'x' }, { manifest: manifestOf({ a: h }), name: '' }, { id: 'nope', manifest: manifestOf({ a: h }), name: 'x' }]) {
      expect((await save(f, bad)).status).toBe(400);
    }
  });

  it('every save adds a version instead of overwriting, and an older version can be read', async () => {
    const f = fakes();
    const h1 = await upload(f, 1); const h2 = await upload(f, 2);
    const first = await (await save(f, { manifest: manifestOf({ face: h1 }), name: ' Witch ', note: 'first', thumb: h1 })).json() as { id: string; name: string; version: number };
    expect(first).toMatchObject({ name: 'Witch', version: 1 });
    const second = await (await save(f, { id: first.id, manifest: manifestOf({ face: h2 }), name: 'Witch v2', thumb: h2 })).json() as { version: number };
    expect(second.version).toBe(2);
    const v = await (await handleProjectVersions(req(`/api/project-versions?id=${first.id}`), deps(f))).json() as { versions: { note: string; version: number }[] };
    expect(v.versions.map((x) => [x.version, x.note])).toEqual([[2, ''], [1, 'first']]);
    const old = await (await handleProjects(req(`/api/projects?id=${first.id}&version=1`), deps(f))).json() as { manifest: { parts: { hash: string }[] }; version: number };
    expect(old.version).toBe(1);
    expect(old.manifest.parts[0].hash).toBe(h1);
    // a part picture comes from the version asked for
    const file = (version: string) => handleProjectFile(req(`/api/project-file?id=${first.id}&name=face.png${version}`), deps(f));
    expect(new Uint8Array(await (await file('&version=1')).arrayBuffer())).toEqual(new Uint8Array(png(1)));
    expect(new Uint8Array(await (await file('')).arrayBuffer())).toEqual(new Uint8Array(png(2)));
    expect((await handleProjectFile(req(`/api/project-file?id=${first.id}&name=thumb.png`), deps(f))).status).toBe(200);
    expect((await handleProjectFile(req(`/api/project-file?id=${first.id}&name=missing.png`), deps(f))).status).toBe(404);
  });

  it('restoring makes the old state a new version and loses nothing; pinning and notes work', async () => {
    const f = fakes();
    const h1 = await upload(f, 1); const h2 = await upload(f, 2);
    const p = await (await save(f, { manifest: manifestOf({ face: h1 }), name: 'W' })).json() as { id: string };
    await save(f, { id: p.id, manifest: manifestOf({ face: h2 }), name: 'W' });
    const post = (b: unknown) => handleProjectVersions(req('/api/project-versions', json(b)), deps(f));
    const restored = await (await post({ action: 'restore', id: p.id, version: 1 })).json() as { version: number };
    expect(restored.version).toBe(3);
    const cur = await (await handleProjects(req(`/api/projects?id=${p.id}`), deps(f))).json() as { manifest: { parts: { hash: string }[] } };
    expect(cur.manifest.parts[0].hash).toBe(h1);
    const list = async () => ((await (await handleProjectVersions(req(`/api/project-versions?id=${p.id}`), deps(f))).json()) as { versions: { note: string; pinned: boolean; version: number }[] }).versions;
    expect((await list())[0].note).toBe('Restored from v1');
    expect((await post({ action: 'pin', id: p.id, version: 1 })).status).toBe(200);
    expect((await post({ action: 'note', id: p.id, note: ' keep ', version: 2 })).status).toBe(200);
    const l = await list();
    expect(l.find((v) => v.version === 1)?.pinned).toBe(true);
    expect(l.find((v) => v.version === 2)?.note).toBe('keep');
    expect((await post({ action: 'restore', id: p.id, version: 99 })).status).toBe(404);
    expect((await post({ action: 'nope', id: p.id, version: 1 })).status).toBe(400);
  });

  it('keeps the newest versions and every pinned one, and deletes a picture only when no version uses it', async () => {
    const f = fakes();
    const shared = await upload(f, 1);
    const p = await (await save(f, { manifest: manifestOf({ face: shared, body: await upload(f, 100) }), name: 'W' })).json() as { id: string };
    await handleProjectVersions(req('/api/project-versions', json({ action: 'pin', id: p.id, version: 1 })), deps(f));
    for (let i = 0; i < MAX_VERSIONS + 4; i++) await save(f, { id: p.id, manifest: manifestOf({ face: shared, body: await upload(f, 101 + i) }), name: 'W' });
    const versions = ((await (await handleProjectVersions(req(`/api/project-versions?id=${p.id}`), deps(f))).json()) as { versions: { version: number }[] }).versions.map((v) => v.version);
    expect(versions).toContain(1); // pinned
    expect(versions[0]).toBe(MAX_VERSIONS + 5); // newest
    expect(versions.length).toBe(MAX_VERSIONS + 1); // the limit plus the pinned one
    expect(f.objects.has(`user_a/${shared}`)).toBe(true); // every version uses it
    expect(f.objects.has(`user_a/${await sha256Hex(png(100))}`)).toBe(true); // version 1 is pinned and still needs it
    expect(f.objects.has(`user_a/${await sha256Hex(png(101))}`)).toBe(false); // its only version was pruned
  });

  it('cannot remove the current version, and deleting the project frees every picture', async () => {
    const f = fakes();
    const h = await upload(f, 1);
    const p = await (await save(f, { manifest: manifestOf({ face: h }), name: 'W', thumb: h })).json() as { id: string };
    expect((await handleProjectVersions(req(`/api/project-versions?id=${p.id}&version=1`, { method: 'DELETE' }), deps(f))).status).toBe(409);
    expect((await handleProjects(req(`/api/projects?id=${p.id}`, { method: 'DELETE' }), deps(f))).status).toBe(200);
    expect(f.projects.size).toBe(0);
    expect(f.objects.size).toBe(0);
    expect((await handleProjects(req(`/api/projects?id=${p.id}`, { method: 'DELETE' }), deps(f))).status).toBe(404);
  });

  it("keeps accounts and spaces apart, including the pictures", async () => {
    const f = fakes();
    const h = await upload(f, 1);
    const p = await (await save(f, { manifest: manifestOf({ face: h }), name: 'mine', thumb: h })).json() as { id: string };
    const B: Actor = { userId: 'user_b', workspaceId: null };
    const W: Actor = { userId: 'user_a', workspaceId: 'ws_1' };
    for (const actor of [B, W]) {
      expect((await handleProjects(req(`/api/projects?id=${p.id}`), deps(f, actor))).status).toBe(404);
      expect((await handleProjects(req(`/api/projects?id=${p.id}`, { method: 'DELETE' }), deps(f, actor))).status).toBe(404);
      expect((await handleProjectFile(req(`/api/project-file?id=${p.id}&name=face.png`), deps(f, actor))).status).toBe(404);
      expect((await handleProjectVersions(req(`/api/project-versions?id=${p.id}`), deps(f, actor))).status).toBe(404);
      expect(((await (await handleProjects(req('/api/projects'), deps(f, actor))).json()) as { projects: unknown[] }).projects).toHaveLength(0);
    }
    // somebody else cannot add a version to it, and cannot claim its pictures by guessing the hash
    expect((await save(f, { id: p.id, manifest: manifestOf({ face: h }), name: 'stolen' }, B)).status).toBe(400);
    const hb = await upload(f, 1, B);
    expect((await save(f, { id: p.id, manifest: manifestOf({ face: hb }), name: 'stolen' }, B)).status).toBe(403);
  });
});

describe('drafts (automatic saves of unsaved work)', () => {
  const draft = (f: F, body: Record<string, unknown>, actor: Actor = A) => handleProjectDrafts(req('/api/project-drafts', json(body)), deps(f, actor));
  const listIds = async (f: F, actor: Actor = A) => ((await (await handleProjectDrafts(req('/api/project-drafts'), deps(f, actor))).json()) as { drafts: { id: string }[] }).drafts.map((d) => d.id);
  const ID = (n: number) => `prj_draft${String(n).padStart(6, '0')}`;

  it('keeps the other looks of a character: their pictures are stored and served with the project; malformed looks are dropped', async () => {
    const f = fakes();
    const hf = await upload(f, 1); const hl = await upload(f, 7); const ht = await upload(f, 8);
    const looks = [{ canvas: { height: 10, width: 10 }, id: 'swim', name: '泳装', parts: [{ file: 'swim-face.png', hash: hl, id: 'face', x: 0, y: 0 }], thumb: ht }];
    expect((await draft(f, { id: ID(7), manifest: { ...manifestOf({ face: hf }), looks }, name: 'wip', thumb: hf })).status).toBe(200);
    const got = await (await handleProjectDrafts(req(`/api/project-drafts?id=${ID(7)}`), deps(f))).json() as { manifest: { looks?: { id: string }[] } };
    expect(got.manifest.looks?.[0]?.id).toBe('swim');
    expect((await handleProjectFile(req(`/api/project-file?id=${ID(7)}&name=swim-face.png&draft=1`), deps(f))).status).toBe(200);
    // a part file not prefixed with the look id is refused as a whole look
    const bad = [{ ...looks[0], parts: [{ file: 'face.png', hash: hl, id: 'face', x: 0, y: 0 }] }];
    expect((await draft(f, { id: ID(8), manifest: { ...manifestOf({ face: hf }), looks: bad }, name: 'wip', thumb: hf })).status).toBe(200);
    const none = await (await handleProjectDrafts(req(`/api/project-drafts?id=${ID(8)}`), deps(f))).json() as { manifest: { looks?: unknown } };
    expect(none.manifest.looks).toBeUndefined();
  });

  it('keeps the raw split beside the parts: its pictures are stored, served and released with the draft; a malformed one is dropped', async () => {
    const f = fakes();
    const hf = await upload(f, 1); const hs = await upload(f, 2); const hl = await upload(f, 3);
    const split = { layers: [{ file: 'split-body.png', hash: hl, id: 'body' }], source: { file: 'split-source.png', hash: hs }, tier: 'standard' };
    expect((await draft(f, { id: ID(5), manifest: { ...manifestOf({ face: hf }), split }, name: 'wip', thumb: hf })).status).toBe(200);
    const got = await (await handleProjectDrafts(req(`/api/project-drafts?id=${ID(5)}`), deps(f))).json() as { manifest: { split?: { tier: string } } };
    expect(got.manifest.split?.tier).toBe('standard');
    const src = await handleProjectFile(req(`/api/project-file?id=${ID(5)}&name=split-source.png&draft=1`), deps(f));
    expect(src.status).toBe(200);
    // replacing the draft without the split releases its pictures
    expect((await draft(f, { id: ID(5), manifest: manifestOf({ face: hf }), name: 'wip', thumb: hf })).status).toBe(200);
    await new Promise((r) => setTimeout(r, 0));
    expect(f.objects.has(`user_a/${hs}`)).toBe(false);
    // a malformed split does not stop the parts from being saved
    expect((await draft(f, { id: ID(6), manifest: { ...manifestOf({ face: hf }), split: { tier: 3 } }, name: 'wip', thumb: hf })).status).toBe(200);
    const bad = await (await handleProjectDrafts(req(`/api/project-drafts?id=${ID(6)}`), deps(f))).json() as { manifest: { split?: unknown } };
    expect(bad.manifest.split).toBeUndefined();
  });

  it('an autosave of a saved work replaces the autosave before it and keeps the explicit versions', async () => {
    const f = fakes();
    const [h1, h2, h3] = [await upload(f, 1), await upload(f, 2), await upload(f, 3)];
    await save(f, { id: ID(1), manifest: manifestOf({ face: h1 }), name: 'w', note: 'mine', thumb: h1 });
    await save(f, { auto: true, id: ID(1), manifest: manifestOf({ face: h2 }), name: 'w', note: 'ignored', thumb: h2 });
    await save(f, { auto: true, id: ID(1), manifest: manifestOf({ face: h3 }), name: 'w', thumb: h3 });
    const vs = f.projects.get(ID(1))!.versions;
    expect(vs.map((v) => [v.version, v.note])).toEqual([[1, 'mine'], [3, AUTO_NOTE]]);
  });

  it('keeps one draft per model, replaced by each autosave, and is not a version', async () => {
    const f = fakes();
    const h1 = await upload(f, 1); const h2 = await upload(f, 2);
    expect((await draft(f, { id: ID(1), manifest: manifestOf({ face: h1 }), name: 'wip', thumb: h1 })).status).toBe(200);
    expect((await draft(f, { id: ID(1), manifest: manifestOf({ face: h2 }), name: 'wip 2', thumb: h2 })).status).toBe(200);
    expect(await listIds(f)).toEqual([ID(1)]);
    const got = await (await handleProjectDrafts(req(`/api/project-drafts?id=${ID(1)}`), deps(f))).json() as { name: string; manifest: { parts: { hash: string }[] } };
    expect(got.name).toBe('wip 2');
    expect(got.manifest.parts[0].hash).toBe(h2);
    expect(f.projects.size).toBe(0);
    // the picture only the first autosave used is gone; the current one stays
    expect(f.objects.has(`user_a/${h1}`)).toBe(false);
    expect(f.objects.has(`user_a/${h2}`)).toBe(true);
    const file = await handleProjectFile(req(`/api/project-file?id=${ID(1)}&name=face.png&draft=1`), deps(f));
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(new Uint8Array(png(2)));
    expect((await handleProjectFile(req(`/api/project-file?id=${ID(1)}&name=face.png`), deps(f))).status).toBe(404);
  });

  it('is replaced by an explicit save of the same model, and its pictures live on in that version', async () => {
    const f = fakes();
    const h = await upload(f, 1);
    await draft(f, { id: ID(2), manifest: manifestOf({ face: h }), name: 'wip' });
    expect((await save(f, { id: ID(2), manifest: manifestOf({ face: h }), name: 'saved' })).status).toBe(200);
    expect(await listIds(f)).toEqual([]);
    expect(f.objects.has(`user_a/${h}`)).toBe(true);
    expect((await handleProjectDrafts(req(`/api/project-drafts?id=${ID(2)}`, { method: 'DELETE' }), deps(f))).status).toBe(404);
  });

  it('shares pictures with project versions and other drafts without deleting what is still used', async () => {
    const f = fakes();
    const shared = await upload(f, 1); const own = await upload(f, 2);
    await save(f, { manifest: manifestOf({ face: shared }), name: 'p' });
    await draft(f, { id: ID(3), manifest: manifestOf({ face: shared, body: own }), name: 'd' });
    await draft(f, { id: ID(4), manifest: manifestOf({ face: own }), name: 'd2' });
    expect((await handleProjectDrafts(req(`/api/project-drafts?id=${ID(3)}`, { method: 'DELETE' }), deps(f))).status).toBe(200);
    expect(f.objects.has(`user_a/${shared}`)).toBe(true); // a version uses it
    expect(f.objects.has(`user_a/${own}`)).toBe(true); // the other draft uses it
    await handleProjectDrafts(req(`/api/project-drafts?id=${ID(4)}`, { method: 'DELETE' }), deps(f));
    expect(f.objects.has(`user_a/${own}`)).toBe(false);
  });

  it('keeps only the newest drafts', async () => {
    const f = fakes();
    const h = await upload(f, 1);
    for (let i = 0; i < MAX_DRAFTS + 3; i++) await draft(f, { id: ID(10 + i), manifest: manifestOf({ face: h }), name: `d${i}` });
    const ids = await listIds(f);
    expect(ids).toHaveLength(MAX_DRAFTS);
    expect(ids[0]).toBe(ID(10 + MAX_DRAFTS + 2));
    expect(ids).not.toContain(ID(10));
  });

  it('needs its pictures stored first, a valid id, and keeps accounts and spaces apart', async () => {
    const f = fakes();
    const h = await upload(f, 1);
    const ghost = await sha256Hex(png(9));
    expect((await draft(f, { id: ID(5), manifest: manifestOf({ face: ghost }), name: 'x' })).status).toBe(400);
    expect((await draft(f, { id: 'nope', manifest: manifestOf({ face: h }), name: 'x' })).status).toBe(400);
    expect((await draft(f, { manifest: manifestOf({ face: h }), name: 'x' })).status).toBe(400);
    await draft(f, { id: ID(6), manifest: manifestOf({ face: h }), name: 'mine' });
    const B: Actor = { userId: 'user_b', workspaceId: null };
    const W: Actor = { userId: 'user_a', workspaceId: 'ws_1' };
    for (const actor of [B, W]) {
      expect(await listIds(f, actor)).toEqual([]);
      expect((await handleProjectDrafts(req(`/api/project-drafts?id=${ID(6)}`), deps(f, actor))).status).toBe(404);
      expect((await handleProjectDrafts(req(`/api/project-drafts?id=${ID(6)}`, { method: 'DELETE' }), deps(f, actor))).status).toBe(404);
      expect((await handleProjectFile(req(`/api/project-file?id=${ID(6)}&name=face.png&draft=1`), deps(f, actor))).status).toBe(404);
    }
    const hb = await upload(f, 1, B);
    expect((await draft(f, { id: ID(6), manifest: manifestOf({ face: hb }), name: 'stolen' }, B)).status).toBe(403);
    expect((await handleProjectDrafts(req('/api/project-drafts'), deps(f, null))).status).toBe(401);
  });
});

const jpeg = (n: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, n, n, n, n, n, n, n, n]).buffer;
const webp = (n: number) => new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50, n]).buffer;

describe('picture kinds', () => {
  it('tells PNG, JPEG and WebP by their first bytes and nothing else', () => {
    expect(sniffImageType(png(1))).toBe('image/png');
    expect(sniffImageType(jpeg(1))).toBe('image/jpeg');
    expect(sniffImageType(webp(1))).toBe('image/webp');
    expect(sniffImageType(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>').buffer as ArrayBuffer)).toBeNull();
    expect(sniffImageType(new TextEncoder().encode('<html><script>alert(1)</script></html>').buffer as ArrayBuffer)).toBeNull();
    expect(sniffImageType(new ArrayBuffer(0))).toBeNull();
  });

  it('stores a picture only when its bytes are the kind it claims, and keeps that kind', async () => {
    const f = fakes();
    const put = async (bytes: ArrayBuffer, type: string) => handleProjectFile(req(`/api/project-file?hash=${await sha256Hex(bytes)}`, { body: bytes, headers: { 'content-type': type }, method: 'PUT' }), deps(f));
    expect((await put(jpeg(1), 'image/jpeg')).status).toBe(200);
    expect((await put(webp(1), 'image/webp')).status).toBe(200);
    expect((await put(jpeg(2), 'image/png')).status).toBe(415); // claims PNG, is JPEG
    const html = new TextEncoder().encode('<html><script>alert(1)</script></html>').buffer as ArrayBuffer;
    expect((await put(html, 'image/png')).status).toBe(415); // claims PNG, is a web page
    expect((await put(html, 'text/html')).status).toBe(415);
    expect((await put(png(1), 'image/svg+xml')).status).toBe(415);
  });
});

describe('gallery (the person’s own pictures, kept here)', () => {
  const add = (f: F, body: Record<string, unknown>, actor: Actor = A) => handleGallery(req('/api/gallery', json(body)), deps(f, actor));
  const list = async (f: F, query = '', actor: Actor = A) => ((await (await handleGallery(req(`/api/gallery${query}`), deps(f, actor))).json()) as { items: GalleryRow[] }).items;
  const up = async (f: F, bytes: ArrayBuffer, type: string, actor: Actor = A) => {
    const hash = await sha256Hex(bytes);
    expect((await handleProjectFile(req(`/api/project-file?hash=${hash}`, { body: bytes, headers: { 'content-type': type }, method: 'PUT' }), deps(f, actor))).status).toBe(200);
    return hash;
  };
  const del = (f: F, id: string, actor: Actor = A) => handleGallery(req(`/api/gallery?id=${id}`, { method: 'DELETE' }), deps(f, actor));
  const has = (f: F, hash: string) => f.objects.has(`user_a/${hash}`);

  it('adds, lists, filters and serves a picture with its own kind and thumbnail', async () => {
    const f = fakes();
    const full = await up(f, jpeg(1), 'image/jpeg'); const thumb = await up(f, webp(1), 'image/webp');
    const made = await (await add(f, { description: ' a witch ', hash: full, height: 1024, name: ' Witch ', origin: 'uploaded', thumb, width: 768 })).json() as { created: boolean; item: GalleryRow };
    expect(made.created).toBe(true);
    expect(made.item).toMatchObject({ description: 'a witch', hash: full, height: 1024, name: 'Witch', origin: 'uploaded', thumb, width: 768 });
    expect(made.item.id).toMatch(/^gal_[a-z0-9]{12}$/);
    await add(f, { hash: await up(f, png(5), 'image/png'), name: 'gen', origin: 'generated' });
    expect((await list(f)).length).toBe(2);
    expect((await list(f, '?origin=uploaded')).map((g) => g.name)).toEqual(['Witch']);
    expect((await handleGallery(req('/api/gallery?origin=nope'), deps(f))).status).toBe(400);
    const file = (kind: string) => handleGalleryFile(req(`/api/gallery-file?id=${made.item.id}&kind=${kind}`), deps(f));
    const thumbRes = await file('thumb');
    expect(thumbRes.headers.get('content-type')).toBe('image/webp');
    expect(thumbRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect((await file('full')).headers.get('content-type')).toBe('image/jpeg');
  });

  it('stores one picture once per generation, and refuses an add that is not complete', async () => {
    const f = fakes();
    const h = await up(f, png(1), 'image/png');
    const one = await (await add(f, { hash: h, name: 'g', origin: 'generated', sourceId: 'gen_abc' })).json() as { created: boolean; item: GalleryRow };
    const two = await (await add(f, { hash: h, name: 'g again', origin: 'generated', sourceId: 'gen_abc' })).json() as { created: boolean; item: GalleryRow };
    expect([one.created, two.created]).toEqual([true, false]);
    expect(two.item.id).toBe(one.item.id);
    expect((await list(f)).length).toBe(1);
    const ghost = await sha256Hex(png(9));
    for (const bad of [{ name: 'x', origin: 'uploaded' }, { hash: h, origin: 'uploaded' }, { hash: h, name: 'x' }, { hash: h, name: 'x', origin: 'other' }, { hash: 'short', name: 'x', origin: 'uploaded' }, { hash: ghost, name: 'x', origin: 'uploaded' }, { hash: h, name: 'x', origin: 'uploaded', thumb: ghost }]) {
      expect((await add(f, bad)).status).toBe(400);
    }
  });

  it('removes a picture and frees its files only when no project, draft or other picture still uses them', async () => {
    const f = fakes();
    const shared = await up(f, png(1), 'image/png'); const only = await up(f, png(2), 'image/png'); const thumb = await up(f, webp(2), 'image/webp');
    await save(f, { manifest: manifestOf({ face: shared }), name: 'p' }); // a project version uses `shared`
    const a = await (await add(f, { hash: shared, name: 'a', origin: 'uploaded' })).json() as { item: GalleryRow };
    const b = await (await add(f, { hash: only, name: 'b', origin: 'uploaded', thumb })).json() as { item: GalleryRow };
    const c = await (await add(f, { hash: only, name: 'c', origin: 'uploaded' })).json() as { item: GalleryRow };
    expect((await del(f, a.item.id)).status).toBe(200);
    expect(has(f, shared)).toBe(true); // the project still uses it
    expect((await del(f, b.item.id)).status).toBe(200);
    expect(has(f, only)).toBe(true); // `c` still uses it
    expect(has(f, thumb)).toBe(false); // nothing else used the thumbnail
    expect((await del(f, c.item.id)).status).toBe(200);
    expect(has(f, only)).toBe(false);
    expect((await del(f, c.item.id)).status).toBe(404);
    expect((await handleGallery(req('/api/gallery?id=nope', { method: 'DELETE' }), deps(f))).status).toBe(400);
  });

  it('a gallery picture keeps a draft’s or version’s file from being deleted, and the other way round', async () => {
    const f = fakes();
    const h = await up(f, png(1), 'image/png');
    const g = await (await add(f, { hash: h, name: 'g', origin: 'uploaded' })).json() as { item: GalleryRow };
    const p = await (await save(f, { manifest: manifestOf({ face: h }), name: 'p' })).json() as { id: string };
    await handleProjects(req(`/api/projects?id=${p.id}`, { method: 'DELETE' }), deps(f));
    expect(has(f, h)).toBe(true); // the gallery still has it
    await del(f, g.item.id);
    expect(has(f, h)).toBe(false);
  });

  it('keeps accounts and spaces apart, needs a sign-in and a same-origin write', async () => {
    const f = fakes();
    const h = await up(f, png(1), 'image/png');
    const g = await (await add(f, { hash: h, name: 'mine', origin: 'uploaded' })).json() as { item: GalleryRow };
    const B: Actor = { userId: 'user_b', workspaceId: null };
    const W: Actor = { userId: 'user_a', workspaceId: 'ws_1' };
    for (const actor of [B, W]) {
      expect(await list(f, '', actor)).toEqual([]);
      expect((await del(f, g.item.id, actor)).status).toBe(404);
      expect((await handleGalleryFile(req(`/api/gallery-file?id=${g.item.id}`), deps(f, actor))).status).toBe(404);
    }
    expect((await handleGallery(req('/api/gallery'), deps(f, null))).status).toBe(401);
    expect((await handleGalleryFile(req(`/api/gallery-file?id=${g.item.id}`), deps(f, null))).status).toBe(401);
    const cross = new Request('https://live2d.lobehub.com/api/gallery', { body: '{}', headers: { origin: 'https://evil.test' }, method: 'POST' });
    expect((await handleGallery(cross, deps(f))).status).toBe(403);
    expect((await handleGalleryFile(req('/api/gallery-file?id=nope'), deps(f))).status).toBe(400);
    // the same generation id in another account is its own picture
    const hb = await up(f, png(1), 'image/png', B);
    await add(f, { hash: h, name: 'a', origin: 'generated', sourceId: 'gen_same' });
    expect(((await (await add(f, { hash: hb, name: 'b', origin: 'generated', sourceId: 'gen_same' }, B)).json()) as { created: boolean }).created).toBe(true);
  });
});

describe('R2', () => {
  afterEach(() => vi.unstubAllGlobals());
  const cfg = { accessKeyId: 'AKID', bucket: 'live2d', endpoint: 'https://acct.r2.cloudflarestorage.com/', secretAccessKey: 'secret' };

  it('signs S3 requests to a per-owner, per-hash key in the bucket and treats 404 as "not there"', async () => {
    const seen: { auth: string | null; method: string; url: string }[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const r = new Request(input, init);
      seen.push({ auth: r.headers.get('authorization'), method: r.method, url: r.url });
      return new Response(r.method === 'GET' ? 'x' : null, { headers: { 'content-type': 'image/png' }, status: r.url.endsWith('missing.png') || r.url.includes('/gone/') ? 404 : 200 });
    });
    const store = r2ObjectStore(cfg);
    const h = 'a'.repeat(64);
    await store.put('user_a', h, png(1));
    expect(await store.has('user_a', h)).toBe(true);
    expect(await store.has('gone', h)).toBe(false);
    expect((await store.get('user_a', h))?.type).toBe('image/png');
    expect(await store.get('gone', h)).toBeNull();
    await store.remove('user_a', [h]);
    expect(seen.map((s) => s.method)).toEqual(['PUT', 'HEAD', 'HEAD', 'GET', 'GET', 'DELETE']);
    expect(seen[0].url).toBe(`https://acct.r2.cloudflarestorage.com/live2d/u/user_a/${h}.png`);
    expect(seen.every((s) => /^AWS4-HMAC-SHA256 Credential=AKID\//.test(s.auth ?? ''))).toBe(true);
  });

  it('is chosen only when all four R2 variables are set', () => {
    const env = { R2_ACCESS_KEY_ID: 'a', R2_BUCKET: 'b', R2_ENDPOINT: 'https://e', R2_SECRET_ACCESS_KEY: 's' };
    expect(getObjectStore(env)).not.toBe(getObjectStore({}));
    expect(getObjectStore({ ...env, R2_BUCKET: undefined })).toBe(getObjectStore({}));
  });
});

describe('who is asking', () => {
  const ok = (data: unknown) => new Response(JSON.stringify([{ result: { data: superjson.serialize(data) } }]), { headers: { 'content-type': 'application/json' } });
  const lobehub = (workspaces: { id: string }[], user: { id: string } | null = { id: 'user_a' }) =>
    (async (url: URL | string) => String(url).includes('get-session') ? new Response(JSON.stringify(user ? { session: { id: 's' }, user } : null), { headers: { 'content-type': 'application/json' } }) : ok(workspaces)) as never;

  it('is nobody without a cookie or a LobeHub session', async () => {
    expect(await resolveActorFromLobehub(req('/x'), lobehub([]), 'https://app.lobehub.com')).toBeNull();
    expect(await resolveActorFromLobehub(req('/x', { headers: { cookie: 'a=b' } }), lobehub([], null), 'https://app.lobehub.com')).toBeNull();
  });
  it('is the personal space without a workspace header, and a workspace only for a member', async () => {
    const withCookie = (h: Record<string, string>) => req('/x', { headers: { cookie: 'a=b', ...h } });
    expect(await resolveActorFromLobehub(withCookie({}), lobehub([]), 'https://app.lobehub.com')).toEqual({ userId: 'user_a', workspaceId: null });
    expect(await resolveActorFromLobehub(withCookie({ 'x-workspace-id': 'ws_1' }), lobehub([{ id: 'ws_1' }]), 'https://app.lobehub.com')).toEqual({ userId: 'user_a', workspaceId: 'ws_1' });
    expect(await resolveActorFromLobehub(withCookie({ 'x-workspace-id': 'ws_2' }), lobehub([{ id: 'ws_1' }]), 'https://app.lobehub.com')).toBeNull();
    expect(await resolveActorFromLobehub(withCookie({ 'x-workspace-id': 'a/../b' }), lobehub([]), 'https://app.lobehub.com')).toBeNull();
    expect(await resolveActorFromLobehub(req('/x?ws=ws_1', { headers: { cookie: 'a=b' } }), lobehub([{ id: 'ws_1' }]), 'https://app.lobehub.com')).toEqual({ userId: 'user_a', workspaceId: 'ws_1' });
    expect(await resolveActorFromLobehub(req('/x?ws=ws_9', { headers: { cookie: 'a=b' } }), lobehub([{ id: 'ws_1' }]), 'https://app.lobehub.com')).toBeNull();
  });
});

describe('which database', () => {
  it('prefers LIVE2D_DATABASE_URL over the integration-managed DATABASE_URL, and fails clearly with neither', async () => {
    const { getSql } = await import('../src/server/projects/db.ts');
    const keep = { a: process.env.LIVE2D_DATABASE_URL, b: process.env.DATABASE_URL };
    try {
      delete process.env.LIVE2D_DATABASE_URL;
      delete process.env.DATABASE_URL;
      expect(() => getSql()).toThrow(/LIVE2D_DATABASE_URL/);
    } finally {
      if (keep.a !== undefined) process.env.LIVE2D_DATABASE_URL = keep.a;
      if (keep.b !== undefined) process.env.DATABASE_URL = keep.b;
    }
  });
});

describe('a database without the tables', () => {
  const missing = () => Object.assign(new Error('relation does not exist'), { code: '42P01' });

  it('creates them once and runs again when a table is missing', async () => {
    const { withSchema } = await import('../src/server/projects/db.ts');
    let calls = 0;
    let created = 0;
    const result = await withSchema(async () => { if (++calls === 1) throw missing(); return 'ok'; }, async () => { created++; });
    expect(result).toBe('ok');
    expect(calls).toBe(2);
    expect(created).toBe(1);
  });

  it('does not create tables for any other error, and gives up if they are still missing after creating them', async () => {
    const { withSchema } = await import('../src/server/projects/db.ts');
    let created = 0;
    const create = async () => { created++; };
    await expect(withSchema(async () => { throw Object.assign(new Error('boom'), { code: 'XX000' }); }, create)).rejects.toThrow('boom');
    expect(created).toBe(0);
    await expect(withSchema(async () => { throw missing(); }, create)).rejects.toThrow('relation does not exist');
    expect(created).toBe(1);
  });
});

import { withRealType } from '../src/lib/imageType.ts';

describe('a picture labelled with the wrong type', () => {
  it('is relabelled with the type its bytes really are, and anything that is not a picture is refused', async () => {
    const jpegAsPng = new Blob([jpeg(1)], { type: 'image/png' });
    expect((await withRealType(jpegAsPng)).type).toBe('image/jpeg');
    const already = new Blob([png(1)], { type: 'image/png' });
    expect(await withRealType(already)).toBe(already);
    expect((await withRealType(new Blob([webp(1)], { type: '' }))).type).toBe('image/webp');
    await expect(withRealType(new Blob(['<html></html>'], { type: 'image/png' }))).rejects.toThrow(/PNG, JPEG or WebP/);
  });
});

describe('recorded lines kept with a work', () => {
  const ogg = (n: number) => new Uint8Array([0x4f, 0x67, 0x67, 0x53, n, n, n, n]).buffer;
  const mp3 = (n: number) => new Uint8Array([0x49, 0x44, 0x33, 3, 0, 0, n]).buffer;
  const wav = (n: number) => new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x41, 0x56, 0x45, n]).buffer;
  const ID = 'prj_voice0000001';

  it('tells Ogg, MP3 and WAV by their first bytes, and a picture is not audio', () => {
    expect(sniffFileType(ogg(1))).toBe('audio/ogg');
    expect(sniffFileType(mp3(1))).toBe('audio/mpeg');
    expect(sniffFileType(wav(1))).toBe('audio/wav');
    expect(sniffFileType(png(1))).toBe('image/png');
    expect(sniffFileType(new TextEncoder().encode('<html/>').buffer as ArrayBuffer)).toBeNull();
  });

  it('stores audio only when it is what it claims, and serves a work its recordings under their file names', async () => {
    const f = fakes();
    const put = async (bytes: ArrayBuffer, type: string) => handleProjectFile(req(`/api/project-file?hash=${await sha256Hex(bytes)}`, { body: bytes, headers: { 'content-type': type }, method: 'PUT' }), deps(f));
    expect((await put(ogg(1), 'audio/ogg')).status).toBe(200);
    expect((await put(mp3(1), 'audio/mpeg')).status).toBe(200);
    expect((await put(ogg(2), 'audio/mpeg')).status).toBe(415); // claims MP3, is Ogg
    expect((await put(png(9), 'audio/wav')).status).toBe(415); // claims WAV, is a picture
    const [hf, ho] = [await sha256Hex(png(1)), await sha256Hex(ogg(1))];
    expect((await put(png(1), 'image/png')).status).toBe(200);
    const body = { id: ID, manifest: { ...manifestOf({ face: hf }), voice: [{ file: 'line-001.ogg', hash: ho, text: '你好' }] }, name: 'x', thumb: hf };
    expect((await handleProjectDrafts(req('/api/project-drafts', json(body)), deps(f))).status).toBe(200);
    const got = await (await handleProjectDrafts(req(`/api/project-drafts?id=${ID}`), deps(f))).json() as { manifest: { voice?: { text: string }[] } };
    expect(got.manifest.voice?.[0].text).toBe('你好');
    const file = await handleProjectFile(req(`/api/project-file?id=${ID}&name=line-001.ogg&draft=1`), deps(f));
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toBe('audio/ogg');
  });

  it('drops malformed recordings instead of rejecting the work', async () => {
    const f = fakes();
    const hf = await sha256Hex(png(1));
    await handleProjectFile(req(`/api/project-file?hash=${hf}`, { body: png(1), headers: { 'content-type': 'image/png' }, method: 'PUT' }), deps(f));
    const body = { id: ID, manifest: { ...manifestOf({ face: hf }), voice: [{ file: '../x.ogg', hash: hf, text: 'x' }] }, name: 'x', thumb: hf };
    expect((await handleProjectDrafts(req('/api/project-drafts', json(body)), deps(f))).status).toBe(200);
    const got = await (await handleProjectDrafts(req(`/api/project-drafts?id=${ID}`), deps(f))).json() as { manifest: { voice?: unknown } };
    expect(got.manifest.voice).toBeUndefined();
  });
});
