/** A tiny key-value store the local platform keeps its records and pictures in. */
export interface LocalDb {
  all<T>(store: Store): Promise<T[]>;
  delete(store: Store, key: string): Promise<void>;
  get<T>(store: Store, key: string): Promise<T | undefined>;
  put(store: Store, key: string, value: unknown): Promise<void>;
}

export type Store = 'blobs' | 'drafts' | 'gallery' | 'projects' | 'voices';
const STORES: Store[] = ['blobs', 'drafts', 'gallery', 'projects', 'voices'];

/** In memory only; used by tests and when IndexedDB is not available. */
export const memoryDb = (): LocalDb => {
  const data = new Map<Store, Map<string, unknown>>(STORES.map((s) => [s, new Map()]));
  return {
    all: async <T>(s: Store) => [...data.get(s)!.values()] as T[],
    delete: async (s, k) => void data.get(s)!.delete(k),
    get: async <T>(s: Store, k: string) => data.get(s)!.get(k) as T | undefined,
    put: async (s, k, v) => void data.get(s)!.set(k, v),
  };
};

/** The browser's IndexedDB: everything stays on this device. */
export const indexedDb = (name = 'live2d-studio-local'): LocalDb => {
  const opened = new Promise<IDBDatabase>((ok, bad) => {
    const req = indexedDB.open(name, 2);
    req.onupgradeneeded = () =>
      STORES.forEach((s) => {
        if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s);
      });
    req.onsuccess = () => ok(req.result);
    req.onerror = () => bad(req.error);
  });
  const run = async <T>(s: Store, mode: IDBTransactionMode, fn: (os: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const db = await opened;
    return new Promise<T>((ok, bad) => {
      const req = fn(db.transaction(s, mode).objectStore(s));
      req.onsuccess = () => ok(req.result);
      req.onerror = () => bad(req.error);
    });
  };
  return {
    all: <T>(s: Store) => run<T[]>(s, 'readonly', (os) => os.getAll() as IDBRequest<T[]>),
    delete: (s, k) => run(s, 'readwrite', (os) => os.delete(k)).then(() => undefined),
    get: <T>(s: Store, k: string) => run<T | undefined>(s, 'readonly', (os) => os.get(k) as IDBRequest<T | undefined>),
    put: (s, k, v) => run(s, 'readwrite', (os) => os.put(v, k)).then(() => undefined),
  };
};
