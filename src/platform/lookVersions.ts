export const DEFAULT_LOOK_ID = 'main';
export const LOOK_ID_RE = /^[a-z0-9_-]{1,32}$/;

const SHA256_HEX = /^[a-f0-9]{64}$/;

export interface LookSnapshotPart extends Record<string, unknown> {
  file: string;
  hash?: string;
  id: string;
}

export interface LookSnapshotManifest extends Record<string, unknown> {
  canvas: { height: number; width: number };
  lookId?: string;
  name?: string;
  parts: LookSnapshotPart[];
  split?: {
    layers: { file: string; hash?: string; id: string }[];
    source: { file: string; hash?: string };
    tier: string;
  };
  splitCrops?: Record<string, unknown>;
  splitSourceFrame?: Record<string, unknown>;
}

export interface LookSnapshot {
  fingerprint: string;
  hashes: string[];
  isPrimary: boolean;
  lookId: string;
  manifest: LookSnapshotManifest;
  name: string;
  parts: number;
  thumb: string | null;
}

/** Returns the primary look's stable id from a project manifest (`'main'` for legacy or default projects). */
export function primaryLookIdOf(manifest: unknown): string {
  const raw = (manifest as { lookId?: unknown } | null | undefined)?.lookId;
  return typeof raw === 'string' && LOOK_ID_RE.test(raw) ? raw : DEFAULT_LOOK_ID;
}

export function stripLookFilePrefix(file: string, lookId: string): string {
  const prefix = `${lookId}-`;
  return lookId !== DEFAULT_LOOK_ID && file.startsWith(prefix) ? file.slice(prefix.length) : file;
}

export function applyLookFilePrefix(file: string, lookId: string, isPrimary: boolean): string {
  const base = stripLookFilePrefix(file, lookId);
  return isPrimary ? base : `${lookId}-${base}`;
}

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) out[key] = canonicalValue(v);
    }
    return out;
  }
  return value;
}

/**
 * Computes a key-order-independent fingerprint for a look's visual/rig/split state.
 * Deliberately ignores character-level fields (`name`, `character`, `voice`, other `looks`) and look display names,
 * so renaming a character/look or editing voice/lines/touch never spawns empty model versions.
 */
export function lookSnapshotFingerprint(input: {
  lookId: string;
  manifest: LookSnapshotManifest;
  thumb: string | null;
}): string {
  const { character: _c, lookId: _lid, lookName: _ln, looks: _ls, name: _n, thumb: _mt, voice: _v, ...rest } = input.manifest;
  const parts = Array.isArray(input.manifest.parts)
    ? input.manifest.parts.map((p) => ({
      ...p,
      file: typeof p.file === 'string' ? stripLookFilePrefix(p.file, input.lookId) : p.file,
    }))
    : [];
  return JSON.stringify(canonicalValue({ ...rest, parts, thumb: input.thumb }));
}

export function extractLookHashes(manifest: LookSnapshotManifest, thumb: string | null): string[] {
  const set = new Set<string>();
  const add = (h: unknown) => {
    if (typeof h === 'string' && SHA256_HEX.test(h)) set.add(h);
  };
  add(thumb);
  for (const p of manifest.parts ?? []) add(p?.hash);
  if (manifest.split) {
    add(manifest.split.source?.hash);
    for (const l of manifest.split.layers ?? []) add(l?.hash);
  }
  return [...set];
}

/** Extracts a standalone look snapshot for every look in a character project manifest (primary first, then secondary looks). */
export function extractLookSnapshots(projectManifest: unknown, projectThumb: string | null): LookSnapshot[] {
  if (!projectManifest || typeof projectManifest !== 'object') return [];
  const m = projectManifest as Record<string, unknown>;
  if (!Array.isArray(m.parts) || !m.canvas || typeof m.canvas !== 'object') return [];

  const primaryId = primaryLookIdOf(m);
  const { character: _c, lookId: _lid, lookName, looks, name, voice: _v, ...primaryModelFields } = m;
  const primaryName = typeof lookName === 'string' && lookName.trim()
    ? lookName.trim()
    : typeof name === 'string' ? name.trim() : '';
  const primaryThumb = typeof projectThumb === 'string' && SHA256_HEX.test(projectThumb) ? projectThumb : null;
  const primaryManifest: LookSnapshotManifest = {
    ...(primaryModelFields as LookSnapshotManifest),
    lookId: primaryId,
    ...(primaryName ? { name: primaryName } : {}),
  };

  const out: LookSnapshot[] = [{
    fingerprint: lookSnapshotFingerprint({ lookId: primaryId, manifest: primaryManifest, thumb: primaryThumb }),
    hashes: extractLookHashes(primaryManifest, primaryThumb),
    isPrimary: true,
    lookId: primaryId,
    manifest: primaryManifest,
    name: primaryName,
    parts: primaryManifest.parts.length,
    thumb: primaryThumb,
  }];

  if (Array.isArray(looks)) {
    const seen = new Set<string>([primaryId]);
    for (const raw of looks) {
      if (!raw || typeof raw !== 'object') continue;
      const l = raw as Record<string, unknown>;
      const id = typeof l.id === 'string' && LOOK_ID_RE.test(l.id) ? l.id : '';
      if (!id || seen.has(id) || !Array.isArray(l.parts) || !l.canvas || typeof l.canvas !== 'object') continue;
      seen.add(id);
      const { id: _id, name: rawLookName, thumb: rawThumb, ...lookFields } = l;
      const lName = typeof rawLookName === 'string' ? rawLookName.trim() : '';
      const lThumb = typeof rawThumb === 'string' && SHA256_HEX.test(rawThumb) ? rawThumb : null;
      const lookManifest: LookSnapshotManifest = {
        ...(lookFields as LookSnapshotManifest),
        lookId: id,
        ...(lName ? { name: lName } : {}),
      };
      out.push({
        fingerprint: lookSnapshotFingerprint({ lookId: id, manifest: lookManifest, thumb: lThumb }),
        hashes: extractLookHashes(lookManifest, lThumb),
        isPrimary: false,
        lookId: id,
        manifest: lookManifest,
        name: lName,
        parts: lookManifest.parts.length,
        thumb: lThumb,
      });
    }
  }

  return out;
}

