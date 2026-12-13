import { isSameOriginRequest, json } from '../lobehub/cookies.js';
import { AUDIO_NAME, FILE_NAME, GALLERY_ID, HASH, MAX_FILE_BYTES, type ObjectStore, PROJECT_ID, sha256Hex, sniffFileType } from './files.js';
import { type Actor, AUTO_NOTE, ConflictError, ForbiddenError, type GalleryRow, NotFoundError, type ProjectStore } from './store.js';

export interface Deps {
  objects: ObjectStore;
  /** the signed-in user and, for a workspace, whether they belong to it (null = not signed in or not a member) */
  resolveActor: (request: Request) => Promise<Actor | null>;
  store: ProjectStore;
}

const newId = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return `prj_${[...bytes].map((b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('')}`;
};

const MAX_PARTS = 64;
const MAX_NOTE = 200;

interface ManifestPart { file: string; hash: string; id: string }

/** The manifest is data the page sends back later, so only a plain description of parts, each naming its picture by hash, is accepted. */
const MAX_SPLIT_LAYERS = 32;

/** The raw split (original picture and each drawn layer) kept beside the parts so a work can go back to the split panel; malformed data is dropped, not rejected. */
const readSplit = (value: unknown): { files: { file: string; hash: string }[]; raw: Record<string, unknown> } | null => {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const ok = (f: unknown): f is { file: string; hash: string } => !!f && typeof (f as { file?: unknown }).file === 'string' && FILE_NAME.test((f as { file: string }).file) && typeof (f as { hash?: unknown }).hash === 'string' && HASH.test((f as { hash: string }).hash);
  if (typeof v.tier !== 'string' || !ok(v.source) || !Array.isArray(v.layers) || v.layers.length > MAX_SPLIT_LAYERS) return null;
  const layers: { file: string; hash: string; id: string }[] = [];
  for (const l of v.layers as Record<string, unknown>[]) {
    if (!ok(l) || typeof (l as { id?: unknown }).id !== 'string') return null;
    layers.push({ file: l.file, hash: l.hash, id: (l as unknown as { id: string }).id });
  }
  return { files: [v.source, ...layers], raw: { layers, source: { file: v.source.file, hash: v.source.hash }, tier: v.tier } };
};

/** The lines she was recorded saying, kept beside the parts: each is a short audio file named by hash; malformed data is dropped, not rejected. */
const MAX_VOICE_LINES = 400;
const readVoice = (value: unknown): { files: { file: string; hash: string }[]; raw: { file: string; hash: string; text: string }[] } | null => {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_VOICE_LINES) return null;
  const raw: { file: string; hash: string; text: string }[] = [];
  for (const l of value as Record<string, unknown>[]) {
    if (typeof l?.file !== 'string' || !AUDIO_NAME.test(l.file) || typeof l.hash !== 'string' || !HASH.test(l.hash) || typeof l.text !== 'string' || !l.text.trim() || l.text.length > 200) return null;
    raw.push({ file: l.file, hash: l.hash, text: l.text });
  }
  return { files: raw.map(({ file, hash }) => ({ file, hash })), raw };
};

/**
 * The other looks of the character (a manifest's `looks`): each is a model of its own — canvas and parts like the manifest itself, with
 * picture file names of its own (`<look id>-<part>.png`) so they never meet the first look's. Their pictures are stored, served and released
 * with the project; malformed data is dropped, not rejected.
 */
