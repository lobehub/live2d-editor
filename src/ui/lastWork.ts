/**
 * Remembers the character (saved project, autosaved draft, or built-in sample) and look (`形象`)
 * the user was last editing, scoped per account in `localStorage`.
 */
export type LastWorkKind = 'draft' | 'project' | 'sample';

export interface LastWork {
  id: string;
  kind: LastWorkKind;
  lookId?: string;
}

interface StoredRecord {
  id?: unknown;
  kind?: unknown;
  lookId?: unknown;
  looks?: unknown;
}

const KEY_PREFIX = 'l2d-last-work';
const MAX_LOOKS = 50;

const keyOf = (userId: string | null): string => `${KEY_PREFIX}:${userId || 'anon'}`;

const isKind = (v: unknown): v is LastWorkKind => v === 'project' || v === 'draft' || v === 'sample';

const readRaw = (userId: string | null): { looks: Record<string, string>; work: LastWork | null } => {
  try {
    if (typeof localStorage === 'undefined') return { looks: {}, work: null };
    const raw = localStorage.getItem(keyOf(userId));
    if (!raw) return { looks: {}, work: null };
    const parsed = JSON.parse(raw) as StoredRecord | null;
    if (!parsed || typeof parsed !== 'object') return { looks: {}, work: null };
    const looks: Record<string, string> = {};
    if (parsed.looks && typeof parsed.looks === 'object') {
      for (const [k, v] of Object.entries(parsed.looks as Record<string, unknown>)) {
        if (typeof k === 'string' && k && typeof v === 'string' && v) looks[k] = v;
      }
    }
    const work: LastWork | null =
      isKind(parsed.kind) && typeof parsed.id === 'string' && parsed.id
        ? {
            id: parsed.id,
            kind: parsed.kind,
            ...(typeof parsed.lookId === 'string' && parsed.lookId ? { lookId: parsed.lookId } : {}),
          }
        : null;
    return { looks, work };
  } catch {
    return { looks: {}, work: null };
  }
};

const writeRaw = (userId: string | null, work: LastWork | null, looks: Record<string, string>): void => {
  try {
    if (typeof localStorage === 'undefined') return;
    const keys = Object.keys(looks);
    if (keys.length > MAX_LOOKS) {
      for (const drop of keys.slice(0, keys.length - MAX_LOOKS)) delete looks[drop];
    }
    if (!work && Object.keys(looks).length === 0) {
      localStorage.removeItem(keyOf(userId));
      return;
    }
    localStorage.setItem(keyOf(userId), JSON.stringify({ ...(work ?? {}), looks }));
  } catch {
    // private browsing or disabled storage
  }
};

export function readLastWork(userId: string | null): LastWork | null {
  return readRaw(userId).work;
}

export function readLastLook(userId: string | null, workId: string): string | undefined {
  if (!workId) return undefined;
  return readRaw(userId).looks[workId];
}

export function writeLastWork(userId: string | null, work: LastWork): void {
  if (!work.id) return;
  const cur = readRaw(userId);
  const nextLooks = { ...cur.looks };
  if (work.lookId) {
    // Move to end for simple LRU eviction
    delete nextLooks[work.id];
    nextLooks[work.id] = work.lookId;
  }
  writeRaw(userId, work, nextLooks);
}

export function forgetLastWork(userId: string | null, workId?: string): void {
  const cur = readRaw(userId);
  if (!workId) {
    writeRaw(userId, null, {});
    return;
  }
  const nextLooks = { ...cur.looks };
  delete nextLooks[workId];
  const nextWork = cur.work?.id === workId ? null : cur.work;
  writeRaw(userId, nextWork, nextLooks);
}