/**
 * Merges one historical look snapshot back into a full character project manifest.
 * Only replaces that look's model/parts/thumb (and primary split metadata if primary);
 * all other looks and shared character settings (name, profile, lines, touch, voice) remain untouched.
 */
export function mergeLookIntoProjectManifest(
  currentManifest: unknown,
  currentThumb: string | null,
  lookId: string,
  snapshot: LookSnapshotManifest,
  snapshotThumb: string | null,
): { manifest: Record<string, unknown>; parts: number; thumb: string | null } | null {
  if (!currentManifest || typeof currentManifest !== 'object') return null;
  if (!snapshot || !Array.isArray(snapshot.parts) || !snapshot.canvas) return null;

  const cur = currentManifest as Record<string, unknown>;
  const primaryId = primaryLookIdOf(cur);

  if (lookId === primaryId) {
    const normalizedParts = snapshot.parts.map((p) => ({
      ...p,
      file: applyLookFilePrefix(p.file, lookId, true),
    }));
    const {
      character: _sc,
      lookId: _slid,
      lookName: _sln,
      looks: _sls,
      name: _sn,
      thumb: _st,
      voice: _sv,
      ...snapshotModelFields
    } = snapshot;

    const nextManifest: Record<string, unknown> = {
      ...snapshotModelFields,
      parts: normalizedParts,
      ...(typeof cur.name === 'string' ? { name: cur.name } : {}),
      ...(cur.lookId !== undefined ? { lookId: cur.lookId } : {}),
      ...(cur.lookName !== undefined ? { lookName: cur.lookName } : {}),
      ...(cur.looks !== undefined ? { looks: cur.looks } : {}),
      ...(cur.character !== undefined ? { character: cur.character } : {}),
      ...(cur.voice !== undefined ? { voice: cur.voice } : {}),
    };
    return {
      manifest: nextManifest,
      parts: normalizedParts.length,
      thumb: snapshotThumb,
    };
  }

  const currentLooks = Array.isArray(cur.looks) ? (cur.looks as Record<string, unknown>[]) : [];
  const idx = currentLooks.findIndex((l) => l && typeof l === 'object' && l.id === lookId);
  if (idx < 0) return null;

  const existingLook = currentLooks[idx];
  const normalizedParts = snapshot.parts.map((p) => ({
    ...p,
    file: applyLookFilePrefix(p.file, lookId, false),
  }));
  const {
    character: _sc,
    lookId: _slid,
    lookName: _sln,
    looks: _sls,
    name: snapshotName,
    split: _sp,
    splitCrops: _spc,
    splitSourceFrame: _spsf,
    thumb: _st,
    voice: _sv,
    ...snapshotLookFields
  } = snapshot;

  const nextLook: Record<string, unknown> = {
    ...snapshotLookFields,
    id: lookId,
    name: (typeof existingLook.name === 'string' && existingLook.name.trim())
      ? existingLook.name
      : (typeof snapshotName === 'string' && snapshotName.trim() ? snapshotName : lookId),
    parts: normalizedParts,
    ...(snapshotThumb ? { thumb: snapshotThumb } : {}),
  };

  const nextLooks = currentLooks.map((l, i) => (i === idx ? nextLook : l));
  const nextManifest: Record<string, unknown> = {
    ...cur,
    looks: nextLooks,
  };
  const primaryParts = Array.isArray(cur.parts) ? cur.parts.length : 0;
  return {
    manifest: nextManifest,
    parts: primaryParts,
    thumb: currentThumb,
  };
}
