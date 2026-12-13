import { sniffFileType } from './imageType.ts';
import { getActiveWorkspaceId, getWorkspaceHeaders } from './workspace.ts';

export interface ProjectRow {
  createdAt: string;
  id: string;
  name: string;
  parts: number;
  /** the hash of the version's thumbnail picture (served as the file `thumb.png`), or null */
  thumb: string | null;
  updatedAt: string;
  version: number;
}

export interface ProjectDetail extends ProjectRow {
  manifest: { canvas: { height: number; width: number }; parts: { file: string; id: string }[]; split?: { layers: { file: string; id: string }[]; source: { file: string }; tier: string } } & Record<string, unknown>;
}

export interface VersionRow {
  createdAt: string;
  note: string;
  parts: number;
  pinned: boolean;
  thumb: string | null;
  version: number;
}

export class ProjectError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export const apiRequest = async <T>(url: string, init: RequestInit = {}): Promise<T> => {
  const res = await fetch(url, { ...init, credentials: 'same-origin', headers: { ...getWorkspaceHeaders(), ...(init.headers as Record<string, string>) } });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new ProjectError(body?.error ?? `request failed (${res.status})`, res.status);
  }
  return (await res.json()) as T;
};
export const apiSend = <T>(url: string, body: unknown, method = 'POST'): Promise<T> => apiRequest<T>(url, { body: JSON.stringify(body), headers: { 'content-type': 'application/json' }, method });

/** The workspace id to put in a picture link (a picture tag cannot send the workspace header). */
export const getActiveWorkspaceIdForLinks = (): string | null => getActiveWorkspaceId();

export const newProjectId = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return `prj_${[...bytes].map((b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('')}`;
};

export const sha256Hex = async (bytes: ArrayBuffer): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');

export const listProjects = async (): Promise<ProjectRow[]> => (await apiRequest<{ projects: ProjectRow[] }>('/api/projects')).projects;
export const getProject = (id: string, version?: number): Promise<ProjectDetail> => apiRequest<ProjectDetail>(`/api/projects?${new URLSearchParams({ id, ...(version ? { version: String(version) } : {}) })}`);
export const deleteProject = (id: string): Promise<void> => apiRequest(`/api/projects?${new URLSearchParams({ id })}`, { method: 'DELETE' });

export const listVersions = async (id: string): Promise<VersionRow[]> => (await apiRequest<{ versions: VersionRow[] }>(`/api/project-versions?${new URLSearchParams({ id })}`)).versions;
export const restoreVersion = (id: string, version: number): Promise<ProjectRow> => apiSend('/api/project-versions', { action: 'restore', id, version });
export const pinVersion = (id: string, version: number, pinned: boolean): Promise<void> => apiSend('/api/project-versions', { action: pinned ? 'pin' : 'unpin', id, version });
export const noteVersion = (id: string, version: number, note: string): Promise<void> => apiSend('/api/project-versions', { action: 'note', id, note, version });
export const removeVersion = (id: string, version: number): Promise<void> => apiRequest(`/api/project-versions?${new URLSearchParams({ id, version: String(version) })}`, { method: 'DELETE' });

/** A link for a stored picture, usable in an image tag (which cannot send the workspace header, so the link names it). */
export const projectFileUrl = (id: string, name: string, version?: number, draft = false): string => {
  const ws = getActiveWorkspaceId();
  return `/api/project-file?${new URLSearchParams({ id, name, ...(version ? { version: String(version) } : {}), ...(draft ? { draft: '1' } : {}), ...(ws ? { ws } : {}) })}`;
};

export const fetchProjectFile = async (id: string, name: string, version?: number, draft = false): Promise<Blob> => {
  const res = await fetch(projectFileUrl(id, name, version, draft), { credentials: 'same-origin' });
  if (!res.ok) throw new ProjectError(`file ${name}: ${res.status}`, res.status);
  return res.blob();
};

/** the raw split kept with a work: the picture it came from and each layer as drawn, named by file (hashes are added when stored) */
export interface SplitMeta { layers: { file: string; id: string }[]; source: { file: string }; tier: string }

export interface SaveInput {
  /** an autosave of a saved work: replaces the autosave before it instead of adding a version */
  auto?: boolean;
  files: { blob: Blob; name: string }[];
  id?: string;
  /** a manifest whose parts name their pictures by file; the hashes are added here */
  manifest: { parts: { file: string }[] } & Record<string, unknown>;
  name: string;
  note?: string;
  /** called with how many pictures still had to be uploaded, and how many have been */
  onProgress?: (done: number, total: number) => void;
  thumb: Blob;
}

