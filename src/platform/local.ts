/**
 * A platform that needs no server: projects, drafts and the gallery live in this browser (IndexedDB), there is no account, and the
 * AI calls are not available until a provider is plugged in. It is what the open-source editor runs on by itself.
 */
import { sniffFileType } from '../lib/imageType.ts';
import { type DraftDetail, type DraftRow, newProjectId, type ProjectDetail, type ProjectRow, ProjectError, type SaveInput, sha256Hex, type VersionRow, type VoiceLibraryItem, withHashes } from './contract.ts';
import type { GalleryItem } from './contract.ts';
import { type LocalDb, memoryDb } from './localDb.ts';
import type { PlatformServices } from './types.ts';

const AUTO_NOTE = 'Autosave';
const MAX_VERSIONS = 20;
const MAX_DRAFTS = 20;

interface StoredVersion {
  auto: boolean;
  createdAt: string;
  files: Record<string, string>;
  manifest: ProjectDetail['manifest'];
  note: string;
  parts: number;
  pinned: boolean;
  thumb: string | null;
  version: number;
}
interface StoredProject { createdAt: string; id: string; name: string; updatedAt: string; versions: StoredVersion[] }
interface StoredDraft { files: Record<string, string>; id: string; manifest: DraftDetail['manifest']; name: string; parts: number; thumb: string | null; updatedAt: string }

const unavailable = (what: string) => async (): Promise<never> => {
  throw new Error(`${what} needs an AI provider, which this build does not have`);
};

export interface LocalPlatformOptions {
  db?: LocalDb;
  /** Supply AI calls (a bring-your-own-key provider, say); without them every AI call fails with a clear message. */
  ai?: Partial<PlatformServices['ai']>;
}