const MAX_LOOKS = 12;
const LOOK_ID = /^[a-z0-9_-]{1,32}$/;
interface RawLook { canvas: { height: number; width: number }; id: string; name: string; parts: Record<string, unknown>[]; thumb?: string }
const readLooks = (value: unknown): { files: { file: string; hash: string }[]; raw: RawLook[] } | null => {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_LOOKS) return null;
  const files: { file: string; hash: string }[] = [];
  const raw: RawLook[] = [];
  const seen = new Set<string>();
  for (const l of value as Record<string, unknown>[]) {
    const canvas = l?.canvas as { height?: unknown; width?: unknown } | undefined;
    if (typeof l?.id !== 'string' || !LOOK_ID.test(l.id) || seen.has(l.id) || typeof l.name !== 'string' || !l.name.trim() || l.name.length > 60) return null;
    if (!canvas || typeof canvas.width !== 'number' || typeof canvas.height !== 'number') return null;
    if (!Array.isArray(l.parts) || l.parts.length === 0 || l.parts.length > MAX_PARTS) return null;
    seen.add(l.id);
    for (const p of l.parts as Record<string, unknown>[]) {
      if (typeof p?.id !== 'string' || typeof p.file !== 'string' || !FILE_NAME.test(p.file) || !p.file.startsWith(`${l.id}-`) || typeof p.hash !== 'string' || !HASH.test(p.hash) || typeof p.x !== 'number' || typeof p.y !== 'number') return null;
      files.push({ file: p.file, hash: p.hash });
    }
    const thumb = typeof l.thumb === 'string' && HASH.test(l.thumb) ? l.thumb : undefined;
    if (thumb) files.push({ file: `${l.id}-thumb.png`, hash: thumb });
    raw.push({ ...(l as unknown as RawLook), ...(thumb ? { thumb } : { thumb: undefined }) });
  }
  return { files, raw };
};

const readManifest = (value: unknown): { extra: { file: string; hash: string }[]; parts: ManifestPart[]; raw: Record<string, unknown> } | null => {
  if (!value || typeof value !== 'object') return null;
  const m = value as Record<string, unknown>;
  if (!Array.isArray(m.parts) || m.parts.length === 0 || m.parts.length > MAX_PARTS) return null;
  const canvas = m.canvas as { height?: unknown; width?: unknown } | undefined;
  if (!canvas || typeof canvas.width !== 'number' || typeof canvas.height !== 'number') return null;
  const parts: ManifestPart[] = [];
  for (const p of m.parts as Record<string, unknown>[]) {
    if (typeof p?.id !== 'string' || typeof p.file !== 'string' || !FILE_NAME.test(p.file) || typeof p.hash !== 'string' || !HASH.test(p.hash) || typeof p.x !== 'number' || typeof p.y !== 'number') return null;
    parts.push({ file: p.file, hash: p.hash, id: p.id });
  }
  const split = readSplit(m.split);
  const voice = readVoice(m.voice);
  const looks = readLooks(m.looks);
  const { looks: _dropLooks, split: _drop, voice: _dropVoice, ...rest } = m;
  return { extra: [...(split?.files ?? []), ...(voice?.files ?? []), ...(looks?.files ?? [])], parts, raw: { ...rest, ...(split ? { split: split.raw } : {}), ...(voice ? { voice: voice.raw } : {}), ...(looks ? { looks: looks.raw } : {}) } };
};

const hashesOf = (manifest: unknown, thumb: string | null): string[] => [...new Set([...(readManifest(manifest)?.parts.map((p) => p.hash) ?? []), ...(readManifest(manifest)?.extra.map((f) => f.hash) ?? []), ...(thumb ? [thumb] : [])])];

const unauthorized = (actor: Actor | null): Response | null => (actor ? null : json({ error: 'Not signed in to LobeHub, or not a member of this workspace' }, 401));

const guard = async (request: Request, deps: Deps, mutating: boolean): Promise<{ actor: Actor } | { response: Response }> => {
  if (mutating && !isSameOriginRequest(request)) return { response: json({ error: 'Cross-origin request refused' }, 403) };
  const actor = await deps.resolveActor(request);
  const denied = unauthorized(actor);
  return denied ? { response: denied } : { actor: actor! };
};

const errorResponse = (e: unknown): Response => {
  if (e instanceof ForbiddenError) return json({ error: 'Not your project' }, 403);
  if (e instanceof NotFoundError) return json({ error: 'Not found' }, 404);
  if (e instanceof ConflictError) return json({ error: e.message }, 409);
  throw e;
};

const release = (deps: Deps, actor: Actor, hashes: string[]) => deps.objects.remove(actor.userId, hashes).catch(() => undefined);

