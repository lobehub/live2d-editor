/**
 * A platform that needs no server: projects, drafts and the gallery live in this browser (IndexedDB), there is no account, and the
 * AI calls are not available until a provider is plugged in. It is what the open-source editor runs on by itself.
 */
import { sniffFileType } from '../lib/imageType.ts';
import {
  type DraftDetail,
  type DraftRow,
  extractLookSnapshots,
  type LookSnapshotManifest,
  lookSnapshotFingerprint,
  mergeLookIntoProjectManifest,
  newProjectId,
  primaryLookIdOf,
  type ProjectDetail,
  ProjectError,
  type ProjectRow,
  type SaveInput,
  sha256Hex,
  type VersionRow,
  type VoiceLibraryItem,
  withHashes,
} from './contract.ts';
import type { GalleryItem } from './contract.ts';
import { type LocalDb, memoryDb } from './localDb.ts';
import type { PlatformServices } from './types.ts';

const AUTO_NOTE = 'Autosave';
const MAX_VERSIONS = 20;
const MAX_DRAFTS = 20;

interface StoredLookVersion {
  auto: boolean;
  createdAt: string;
  files: Record<string, string>;
  manifest: LookSnapshotManifest;
  note: string;
  parts: number;
  pinned: boolean;
  thumb: string | null;
  version: number;
}
/** Legacy pre-per-look project version shape (auto-migrated into `lookVersions` on load). */
interface LegacyStoredVersion {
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
interface StoredProject {
  createdAt: string;
  files: Record<string, string>;
  id: string;
  lookVersions: Record<string, StoredLookVersion[]>;
  manifest: ProjectDetail['manifest'];
  name: string;
  parts: number;
  thumb: string | null;
  updatedAt: string;
  version: number;
  /** Present only on pre-migration records in IndexedDB. */
  versions?: LegacyStoredVersion[];
}
interface StoredDraft { files: Record<string, string>; id: string; manifest: DraftDetail['manifest']; name: string; parts: number; thumb: string | null; updatedAt: string }

const unavailable = (what: string) => async (): Promise<never> => {
  throw new Error(`${what} needs an AI provider, which this build does not have`);
};

export interface LocalPlatformOptions {
  db?: LocalDb;
  /** Supply AI calls (a bring-your-own-key provider, say); without them every AI call fails with a clear message. */
  ai?: Partial<PlatformServices['ai']>;
}

const filesFromManifest = (manifest: unknown, thumb: string | null): Record<string, string> => {
  const files: Record<string, string> = {};
  if (thumb) files['thumb.png'] = thumb;
  if (!manifest || typeof manifest !== 'object') return files;
  const m = manifest as {
    looks?: { id?: string; parts?: { file?: string; hash?: string }[]; thumb?: string }[];
    parts?: { file?: string; hash?: string }[];
    split?: { layers?: { file?: string; hash?: string }[]; source?: { file?: string; hash?: string } };
    voice?: { file?: string; hash?: string }[];
  };
  for (const p of m.parts ?? []) if (p?.file && p?.hash) files[p.file] = p.hash;
  if (m.split?.source?.file && m.split.source.hash) files[m.split.source.file] = m.split.source.hash;
  for (const l of m.split?.layers ?? []) if (l?.file && l?.hash) files[l.file] = l.hash;
  for (const v of m.voice ?? []) if (v?.file && v?.hash) files[v.file] = v.hash;
  for (const look of m.looks ?? []) {
    for (const p of look?.parts ?? []) if (p?.file && p?.hash) files[p.file] = p.hash;
    if (look?.id && look.thumb) files[`${look.id}-thumb.png`] = look.thumb;
  }
  return files;
};

const lookFilesOf = (manifest: LookSnapshotManifest, thumb: string | null, lookId: string): Record<string, string> => {
  const files = filesFromManifest(manifest, thumb);
  if (thumb && lookId !== 'main') files[`${lookId}-thumb.png`] = thumb;
  return files;
};

const normalizeStoredProject = (raw: StoredProject): StoredProject => {
  if (raw.lookVersions && raw.manifest) return raw;
  const legacy = raw.versions ?? [];
  const latest = legacy[legacy.length - 1];
  const curManifest = (latest?.manifest ?? raw.manifest) as ProjectDetail['manifest'];
  const curThumb = latest?.thumb ?? raw.thumb ?? null;
  const primaryId = primaryLookIdOf(curManifest);
  const lookVersions: Record<string, StoredLookVersion[]> = {};

  if (legacy.length > 0) {
    lookVersions[primaryId] = legacy.map((v) => {
      const snaps = extractLookSnapshots(v.manifest, v.thumb);
      const primary = snaps[0];
      const manifest = primary?.manifest ?? (v.manifest as unknown as LookSnapshotManifest);
      return {
        auto: v.auto,
        createdAt: v.createdAt,
        files: lookFilesOf(manifest, v.thumb, primaryId),
        manifest,
        note: v.note,
        parts: primary?.parts ?? v.parts,
        pinned: v.pinned,
        thumb: v.thumb,
        version: v.version,
      };
    });
  }

  for (const snap of extractLookSnapshots(curManifest, curThumb)) {
    if (!lookVersions[snap.lookId]?.length) {
      lookVersions[snap.lookId] = [{
        auto: false,
        createdAt: raw.updatedAt,
        files: lookFilesOf(snap.manifest, snap.thumb, snap.lookId),
        manifest: snap.manifest,
        note: '',
        parts: snap.parts,
        pinned: false,
        thumb: snap.thumb,
        version: 1,
      }];
    }
  }

  const primaryList = lookVersions[primaryId] ?? [];
  const primaryVer = primaryList[primaryList.length - 1]?.version ?? latest?.version ?? 1;
  return {
    createdAt: raw.createdAt,
    files: latest?.files ?? filesFromManifest(curManifest, curThumb),
    id: raw.id,
    lookVersions,
    manifest: curManifest,
    name: raw.name,
    parts: latest?.parts ?? (Array.isArray(curManifest?.parts) ? curManifest.parts.length : 0),
    thumb: curThumb,
    updatedAt: raw.updatedAt,
    version: primaryVer,
  };
};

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

