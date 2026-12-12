import { describe, expect, it } from 'vitest';
import { buildSystemPrompt, parseAssistantReply } from '../src/lib/assistant.ts';

const layers = new Set(['front_hair', 'body']);
const act = (o: Record<string, unknown>) => ({ id: null, key: null, on: null, opacity: null, prompt: null, value: null, visible: null, ...o });

describe('assistant reply parsing', () => {
  it('keeps valid actions and clamps values to the parameter range', () => {
    const r = parseAssistantReply({ actions: [act({ type: 'set_param', id: 'ParamAngleX', value: 99 }), act({ type: 'set_layer_opacity', id: 'body', opacity: 3 }), act({ type: 'set_expression', id: 'happy' })], reply: 'ok' }, layers);
    expect(r.actions).toEqual([{ id: 'ParamAngleX', type: 'set_param', value: 30 }, { id: 'body', opacity: 1, type: 'set_layer_opacity' }, { id: 'happy', type: 'set_expression' }]);
    expect(r.dropped).toBe(0);
    expect(r.reply).toBe('ok');
  });

  it('drops unknown ids, bad types and empty redraw prompts instead of running them', () => {
    const r = parseAssistantReply({ actions: [act({ type: 'set_param', id: 'ParamNope', value: 1 }), act({ type: 'set_layer_visible', id: 'ghost', visible: false }), act({ type: 'redraw_layer', id: 'body', prompt: '  ' }), act({ type: 'rm_rf' }), 'x'], reply: '' }, layers);
    expect(r.actions).toEqual([]);
    expect(r.dropped).toBe(5);
  });

  it('accepts a redraw of a known layer and survives a malformed reply', () => {
    expect(parseAssistantReply({ actions: [act({ type: 'redraw_layer', id: 'front_hair', prompt: ' pink hair ' })], reply: 'r' }, layers).actions).toEqual([{ id: 'front_hair', prompt: 'pink hair', type: 'redraw_layer' }]);
    expect(parseAssistantReply(null, layers)).toEqual({ actions: [], dropped: 0, reply: '' });
  });

  it('lists the layers and parameters of the open character in the prompt', () => {
    const p = buildSystemPrompt({ layers: [{ id: 'body', name: '身体', opacity: 1, visible: true }], values: { ParamAngleX: 5 } }, 'zh');
    expect(p).toContain('body "身体" visible');
    expect(p).toContain('ParamAngleX');
  });
});