const parseVersion = (value: string | null): number | undefined => {
  if (value === null || value === '') return undefined;
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n < 1_000_000 ? n : NaN;
};

/** `GET /api/projects` lists (or `?id=` reads one, `&version=` an older state), `POST` saves a new version, `DELETE ?id=` removes the project. */
export const handleProjects = async (request: Request, deps: Deps): Promise<Response> => {
  const g = await guard(request, deps, request.method !== 'GET');
  if ('response' in g) return g.response;
  const me = g.actor;
  const url = new URL(request.url);
  try {
    if (request.method === 'GET') {
      const id = url.searchParams.get('id');
      if (!id) return json({ projects: await deps.store.list(me) });
      const version = parseVersion(url.searchParams.get('version'));
      if (!PROJECT_ID.test(id) || Number.isNaN(version)) return json({ error: 'Invalid project or version' }, 400);
      const project = await deps.store.get(me, id, version);
      return project ? json(project) : json({ error: 'Not found' }, 404);
    }

    if (request.method === 'POST') {
      let body: { id?: unknown; manifest?: unknown; name?: unknown; note?: unknown; thumb?: unknown; auto?: unknown };
      try {
        body = (await request.json()) as typeof body;
      } catch {
        return json({ error: 'Invalid JSON' }, 400);
      }
      const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
      const manifest = readManifest(body.manifest);
      if (!name || !manifest) return json({ error: 'A name and a manifest of parts with picture hashes are required' }, 400);
      const id = typeof body.id === 'string' ? body.id : newId();
      if (!PROJECT_ID.test(id)) return json({ error: 'Invalid project id' }, 400);
      const thumb = typeof body.thumb === 'string' && HASH.test(body.thumb) ? body.thumb : null;
      const auto = body.auto === true;
      const note = auto ? AUTO_NOTE : typeof body.note === 'string' ? body.note.trim().slice(0, MAX_NOTE) : '';
      const hashes = hashesOf(body.manifest, thumb);
      // a version must never point at pictures that are not stored (the page uploads them first)
      const present = await Promise.all(hashes.map((h) => deps.objects.has(me.userId, h)));
      const missing = hashes.filter((_, i) => !present[i]);
      if (missing.length) return json({ error: 'Some pictures are not stored yet', missing }, 400);
      const { project, released } = await deps.store.save(me, { auto, hashes, id, manifest: manifest.raw, name, note, parts: manifest.parts.length, thumb });
      if (released.length) await release(deps, me, released);
      return json(project);
    }

    if (request.method === 'DELETE') {
      const id = url.searchParams.get('id') ?? '';
      if (!PROJECT_ID.test(id)) return json({ error: 'Invalid project id' }, 400);
      const { released, removed } = await deps.store.remove(me, id);
      if (!removed) return json({ error: 'Not found' }, 404);
      await release(deps, me, released);
      return json({ ok: true });
    }
    return json({ error: 'Method not allowed' }, 405);
  } catch (e) {
    return errorResponse(e);
  }
};

