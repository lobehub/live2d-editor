/** The assistant's conversation, kept per character as one continuous channel (like a LobeHub channel with an AI): the user keeps talking and adjusting. */
export interface Turn { errors?: string[]; notes?: string[]; role: 'assistant' | 'user'; text: string }
export interface KV { getItem(k: string): string | null; setItem(k: string, v: string): void }

const MAX_TURNS = 200;

export const storeKey = (character: string): string => `l2d-assistant:${character}`;

export function loadTurns(kv: KV, character: string): Turn[] {
  try {
    const raw = JSON.parse(kv.getItem(storeKey(character)) ?? 'null') as unknown;
    return Array.isArray(raw) ? (raw as Turn[]).filter((x) => x && (x.role === 'user' || x.role === 'assistant') && typeof x.text === 'string') : [];
  } catch {
    return [];
  }
}

export function saveTurns(kv: KV, character: string, turns: Turn[]): void {
  try { kv.setItem(storeKey(character), JSON.stringify(turns.slice(-MAX_TURNS))); } catch { /* quota or private mode: the chat still works for this session */ }
}

/** User-facing failure notices for a chat turn. Technical parameter and action logs stay in `notes` for model follow-up context only. */
export const visibleTurnNotes = (turn: Turn): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const note of [...(turn.errors ?? []), ...(turn.notes ?? []).filter((x) => x.startsWith('✗'))]) {
    if (note && !seen.has(note)) {
      seen.add(note);
      out.push(note);
    }
  }
  return out;
};

/** What the model sees of earlier turns: the words, plus what was actually run, so a follow-up like "a bit less" has something to refer to. */
export const turnsToHistory = (turns: Turn[]): { content: string; role: 'assistant' | 'user' }[] =>
  turns.map((x) => ({ content: x.role === 'assistant' && x.notes?.length ? `${x.text}\n[done: ${x.notes.join('; ')}]` : x.text, role: x.role }));
