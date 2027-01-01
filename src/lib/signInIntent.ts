export interface SignInIntent {
  modal?: 'create' | 'gallery' | 'generate' | 'voices';
  modelKey?: string;
  prompt?: string;
  quality?: string;
  ratio?: string;
  savedAt: number;
  tab?: string;
}

export interface StorageLike {
  getItem(key: string): string | null;
  removeItem(key: string): void;
  setItem(key: string, value: string): void;
}

const KEY = 'live2d-studio:signin-intent:v1';
const TTL_MS = 15 * 60_000;

const defaultStorage = (): StorageLike | null => {
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  } catch {
    return null;
  }
};

/** Stores the user's open dialog / draft prompt before redirecting to LobeHub sign-in so returning restores where they were. */
export function saveSignInIntent(intent: Omit<SignInIntent, 'savedAt'>, storage: StorageLike | null = defaultStorage(), now = Date.now()): void {
  if (!storage) return;
  try {
    storage.setItem(KEY, JSON.stringify({ ...intent, savedAt: now }));
  } catch {
    // ignore private-mode or quota errors
  }
}

/** Reads (without clearing) an unexpired sign-in return intent. */
export function peekSignInIntent(storage: StorageLike | null = defaultStorage(), now = Date.now()): SignInIntent | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SignInIntent>;
    if (typeof parsed.savedAt !== 'number' || now - parsed.savedAt > TTL_MS || now < parsed.savedAt - 60_000) {
      storage.removeItem(KEY);
      return null;
    }
    return parsed as SignInIntent;
  } catch {
    return null;
  }
}

/** Reads and clears an unexpired sign-in return intent once the user is signed in. */
export function consumeSignInIntent(storage: StorageLike | null = defaultStorage(), now = Date.now()): SignInIntent | null {
  const intent = peekSignInIntent(storage, now);
  if (intent && storage) {
    try { storage.removeItem(KEY); } catch { /* ignore */ }
  }
  return intent;
}