/** `GET ?id=` lists a project's versions; `POST` restores (as a new version), pins, unpins or annotates one; `DELETE ?id=&version=` removes one. */
export const handleProjectVersions = async (request: Request, deps: Deps): Promise<Response> => {
  const g = await guard(request, deps, request.method !== 'GET');
  if ('response' in g) return g.response;
  const me = g.actor;
  const url = new URL(request.url);
  try {
    if (request.method === 'GET') {
      const id = url.searchParams.get('id') ?? '';
      if (!PROJECT_ID.test(id)) return json({ error: 'Invalid project id' }, 400);
      return json({ versions: await deps.store.versions(me, id) });
    }
    if (request.method === 'POST') {
      let body: { action?: unknown; id?: unknown; note?: unknown; version?: unknown };
      try {
        body = (await request.json()) as typeof body;
      } catch {
        return json({ error: 'Invalid JSON' }, 400);
      }
      const id = typeof body.id === 'string' ? body.id : '';
      const version = typeof body.version === 'number' && Number.isInteger(body.version) && body.version >= 1 ? body.version : NaN;
      if (!PROJECT_ID.test(id) || Number.isNaN(version)) return json({ error: 'Invalid project or version' }, 400);
      if (body.action === 'pin' || body.action === 'unpin') {
        await deps.store.setPinned(me, id, version, body.action === 'pin');
        return json({ ok: true });
      }
      if (body.action === 'note') {
        await deps.store.setNote(me, id, version, typeof body.note === 'string' ? body.note.trim().slice(0, MAX_NOTE) : '');
        return json({ ok: true });
      }
      if (body.action === 'restore') {
        const old = await deps.store.get(me, id, version);
        if (!old) return json({ error: 'Not found' }, 404);
        const manifest = readManifest(old.manifest);
        if (!manifest) return json({ error: 'That version cannot be restored' }, 409);
        const { project, released } = await deps.store.save(me, { hashes: hashesOf(old.manifest, old.thumb), id, manifest: manifest.raw, name: old.name, note: `Restored from v${version}`, parts: manifest.parts.length, thumb: old.thumb });
        if (released.length) await release(deps, me, released);
        return json(project);
      }
      return json({ error: 'Unknown action' }, 400);
    }
    if (request.method === 'DELETE') {
      const id = url.searchParams.get('id') ?? '';
      const version = parseVersion(url.searchParams.get('version'));
      if (!PROJECT_ID.test(id) || version === undefined || Number.isNaN(version)) return json({ error: 'Invalid project or version' }, 400);
      await release(deps, me, await deps.store.removeVersion(me, id, version));
      return json({ ok: true });
    }
    return json({ error: 'Method not allowed' }, 405);
  } catch (e) {
    return errorResponse(e);
  }
};

/**
 * `POST` with `{ hashes }` answers which pictures still need uploading; `PUT ?hash=` stores one picture (its bytes must hash to that
 * value); `GET ?id=&name=[&version=]` serves a part of a project to its owner.
 */
export const handleProjectFile = async (request: Request, deps: Deps): Promise<Response> => {
  const g = await guard(request, deps, request.method !== 'GET');
  if ('response' in g) return g.response;
  const me = g.actor;
  const url = new URL(request.url);

  if (request.method === 'POST') {
    let body: { hashes?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return json({ error: 'Invalid JSON' }, 400);
    }
    const hashes = Array.isArray(body.hashes) ? body.hashes : [];
    if (hashes.length === 0 || hashes.length > 100 || !hashes.every((h) => typeof h === 'string' && HASH.test(h))) return json({ error: 'A list of up to 100 picture hashes is required' }, 400);
    const unique = [...new Set(hashes as string[])];
    const present = await Promise.all(unique.map((h) => deps.objects.has(me.userId, h)));
    return json({ missing: unique.filter((_, i) => !present[i]) });
  }

  if (request.method === 'PUT') {
    const hash = url.searchParams.get('hash') ?? '';
    if (!HASH.test(hash)) return json({ error: 'Invalid picture hash' }, 400);
    const declared = (request.headers.get('content-type') ?? '').split(';')[0].trim();
    if (!['image/png', 'image/jpeg', 'image/webp', 'audio/mpeg', 'audio/ogg', 'audio/wav'].includes(declared)) return json({ error: 'Only PNG, JPEG or WebP pictures and MP3, Ogg or WAV audio can be stored' }, 415);
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength === 0) return json({ error: 'Empty file' }, 400);
    if (bytes.byteLength > MAX_FILE_BYTES) return json({ error: 'The picture is larger than 4 MB' }, 413);
    // what is stored must really be the picture it claims to be, whatever the sender says
    if (sniffFileType(bytes) !== declared) return json({ error: 'The file is not the kind of file it says it is' }, 415);
    if ((await sha256Hex(bytes)) !== hash) return json({ error: 'The picture does not match its hash' }, 400);
    await deps.objects.put(me.userId, hash, bytes, declared);
    return json({ ok: true });
  }

  if (request.method === 'GET') {
    const id = url.searchParams.get('id') ?? '';
    const name = url.searchParams.get('name') ?? '';
    const version = parseVersion(url.searchParams.get('version'));
    if (!PROJECT_ID.test(id) || !(FILE_NAME.test(name) || AUDIO_NAME.test(name)) || Number.isNaN(version)) return json({ error: 'Invalid project or file name' }, 400);
    // the project (or its draft) must exist in the space the page is working in; the picture is then named by its own manifest
    const project = url.searchParams.get('draft') === '1' ? await deps.store.draftGet(me, id) : await deps.store.get(me, id, version);
    if (!project) return json({ error: 'Not found' }, 404);
    const hash = name === 'thumb.png' ? project.thumb : (() => { const mf = readManifest(project.manifest); return mf?.parts.find((p) => p.file === name)?.hash ?? mf?.extra.find((f) => f.file === name)?.hash; })();
    if (!hash) return json({ error: 'Not found' }, 404);
    const file = await deps.objects.get(me.userId, hash);
    if (!file) return json({ error: 'Not found' }, 404);
    return new Response(file.body, { headers: { 'cache-control': 'private, max-age=300', 'content-type': file.type, 'x-content-type-options': 'nosniff' } });
  }
  return json({ error: 'Method not allowed' }, 405);
};

