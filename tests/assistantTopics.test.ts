import { describe, expect, it } from 'vitest';
import { appendTurn, loadStore, newTopic, removeTopic, renameTopic, saveStore, selectTopic, titleOf, turnsToHistory, emptyStore, type KV } from '../src/lib/assistantTopics.ts';

const mem = (): KV & { m: Map<string, string> } => { const m = new Map<string, string>(); return { getItem: (k) => m.get(k) ?? null, m, setItem: (k, v) => void m.set(k, v) }; };

describe('assistant topics', () => {
  it('titles a topic from the first user message and keeps it', () => {
    let s = newTopic(emptyStore(), 'a', 1);
    s = appendTurn(s, 'a', { role: 'user', text: '把前发改成粉色' }, 2);
    s = appendTurn(s, 'a', { role: 'assistant', text: '好的' }, 3);
    s = appendTurn(s, 'a', { role: 'user', text: '再浅一点' }, 4);
    expect(s.topics[0]!.title).toBe('把前发改成粉色');
    expect(s.topics[0]!.turns).toHaveLength(3);
  });
  it('truncates long titles', () => { expect(titleOf('x'.repeat(40))).toHaveLength(25); });
  it('reuses an empty active topic instead of stacking blanks', () => {
    const s = newTopic(emptyStore(), 'a', 1);
    expect(newTopic(s, 'b', 2)).toBe(s);
  });
  it('persists per character and survives reload', () => {
    const kv = mem();
    let s = newTopic(emptyStore(), 'a', 1);
    s = appendTurn(s, 'a', { role: 'user', text: 'hi' }, 2);
    saveStore(kv, 'fox', s);
    expect(loadStore(kv, 'fox')).toEqual(s);
    expect(loadStore(kv, 'moon').topics).toHaveLength(0);
  });
  it('ignores corrupt storage', () => {
    const kv = mem(); kv.setItem('l2d-assistant:x', '{oops');
    expect(loadStore(kv, 'x')).toEqual(emptyStore());
  });
  it('removing the active topic falls back to another; select/rename work', () => {
    let s = newTopic(emptyStore(), 'a', 1);
    s = appendTurn(s, 'a', { role: 'user', text: 'one' }, 2);
    s = newTopic(s, 'b', 3);
    expect(s.activeId).toBe('b');
    s = selectTopic(s, 'a');
    s = renameTopic(s, 'a', '  新名字 ');
    expect(s.topics.find((x) => x.id === 'a')!.title).toBe('新名字');
    s = removeTopic(s, 'a');
    expect(s.activeId).toBe('b');
  });
  it('tells the model what was run in earlier turns', () => {
    expect(turnsToHistory([{ notes: ['ParamMouthOpenY = 0.60'], role: 'assistant', text: '张嘴了' }])[0]!.content).toContain('ParamMouthOpenY = 0.60');
  });
});