  const rowOf = (p: StoredProject): ProjectRow => ({
    createdAt: p.createdAt,
    id: p.id,
    name: p.name,
    parts: p.parts,
    thumb: p.thumb,
    updatedAt: p.updatedAt,
    version: p.version,
  });

  const load = async (id: string): Promise<StoredProject> => {
    const raw = await db.get<StoredProject>('projects', id);
    if (!raw) throw new ProjectError('Project not found', 404);
    return normalizeStoredProject(raw);
  };

  const lookListOf = (p: StoredProject, lookId?: string): { list: StoredLookVersion[]; targetLookId: string } => {
    const targetLookId = lookId || primaryLookIdOf(p.manifest);
    const list = p.lookVersions[targetLookId] ?? [];
    return { list, targetLookId };
  };

  const lookVersionOf = (p: StoredProject, version: number | undefined, lookId?: string): { targetLookId: string; v: StoredLookVersion } => {
    const { list, targetLookId } = lookListOf(p, lookId);
    const v = version !== undefined ? list.find((x) => x.version === version) : list[list.length - 1];
    if (!v) throw new ProjectError('Version not found', 404);
    return { targetLookId, v };
  };

  const fileKey = (id: string, name: string, version: number | undefined, draft: boolean, lookId?: string): string => {
    if (draft) return `d:${id}:${name}`;
    const scope = lookId ? `${lookId}:` : '';
    return `p:${id}:${scope}${name}:${version ?? 0}`;
  };

  const primeCurrent = async (p: StoredProject): Promise<void> => {
    for (const [n, h] of Object.entries(p.files)) {
      await hold(fileKey(p.id, n, undefined, false), h);
      await hold(fileKey(p.id, n, p.version, false), h);
    }
    await hold(fileKey(p.id, 'thumb.png', undefined, false), p.thumb);
    await hold(fileKey(p.id, 'thumb.png', p.version, false), p.thumb);
  };

  const primeLookVersion = async (id: string, lookId: string, v: StoredLookVersion, isPrimary: boolean): Promise<void> => {
    for (const [n, h] of Object.entries(v.files)) {
      await hold(fileKey(id, n, v.version, false, lookId), h);
      if (isPrimary) await hold(fileKey(id, n, v.version, false), h);
    }
    await hold(fileKey(id, 'thumb.png', v.version, false, lookId), v.thumb);
    if (isPrimary) await hold(fileKey(id, 'thumb.png', v.version, false), v.thumb);
  };