/**
 * Unsaved work, kept automatically while a model is being made: `GET` lists drafts (or `?id=` reads one), `POST` replaces the draft of a
 * model (there is one per model), `DELETE ?id=` drops it. A draft is not a version and never counts against a project's limit.
 */
export const handleProjectDrafts = async (request: Request, deps: Deps): Promise<Response> => {
  const g = await guard(request, deps, request.method !== 'GET');
  if ('response' in g) return g.response;
  const me = g.actor;
  const url = new URL(request.url);
  try {
    if (request.method === 'GET') {
      const id = url.searchParams.get('id');
      if (!id) return json({ drafts: await deps.store.draftList(me) });
      if (!PROJECT_ID.test(id)) return json({ error: 'Invalid draft id' }, 400);
      const draft = await deps.store.draftGet(me, id);
      return draft ? json(draft) : json({ error: 'Not found' }, 404);
    }
    if (request.method === 'POST') {
      let body: { id?: unknown; manifest?: unknown; name?: unknown; thumb?: unknown };
      try {
        body = (await request.json()) as typeof body;
      } catch {
        return json({ error: 'Invalid JSON' }, 400);
      }
      const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
      const manifest = readManifest(body.manifest);
      const id = typeof body.id === 'string' ? body.id : '';
      if (!name || !manifest || !PROJECT_ID.test(id)) return json({ error: 'A draft id, a name and a manifest of parts with picture hashes are required' }, 400);
      const thumb = typeof body.thumb === 'string' && HASH.test(body.thumb) ? body.thumb : null;
      const hashes = hashesOf(body.manifest, thumb);
      const present = await Promise.all(hashes.map((h) => deps.objects.has(me.userId, h)));
      const missing = hashes.filter((_, i) => !present[i]);
      if (missing.length) return json({ error: 'Some pictures are not stored yet', missing }, 400);
      const { draft, released } = await deps.store.draftSave(me, { hashes, id, manifest: manifest.raw, name, parts: manifest.parts.length, thumb });
      if (released.length) await release(deps, me, released);
      return json(draft);
    }
    if (request.method === 'DELETE') {
      const id = url.searchParams.get('id') ?? '';
      if (!PROJECT_ID.test(id)) return json({ error: 'Invalid draft id' }, 400);
      const { released, removed } = await deps.store.draftRemove(me, id);
      if (!removed) return json({ error: 'Not found' }, 404);
      await release(deps, me, released);
      return json({ ok: true });
    }
    return json({ error: 'Method not allowed' }, 405);
  } catch (e) {
    return errorResponse(e);
  }
};

const NAME_MAX = 80;
const DESCRIPTION_MAX = 2000;
const newGalleryId = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return `gal_${[...bytes].map((b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('')}`;
};
const dimension = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 20_000 ? v : 0);