export function createLocalPlatform({ db = memoryDb(), ai = {} }: LocalPlatformOptions = {}): PlatformServices {
  const urls = new Map<string, string>();
  const hold = async (key: string, hash: string | null | undefined): Promise<void> => {
    if (!hash || urls.has(key)) return;
    const blob = await db.get<Blob>('blobs', hash);
    if (blob) urls.set(key, URL.createObjectURL(blob));
  };
  const urlOf = (key: string): string => urls.get(key) ?? '';

  const storeFiles = async (input: Pick<SaveInput, 'files' | 'manifest' | 'thumb'>) => {
    const all = [...input.files, { blob: input.thumb, name: 'thumb.png' }];
    const files: Record<string, string> = {};
    for (const f of all) {
      const bytes = await f.blob.arrayBuffer();
      const hash = await sha256Hex(bytes);
      files[f.name] = hash;
      if (!(await db.get('blobs', hash))) await db.put('blobs', hash, new Blob([bytes], { type: sniffFileType(bytes) ?? f.blob.type ?? 'image/png' }));
    }
    const byName = new Map(Object.entries(files));
    return { files, manifest: withHashes(input.manifest, byName) as ProjectDetail['manifest'], thumb: files['thumb.png'] };
  };

  const rowOf = (p: StoredProject): ProjectRow => {
    const v = p.versions[p.versions.length - 1];
    return { createdAt: p.createdAt, id: p.id, name: p.name, parts: v.parts, thumb: v.thumb, updatedAt: p.updatedAt, version: v.version };
  };
  const versionOf = (p: StoredProject, version?: number): StoredVersion => {
    const v = version ? p.versions.find((x) => x.version === version) : p.versions[p.versions.length - 1];
    if (!v) throw new ProjectError('Version not found', 404);
    return v;
  };
  const load = async (id: string): Promise<StoredProject> => {
    const p = await db.get<StoredProject>('projects', id);
    if (!p) throw new ProjectError('Project not found', 404);
    return p;
  };
  const prime = async (id: string, v: StoredVersion, names = Object.keys(v.files)): Promise<void> => {
    for (const n of names) await hold(`p:${id}:${n}:${v.version}`, v.files[n]);
    await hold(`p:${id}:thumb.png:0`, v.files['thumb.png']);
  };

  const projects: PlatformServices['projects'] = {
    async deleteDraft(id) { await db.delete('drafts', id); },
    async deleteProject(id) { await load(id); await db.delete('projects', id); },
    async fetchProjectFile(id, name, version, draft = false) {
      const hash = draft ? (await db.get<StoredDraft>('drafts', id))?.files[name] : versionOf(await load(id), version).files[name];
      const blob = hash ? await db.get<Blob>('blobs', hash) : undefined;
      if (!blob) throw new ProjectError(`file ${name}: 404`, 404);
      return blob;
    },
    async getDraft(id) {
      const d = await db.get<StoredDraft>('drafts', id);
      if (!d) throw new ProjectError('Draft not found', 404);
      for (const n of Object.keys(d.files)) await hold(`d:${id}:${n}`, d.files[n]);
      return { id: d.id, manifest: d.manifest, name: d.name, parts: d.parts, thumb: d.thumb, updatedAt: d.updatedAt };
    },
    async getProject(id, version) {
      const p = await load(id);
      const v = versionOf(p, version);
      await prime(id, v);
      return { ...rowOf(p), manifest: v.manifest, parts: v.parts, thumb: v.thumb, version: v.version };
    },
    async listDrafts() {
      const rows = (await db.all<StoredDraft>('drafts')).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      for (const d of rows) await hold(`d:${d.id}:thumb.png`, d.thumb);
      return rows.map(({ id, name, parts, thumb, updatedAt }): DraftRow => ({ id, name, parts, thumb, updatedAt }));
    },
    async listProjects() {
      const all = (await db.all<StoredProject>('projects')).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      for (const p of all) {
        const latest = p.versions[p.versions.length - 1];
        await hold(`p:${p.id}:thumb.png:0`, latest.thumb);
        await hold(`p:${p.id}:thumb.png:${latest.version}`, latest.thumb);
      }
      return all.map(rowOf);
    },
    async listVersions(id) {
      const p = await load(id);
      for (const v of p.versions) await hold(`p:${id}:thumb.png:${v.version}`, v.thumb);
      return [...p.versions].reverse().map(({ createdAt, note, parts, pinned, thumb, version }): VersionRow => ({ createdAt, note, parts, pinned, thumb, version }));
    },
    async noteVersion(id, version, note) {
      const p = await load(id);
      versionOf(p, version).note = note;
      await db.put('projects', id, p);
    },
    newProjectId,
    async pinVersion(id, version, pinned) {
      const p = await load(id);
      versionOf(p, version).pinned = pinned;
      await db.put('projects', id, p);
    },
    projectFileUrl: (id, name, version, draft = false) => urlOf(draft ? `d:${id}:${name}` : name === 'thumb.png' ? `p:${id}:thumb.png:${version ?? 0}` : `p:${id}:${name}:${version ?? 0}`),
    async removeVersion(id, version) {
      const p = await load(id);
      if (p.versions[p.versions.length - 1].version === version) throw new ProjectError('The current version cannot be removed', 409);
      p.versions = p.versions.filter((v) => v.version !== version);
      await db.put('projects', id, p);
    },
    async renameProject(id, name) {
      const p = await load(id);
      const cur = versionOf(p);
      const rawManifest = cur.manifest as unknown as Record<string, unknown>;
      const rawChar = rawManifest.character as { profile?: { name?: unknown } } | undefined;
      const hasProfileName = typeof rawChar?.profile?.name === 'string' && rawChar.profile.name.trim().length > 0;
      const nextManifest = {
        ...rawManifest,
        name,
        ...(hasProfileName ? { character: { ...rawChar, profile: { ...rawChar!.profile, name } } } : {}),
      } as unknown as StoredVersion['manifest'];
      p.name = name;
      p.updatedAt = new Date().toISOString();
      p.versions.push({ ...cur, auto: false, createdAt: p.updatedAt, manifest: nextManifest, note: 'Renamed', pinned: false, version: cur.version + 1 });
      await db.put('projects', id, p);
      return rowOf(p);
    },
    async restoreVersion(id, version) {
      const p = await load(id);
      const v = versionOf(p, version);
      const now = new Date().toISOString();
      p.updatedAt = now;
      p.versions.push({ ...v, auto: false, createdAt: now, note: `Restored v${version}`, pinned: false, version: p.versions[p.versions.length - 1].version + 1 });
      await db.put('projects', id, p);
      return rowOf(p);
    },
    async saveDraft(input) {
      const stored = await storeFiles(input);
      const row: StoredDraft = { files: stored.files, id: input.id, manifest: stored.manifest, name: input.name, parts: input.manifest.parts.length, thumb: stored.thumb, updatedAt: new Date().toISOString() };
      await db.put('drafts', input.id, row);
      const drafts = (await db.all<StoredDraft>('drafts')).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      for (const old of drafts.slice(MAX_DRAFTS)) await db.delete('drafts', old.id);
      return { id: row.id, name: row.name, parts: row.parts, thumb: row.thumb, updatedAt: row.updatedAt };
    },
    async saveProject(input) {
      const id = input.id ?? newProjectId();
      const stored = await storeFiles(input);
      const now = new Date().toISOString();
      const p = (await db.get<StoredProject>('projects', id)) ?? { createdAt: now, id, name: input.name, updatedAt: now, versions: [] };
      const last = p.versions[p.versions.length - 1];
      const next: StoredVersion = { auto: !!input.auto, createdAt: now, files: stored.files, manifest: stored.manifest, note: input.auto ? AUTO_NOTE : (input.note ?? ''), parts: input.manifest.parts.length, pinned: false, thumb: stored.thumb, version: (last?.version ?? 0) + 1 };
      // an autosave takes the place of the autosave before it instead of adding to the history
      if (input.auto && last?.auto && !last.pinned) p.versions[p.versions.length - 1] = { ...next, version: last.version };
      else p.versions.push(next);
      // keep the newest versions; pinned ones are never dropped
      while (p.versions.length > MAX_VERSIONS) {
        const drop = p.versions.findIndex((v, i) => !v.pinned && i < p.versions.length - 1);
        if (drop < 0) break;
        p.versions.splice(drop, 1);
      }
      p.name = input.name;
      p.updatedAt = now;
      await db.put('projects', id, p);
      await db.delete('drafts', id);
      await prime(id, p.versions[p.versions.length - 1]);
      return rowOf(p);
    },
  };

  const gallery: PlatformServices['gallery'] = {
    async addToGallery(file, meta) {
      const bytes = await file.arrayBuffer();
      const hash = await sha256Hex(bytes);
      if (meta.sourceId) {
        const existing = (await db.all<GalleryItem & { sourceId?: string }>('gallery')).find((g) => g.sourceId === meta.sourceId);
        if (existing) return { created: false, item: existing };
      }
      const type = sniffFileType(bytes) ?? file.type ?? 'image/png';
      await db.put('blobs', hash, new Blob([bytes], { type }));
      const bmp = await createImageBitmap(file).catch(() => null);
      const item: GalleryItem & { sourceId?: string } = {
        bytes: bytes.byteLength, createdAt: new Date().toISOString(), description: meta.description ?? '', hash,
        height: bmp?.height ?? 0, id: `gal_${newProjectId().slice(4)}`, name: meta.name, origin: meta.origin, thumb: hash, width: bmp?.width ?? 0,
        ...(meta.sourceId ? { sourceId: meta.sourceId } : {}),
      };
      bmp?.close();
      await db.put('gallery', item.id, item);
      await hold(`g:${item.id}:thumb`, hash);
      await hold(`g:${item.id}:full`, hash);
      return { created: true, item };
    },
    async deleteGalleryItem(id) { await db.delete('gallery', id); },
    async fetchGalleryBlob(id) {
      const item = await db.get<GalleryItem>('gallery', id);
      const blob = item ? await db.get<Blob>('blobs', item.hash) : undefined;
      if (!blob) throw new Error('picture: 404');
      return blob;
    },
    galleryFileUrl: (id, kind = 'thumb') => urlOf(`g:${id}:${kind}`),
    async listGallery(origin) {
      const items = (await db.all<GalleryItem>('gallery')).filter((g) => !origin || g.origin === origin).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      for (const g of items) { await hold(`g:${g.id}:thumb`, g.hash); await hold(`g:${g.id}:full`, g.hash); }
      return items;
    },
  };

  const voices: NonNullable<PlatformServices['voices']> = {
    async deleteVoice(id) {
      await db.delete('voices', id);
    },
    async listVoices() {
      const items = (await db.all<VoiceLibraryItem>('voices')).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      for (const v of items) {
        if (v.sampleHash) await hold(`v:${v.id}`, v.sampleHash);
      }
      return items;
    },
    async renameVoice(id, name) {
      const item = await db.get<VoiceLibraryItem>('voices', id);
      if (!item) throw new ProjectError('Voice not found', 404);
      const next: VoiceLibraryItem = { ...item, name: name.trim() || item.name, updatedAt: new Date().toISOString() };
      await db.put('voices', id, next);
      return next;
    },
    async updateVoice(id, patch) {
      const item = await db.get<VoiceLibraryItem>('voices', id);
      if (!item) throw new ProjectError('Voice not found', 404);
      const next: VoiceLibraryItem = {
        ...item,
        ...(patch.description !== undefined ? { description: patch.description.trim() } : {}),
        ...(patch.name !== undefined ? { name: patch.name.trim() || item.name } : {}),
        ...(patch.tags !== undefined ? { tags: patch.tags.map((t) => t.trim()).filter(Boolean).slice(0, 10) } : {}),
        updatedAt: new Date().toISOString(),
      };
      await db.put('voices', id, next);
      return next;
    },
    async saveVoice(input) {
      let sampleHash: string | null = null;
      let sampleBytes = 0;
      if (input.sampleAudio) {
        const bytes = await input.sampleAudio.arrayBuffer();
        sampleHash = await sha256Hex(bytes);
        sampleBytes = bytes.byteLength;
        const type = sniffFileType(bytes) ?? input.sampleAudio.type ?? 'audio/wav';
        if (!(await db.get('blobs', sampleHash))) await db.put('blobs', sampleHash, new Blob([bytes], { type }));
      }
      const now = new Date().toISOString();
      const item: VoiceLibraryItem = {
        createdAt: now,
        description: input.description?.trim() ?? '',
        id: `voc_${newProjectId().slice(4)}`,
        model: input.model,
        name: input.name.trim() || 'Voice',
        provider: input.provider,
        sampleBytes,
        sampleHash,
        sampleSec: input.sampleSec ?? 0,
        sourceVendor: input.sourceVendor,
        tags: input.tags ?? [],
        updatedAt: now,
        visibility: 'private',
        voiceId: input.voiceId,
      };
      await db.put('voices', item.id, item);
      if (sampleHash) await hold(`v:${item.id}`, sampleHash);
      return item;
    },
    voiceSampleUrl: (id) => urlOf(`v:${id}`),
  };

  return {
    account: { fetchSession: async () => ({ lobehubUrl: '', user: { email: null, id: 'local', image: null, name: 'Local' } }), signInUrl: () => '#', signOut: async () => undefined },
    ai: {
      askAssistant: unavailable('The assistant'),
      createImageTopic: unavailable('Generating pictures'),
      detectParts: unavailable('Detecting parts'),
      fetchGeneratedBlob: unavailable('Generating pictures'),
      fetchImagePricing: unavailable('Generating pictures'),
      generateImage: unavailable('Generating pictures'),
      generatedImageUrl: (url: string) => url,
      synthesizeSpeech: unavailable('Speech'),
      uploadReference: unavailable('Generating pictures'),
      ...ai,
    } as PlatformServices['ai'],
    gallery,
    projects,
    voices,
  };
}