/**
 * Uploads the pictures that are not stored yet and returns the manifest with a hash on every part. Every picture is named by the hash of
 * its bytes, so what an earlier version or draft already has is not uploaded again.
 */
async function storePictures(input: Pick<SaveInput, 'files' | 'manifest' | 'onProgress' | 'thumb'>): Promise<{ manifest: Record<string, unknown>; thumbHash: string }> {
  const hashed = await Promise.all(
    [...input.files, { blob: input.thumb, name: 'thumb.png' }].map(async (f) => {
      const bytes = await f.blob.arrayBuffer();
      // the server checks the label against the real bytes, so label each picture with the type it really is (a source photo can be a JPEG or WebP)
      return { ...f, hash: await sha256Hex(bytes), type: sniffFileType(bytes) ?? 'image/png' };
    }),
  );
  const byName = new Map(hashed.map((f) => [f.name, f.hash]));
  const split = input.manifest.split as SplitMeta | undefined;
  const manifest = {
    ...input.manifest,
    parts: input.manifest.parts.map((p) => ({ ...p, hash: byName.get(p.file) })),
    ...(split ? { split: { layers: split.layers.map((l) => ({ ...l, hash: byName.get(l.file) })), source: { ...split.source, hash: byName.get(split.source.file) }, tier: split.tier } } : {}),
  };
  const looks = input.manifest.looks as { parts: { file: string }[]; thumb?: string }[] | undefined;
  if (looks) (manifest as Record<string, unknown>).looks = looks.map((l) => ({ ...l, parts: l.parts.map((p) => ({ ...p, hash: byName.get(p.file) })), thumb: l.thumb ? byName.get(l.thumb) : undefined }));
  const voice = input.manifest.voice as { file: string; text: string }[] | undefined;
  if (voice) (manifest as Record<string, unknown>).voice = voice.map((l) => ({ ...l, hash: byName.get(l.file) }));
  const unique = [...new Set(hashed.map((f) => f.hash))];
  const { missing } = await apiSend<{ missing: string[] }>('/api/project-file', { hashes: unique });
  const todo = hashed.filter((f, i) => missing.includes(f.hash) && hashed.findIndex((g) => g.hash === f.hash) === i);
  let done = 0;
  let next = 0;
  input.onProgress?.(0, todo.length);
  const work = async () => {
    while (next < todo.length) {
      const f = todo[next++];
      await apiRequest(`/api/project-file?${new URLSearchParams({ hash: f.hash })}`, { body: f.blob, headers: { 'content-type': f.type }, method: 'PUT' });
      input.onProgress?.(++done, todo.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, todo.length) }, work));
  return { manifest, thumbHash: byName.get('thumb.png')! };
}

/** Stores what changed and then adds a version; the version record is written last so it never points at a picture that is not there yet. */
export async function saveProject(input: SaveInput): Promise<ProjectRow> {
  const id = input.id ?? newProjectId();
  const { manifest, thumbHash } = await storePictures(input);
  return apiSend<ProjectRow>('/api/projects', { id, manifest, name: input.name, note: input.note ?? '', thumb: thumbHash, ...(input.auto ? { auto: true } : {}) });
}

export interface DraftRow {
  id: string;
  name: string;
  parts: number;
  thumb: string | null;
  updatedAt: string;
}
export interface DraftDetail extends DraftRow {
  manifest: { canvas: { height: number; width: number }; parts: { file: string; id: string }[]; split?: SplitMeta } & Record<string, unknown>;
}

/** Keeps the unsaved state of a model on the account (one draft per model, replaced each time); it is not a version. */
export async function saveDraft(input: SaveInput & { id: string }): Promise<DraftRow> {
  const { manifest, thumbHash } = await storePictures(input);
  return apiSend<DraftRow>('/api/project-drafts', { id: input.id, manifest, name: input.name, thumb: thumbHash });
}
export const listDrafts = async (): Promise<DraftRow[]> => (await apiRequest<{ drafts: DraftRow[] }>('/api/project-drafts')).drafts;
export const getDraft = (id: string): Promise<DraftDetail> => apiRequest<DraftDetail>(`/api/project-drafts?${new URLSearchParams({ id })}`);
export const deleteDraft = (id: string): Promise<void> => apiRequest(`/api/project-drafts?${new URLSearchParams({ id })}`, { method: 'DELETE' });

export async function renameProject(id: string, name: string): Promise<ProjectRow> {
  const p = await getProject(id);
  // the same pictures under a new name: a new version that differs only by the name
  return apiSend<ProjectRow>('/api/projects', { id, manifest: p.manifest, name, note: 'Renamed', thumb: p.thumb });
}
