/** Conversation topics of the assistant: kept per character so the user can come back and keep adjusting. Pure data + a storage seam for tests. */
export interface TopicTurn { notes?: string[]; role: 'assistant' | 'user'; text: string }
export interface Topic { createdAt: number; id: string; title: string; turns: TopicTurn[]; updatedAt: number }
export interface TopicStore { activeId: string | null; topics: Topic[] }
export interface KV { getItem(k: string): string | null; setItem(k: string, v: string): void }

const MAX_TOPICS = 50;
const MAX_TURNS = 200;
const TITLE_LEN = 24;

export const storeKey = (character: string): string => `l2d-assistant:${character}`;

export const emptyStore = (): TopicStore => ({ activeId: null, topics: [] });

export function loadStore(kv: KV, character: string): TopicStore {
  try {
    const raw = JSON.parse(kv.getItem(storeKey(character)) ?? 'null') as TopicStore | null;
    if (!raw || !Array.isArray(raw.topics)) return emptyStore();
    const topics = raw.topics.filter((x) => x && typeof x.id === 'string' && Array.isArray(x.turns));
    return { activeId: topics.some((x) => x.id === raw.activeId) ? raw.activeId : (topics[0]?.id ?? null), topics };
  } catch {
    return emptyStore();
  }
}

export function saveStore(kv: KV, character: string, store: TopicStore): void {
  try { kv.setItem(storeKey(character), JSON.stringify(store)); } catch { /* quota or private mode: the chat still works for this session */ }
}

export const titleOf = (text: string): string => {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > TITLE_LEN ? `${one.slice(0, TITLE_LEN)}…` : one;
};

/** A new empty topic, made active. An already empty active topic is reused instead of piling up blanks. */
export function newTopic(store: TopicStore, id: string, now: number): TopicStore {
  const cur = store.topics.find((x) => x.id === store.activeId);
  if (cur && cur.turns.length === 0) return store;
  const topic: Topic = { createdAt: now, id, title: '', turns: [], updatedAt: now };
  return { activeId: id, topics: [topic, ...store.topics].slice(0, MAX_TOPICS) };
}

export function appendTurn(store: TopicStore, id: string, turn: TopicTurn, now: number): TopicStore {
  return {
    ...store,
    topics: store.topics.map((x) => (x.id !== id ? x : { ...x, title: x.title || (turn.role === 'user' ? titleOf(turn.text) : ''), turns: [...x.turns, turn].slice(-MAX_TURNS), updatedAt: now })),
  };
}

export function removeTopic(store: TopicStore, id: string): TopicStore {
  const topics = store.topics.filter((x) => x.id !== id);
  return { activeId: store.activeId === id ? (topics[0]?.id ?? null) : store.activeId, topics };
}

export const renameTopic = (store: TopicStore, id: string, title: string): TopicStore => ({ ...store, topics: store.topics.map((x) => (x.id === id ? { ...x, title: titleOf(title) || x.title } : x)) });

export const selectTopic = (store: TopicStore, id: string): TopicStore => (store.topics.some((x) => x.id === id) ? { ...store, activeId: id } : store);

/** What the model sees of earlier turns: the words, plus what was actually run, so a follow-up like "a bit less" has something to refer to. */
export const turnsToHistory = (turns: TopicTurn[]): { content: string; role: 'assistant' | 'user' }[] =>
  turns.map((x) => ({ content: x.role === 'assistant' && x.notes?.length ? `${x.text}\n[done: ${x.notes.join('; ')}]` : x.text, role: x.role }));
