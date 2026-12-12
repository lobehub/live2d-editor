import { describe, expect, it } from 'vitest';
import { type KV, loadTurns, saveTurns, turnsToHistory } from '../src/lib/assistantChat.ts';

const mem = (): KV => { const m = new Map<string, string>(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) }; };

describe('assistant chat', () => {
  it('keeps one conversation per character and restores it', () => {
    const kv = mem();
    saveTurns(kv, 'fox', [{ role: 'user', text: 'hi' }, { notes: ['x'], role: 'assistant', text: 'ok' }]);
    expect(loadTurns(kv, 'fox')).toHaveLength(2);
    expect(loadTurns(kv, 'moon')).toEqual([]);
  });
  it('ignores corrupt storage and bad rows', () => {
    const kv = mem();
    kv.setItem('l2d-assistant:x', '{oops');
    expect(loadTurns(kv, 'x')).toEqual([]);
    kv.setItem('l2d-assistant:y', JSON.stringify([{ role: 'user', text: 'a' }, { role: 'bot', text: 'b' }, null]));
    expect(loadTurns(kv, 'y')).toHaveLength(1);
  });
  it('keeps only the latest turns', () => {
    const kv = mem();
    saveTurns(kv, 'a', Array.from({ length: 250 }, (_, i) => ({ role: 'user' as const, text: String(i) })));
    expect(loadTurns(kv, 'a')).toHaveLength(200);
    expect(loadTurns(kv, 'a')[0]!.text).toBe('50');
  });
  it('tells the model what was run in earlier turns', () => {
    expect(turnsToHistory([{ notes: ['ParamMouthOpenY = 0.60'], role: 'assistant', text: '张嘴了' }])[0]!.content).toContain('ParamMouthOpenY = 0.60');
  });
});