  const projects: PlatformServices['projects'] = {
    async deleteDraft(id) { await db.delete('drafts', id); },
    async deleteProject(id) { await load(id); await db.delete('projects', id); },
    async fetchProjectFile(id, name, version, draft = false, lookId, knownHash) {
      if (knownHash) {
        const direct = await db.get<Blob>('blobs', knownHash);
        if (direct) return direct;
      }
      let hash: string | undefined;
      if (draft) {
        hash = (await db.get<StoredDraft>('drafts', id))?.files[name];
      } else {
        const p = await load(id);
        if (version === undefined) {
          hash = p.files[name];
        } else {
          const { v } = lookVersionOf(p, version, lookId);
          hash = name === 'thumb.png' ? (v.thumb ?? undefined) : (v.files[name] ?? p.files[name]);
        }
      }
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
    async getProject(id, version, lookId) {
      const p = await load(id);
      if (version === undefined) {
        await primeCurrent(p);
        return { ...rowOf(p), manifest: p.manifest, parts: p.parts, thumb: p.thumb, version: p.version };
      }
      const primaryId = primaryLookIdOf(p.manifest);
      const { targetLookId, v } = lookVersionOf(p, version, lookId);
      await primeLookVersion(id, targetLookId, v, targetLookId === primaryId);
      if (lookId !== undefined) {
        return {
          ...rowOf(p),
          manifest: v.manifest as unknown as ProjectDetail['manifest'],
          parts: v.parts,
          thumb: v.thumb,
          version: v.version,
        };
      }
      const merged = mergeLookIntoProjectManifest(p.manifest, p.thumb, targetLookId, v.manifest, v.thumb);
      return {
        ...rowOf(p),
        manifest: (merged?.manifest ?? v.manifest) as unknown as ProjectDetail['manifest'],
        parts: v.parts,
        thumb: v.thumb,
        version: v.version,
      };
    },
    async listDrafts() {
      const rows = (await db.all<StoredDraft>('drafts')).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      for (const d of rows) await hold(`d:${d.id}:thumb.png`, d.thumb);
      return rows.map(({ id, name, parts, thumb, updatedAt }): DraftRow => ({ id, name, parts, thumb, updatedAt }));
    },
    async listProjects() {
      const all = (await db.all<StoredProject>('projects')).map(normalizeStoredProject).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      for (const p of all) {
        await hold(fileKey(p.id, 'thumb.png', undefined, false), p.thumb);
        await hold(fileKey(p.id, 'thumb.png', p.version, false), p.thumb);
      }
      return all.map(rowOf);
    },
    async listVersions(id, lookId) {
      const p = await load(id);
      const primaryId = primaryLookIdOf(p.manifest);
      const { list, targetLookId } = lookListOf(p, lookId);
      for (const v of list) await primeLookVersion(id, targetLookId, v, targetLookId === primaryId);
      return [...list].reverse().map((v, idx): VersionRow => ({
        createdAt: v.createdAt,
        current: idx === 0,
        lookId: targetLookId,
        note: v.note,
        parts: v.parts,
        pinned: v.pinned,
        thumb: v.thumb,
        version: v.version,
      }));
    },
    async noteVersion(id, version, note, lookId) {
      const p = await load(id);
      lookVersionOf(p, version, lookId).v.note = note;
      await db.put('projects', id, p);
    },
    newProjectId,
    async pinVersion(id, version, pinned, lookId) {
      const p = await load(id);
      lookVersionOf(p, version, lookId).v.pinned = pinned;
      await db.put('projects', id, p);
    },
    projectFileUrl: (id, name, version, draft = false, lookId) => urlOf(fileKey(id, name, version, draft, lookId)),
    async removeVersion(id, version, lookId) {
      const p = await load(id);
      const { list, targetLookId } = lookListOf(p, lookId);
      if (!list.length) throw new ProjectError('Version not found', 404);
      if (list[list.length - 1].version === version) throw new ProjectError('The current version cannot be removed', 409);
      const next = list.filter((v) => v.version !== version);
      if (next.length === list.length) throw new ProjectError('Version not found', 404);
      p.lookVersions[targetLookId] = next;
      await db.put('projects', id, p);
    },
    async renameProject(id, name) {
      const p = await load(id);
      const rawManifest = p.manifest as unknown as Record<string, unknown>;
      const rawChar = rawManifest.character as { profile?: { name?: unknown } } | undefined;
      const hasProfileName = typeof rawChar?.profile?.name === 'string' && rawChar.profile.name.trim().length > 0;
      const nextManifest = {
        ...rawManifest,
        name,
        ...(hasProfileName ? { character: { ...rawChar, profile: { ...rawChar!.profile, name } } } : {}),
      } as unknown as ProjectDetail['manifest'];
      p.name = name;
      p.manifest = nextManifest;
      p.updatedAt = new Date().toISOString();
      await db.put('projects', id, p);
      return rowOf(p);
    },
    async restoreVersion(id, version, lookId) {
      const p = await load(id);
      const { targetLookId, v } = lookVersionOf(p, version, lookId);
      const merged = mergeLookIntoProjectManifest(p.manifest, p.thumb, targetLookId, v.manifest, v.thumb);
      if (!merged) throw new ProjectError('That version cannot be restored', 409);
      const now = new Date().toISOString();
      const list = p.lookVersions[targetLookId] ?? [];
      const nextVer = (list[list.length - 1]?.version ?? 0) + 1;
      const nextEntry: StoredLookVersion = {
        ...v,
        auto: false,
        createdAt: now,
        note: `Restored from v${version}`,
        pinned: false,
        version: nextVer,
      };
      list.push(nextEntry);
      while (list.length > MAX_VERSIONS) {
        const drop = list.findIndex((x, i) => !x.pinned && i < list.length - 1);
        if (drop < 0) break;
        list.splice(drop, 1);
      }
      p.lookVersions[targetLookId] = list;
      p.manifest = merged.manifest as ProjectDetail['manifest'];
      p.parts = merged.parts;
      p.thumb = merged.thumb;
      p.files = filesFromManifest(p.manifest, p.thumb);
      if (targetLookId === primaryLookIdOf(p.manifest)) p.version = nextVer;
      p.updatedAt = now;
      await db.put('projects', id, p);
      await primeCurrent(p);
      await primeLookVersion(id, targetLookId, nextEntry, targetLookId === primaryLookIdOf(p.manifest));
      return { ...rowOf(p), lookVersion: nextVer };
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
      const rawExisting = await db.get<StoredProject>('projects', id);
      const p: StoredProject = rawExisting
        ? normalizeStoredProject(rawExisting)
        : {
          createdAt: now,
          files: stored.files,
          id,
          lookVersions: {},
          manifest: stored.manifest,
          name: input.name,
          parts: input.manifest.parts.length,
          thumb: stored.thumb,
          updatedAt: now,
          version: 0,
        };

      const snapshots = extractLookSnapshots(stored.manifest, stored.thumb);
      const activeLookIds = new Set(snapshots.map((s) => s.lookId));
      const primaryId = primaryLookIdOf(stored.manifest);
      const manualNote = !input.auto && (input.note?.trim() ?? '');
      const targetNoteLookId = input.lookId && activeLookIds.has(input.lookId) ? input.lookId : primaryId;

      // Drop version histories for looks that were removed from this character.
      for (const existingLookId of Object.keys(p.lookVersions)) {
        if (!activeLookIds.has(existingLookId)) delete p.lookVersions[existingLookId];
      }

      for (const snap of snapshots) {
        const list = p.lookVersions[snap.lookId] ?? [];
        const last = list[list.length - 1];
        const lastFp = last
          ? lookSnapshotFingerprint({ lookId: snap.lookId, manifest: last.manifest, thumb: last.thumb })
          : null;
        const changed = lastFp === null || lastFp !== snap.fingerprint;
        const forceManual = Boolean(manualNote && snap.lookId === targetNoteLookId);
        const forceFirstSave = !rawExisting;

        if (changed || forceManual || forceFirstSave) {
          const next: StoredLookVersion = {
            auto: !!input.auto,
            createdAt: now,
            files: lookFilesOf(snap.manifest, snap.thumb, snap.lookId),
            manifest: snap.manifest,
            note: input.auto ? AUTO_NOTE : (snap.lookId === targetNoteLookId ? (input.note ?? '') : ''),
            parts: snap.parts,
            pinned: false,
            thumb: snap.thumb,
            version: (last?.version ?? 0) + 1,
          };
          // an autosave takes the place of the autosave before it instead of adding to the history
          if (input.auto && last?.auto && !last.pinned) list[list.length - 1] = { ...next, version: last.version };
          else list.push(next);
          while (list.length > MAX_VERSIONS) {
            const drop = list.findIndex((v, i) => !v.pinned && i < list.length - 1);
            if (drop < 0) break;
            list.splice(drop, 1);
          }
          p.lookVersions[snap.lookId] = list;
        }
      }

      const primaryList = p.lookVersions[primaryId] ?? [];
      p.version = primaryList[primaryList.length - 1]?.version ?? 1;
      p.name = input.name;
      p.manifest = stored.manifest;
      p.parts = stored.manifest.parts.length;
      p.thumb = stored.thumb;
      p.files = stored.files;
      p.updatedAt = now;

      await db.put('projects', id, p);
      await db.delete('drafts', id);
      await primeCurrent(p);
      for (const snap of snapshots) {
        const latest = p.lookVersions[snap.lookId]?.[p.lookVersions[snap.lookId].length - 1];
        if (latest) await primeLookVersion(id, snap.lookId, latest, snap.isPrimary);
      }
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