/**
 * The person's picture library, kept here and not in LobeHub: `GET` lists (`?origin=generated|uploaded`), `POST` adds a picture whose
 * bytes were uploaded first (a picture from the same generation is stored once), `DELETE ?id=` removes one and frees its files.
 */
export const handleGallery = async (request: Request, deps: Deps): Promise<Response> => {
  const g = await guard(request, deps, request.method !== 'GET');
  if ('response' in g) return g.response;
  const me = g.actor;
  const url = new URL(request.url);
  try {
    if (request.method === 'GET') {
      const origin = url.searchParams.get('origin');
      if (origin !== null && origin !== 'generated' && origin !== 'uploaded') return json({ error: 'Invalid origin' }, 400);
      return json({ items: await deps.store.galleryList(me, (origin as GalleryRow['origin'] | null) ?? undefined) });
    }
    if (request.method === 'POST') {
      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return json({ error: 'Invalid JSON' }, 400);
      }
      const origin = body.origin === 'generated' || body.origin === 'uploaded' ? body.origin : null;
      const name = typeof body.name === 'string' ? body.name.trim().slice(0, NAME_MAX) : '';
      const hash = typeof body.hash === 'string' && HASH.test(body.hash) ? body.hash : null;
      const thumb = typeof body.thumb === 'string' && HASH.test(body.thumb) ? body.thumb : null;
      const sourceId = typeof body.sourceId === 'string' && /^[\w-]{1,80}$/.test(body.sourceId) ? body.sourceId : null;
      if (!origin || !name || !hash) return json({ error: 'An origin, a name and the hash of an uploaded picture are required' }, 400);
      const wanted = [hash, ...(thumb ? [thumb] : [])];
      const present = await Promise.all(wanted.map((h) => deps.objects.has(me.userId, h)));
      const missing = wanted.filter((_, i) => !present[i]);
      if (missing.length) return json({ error: 'Some pictures are not stored yet', missing }, 400);
      const { created, item } = await deps.store.galleryAdd(me, {
        bytes: dimension(body.bytes),
        description: typeof body.description === 'string' ? body.description.trim().slice(0, DESCRIPTION_MAX) : '',
        hash,
        height: dimension(body.height),
        id: newGalleryId(),
        name,
        origin,
        sourceId,
        thumb,
        width: dimension(body.width),
      });
      return json({ created, item });
    }
    if (request.method === 'DELETE') {
      const id = url.searchParams.get('id') ?? '';
      if (!GALLERY_ID.test(id)) return json({ error: 'Invalid picture id' }, 400);
      const { released, removed } = await deps.store.galleryRemove(me, id);
      if (!removed) return json({ error: 'Not found' }, 404);
      await release(deps, me, released);
      return json({ ok: true });
    }
    return json({ error: 'Method not allowed' }, 405);
  } catch (e) {
    return errorResponse(e);
  }
};

/** `GET ?id=&kind=full|thumb` serves a gallery picture to its owner (in the space the page works in). */
export const handleGalleryFile = async (request: Request, deps: Deps): Promise<Response> => {
  const g = await guard(request, deps, false);
  if ('response' in g) return g.response;
  const me = g.actor;
  if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405);
  const url = new URL(request.url);
  const id = url.searchParams.get('id') ?? '';
  const kind = url.searchParams.get('kind') === 'thumb' ? 'thumb' : 'full';
  if (!GALLERY_ID.test(id)) return json({ error: 'Invalid picture id' }, 400);
  const item = await deps.store.galleryGet(me, id);
  if (!item) return json({ error: 'Not found' }, 404);
  const file = await deps.objects.get(me.userId, kind === 'thumb' ? (item.thumb ?? item.hash) : item.hash);
  if (!file) return json({ error: 'Not found' }, 404);
  return new Response(file.body, { headers: { 'cache-control': 'private, max-age=300', 'content-type': file.type, 'x-content-type-options': 'nosniff' } });
};
