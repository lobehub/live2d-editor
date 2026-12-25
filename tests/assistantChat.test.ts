import { describe, expect, it } from 'vitest';
import { type KV, loadTurns, saveTurns, turnsToHistory, visibleTurnNotes } from '../src/lib/assistantChat.ts';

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
  it('hides parameter and action notes from users while keeping failure notices', () => {
    expect(visibleTurnNotes({
      notes: ['ParamBodyAngleX = 0.00', 'ParamCatEarBounce = 1.20', 'happy', 'jump', 'reset', 'physics on', '前发 redrawn'],
      role: 'assistant',
      text: '好的，让她轻轻跳一下～',
    })).toEqual([]);

    expect(visibleTurnNotes({
      errors: ['有 1 个操作无法识别，已跳过。'],
      notes: ['ParamBodyAngleX = 0.00', '✗ redraw_layer: network error'],
      role: 'assistant',
      text: '已尝试处理。',
    })).toEqual(['有 1 个操作无法识别，已跳过。', '✗ redraw_layer: network error']);
  });
});
