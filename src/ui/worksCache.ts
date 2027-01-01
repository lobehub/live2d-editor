import { fetchSamples } from '../lib/samples.ts';
import { type DraftRow, listDrafts, listProjects, type ProjectRow } from '../platform/index.ts';

export interface WorksCacheSnapshot {
  drafts: DraftRow[];
  items: ProjectRow[];
  userId: string;
}

let cached: WorksCacheSnapshot | null = null;
let prefetchInFlight: { promise: Promise<void>; userId: string } | null = null;

/** Returns the last fetched character list for `userId` (null on cache miss or different user). */
export function readWorksCache(userId: string | null): WorksCacheSnapshot | null {
  if (!userId || !cached || cached.userId !== userId) return null;
  return { drafts: [...cached.drafts], items: [...cached.items], userId: cached.userId };
}

/** Stores the latest character list for `userId` so reopening the modal paints immediately without a skeleton. */
export function writeWorksCache(userId: string | null, items: ProjectRow[], drafts: DraftRow[]): void {
  if (!userId) return;
  cached = { drafts: [...drafts], items: [...items], userId };
}

/** Drops a deleted character from the cached list immediately so closing/reopening the modal cannot resurrect it. */
export function removeWorkFromCache(userId: string | null, id: string): void {
  if (!userId || !cached || cached.userId !== userId) return;
  cached = {
    drafts: cached.drafts.filter((d) => d.id !== id),
    items: cached.items.filter((p) => p.id !== id),
    userId: cached.userId,
  };
}

/** Updates a renamed character in the cached list immediately so the switcher reflects the new name without flashing the old one. */
export function renameWorkInCache(userId: string | null, id: string, name: string): void {
  if (!userId || !cached || cached.userId !== userId) return;
  cached = {
    drafts: cached.drafts.map((d) => (d.id === id ? { ...d, name } : d)),
    items: cached.items.map((p) => (p.id === id ? { ...p, name } : p)),
    userId: cached.userId,
  };
}

/** Clears the cached character list (e.g. on sign-out or tests). */
export function clearWorksCache(): void {
  cached = null;
  prefetchInFlight = null;
}

/** Warms the samples index and (when signed in) the character list ahead of opening the modal. */
export function prefetchWorks(userId: string | null): void {
  void fetchSamples();
  if (!userId) return;
  if (prefetchInFlight?.userId === userId) return;
  const promise = Promise.all([listProjects(), listDrafts()])
    .then(([items, drafts]) => {
      writeWorksCache(userId, items, drafts);
    })
    .catch(() => undefined)
    .finally(() => {
      if (prefetchInFlight?.promise === promise) prefetchInFlight = null;
    });
  prefetchInFlight = { promise, userId };
}
