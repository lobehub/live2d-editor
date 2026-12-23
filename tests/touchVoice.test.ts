import { expect, it, vi } from 'vitest';
import { Controller } from '../src/core/controller.ts';
import { hasTouchAudio, PackDraft } from '../src/ui/packDraft.ts';

it('requires matching audio and prefers recorded touch lines', () => {
  const draft = new PackDraft(new Controller());
  draft.setTouchLines('head', 'mid', ['silent', 'spoken']);
  draft.addLine('unrelated', new Blob(['a']), 'ogg');
  expect(hasTouchAudio(draft.get())).toBe(false);
  draft.addLine('spoken', new Blob(['b']), 'ogg');
  expect(hasTouchAudio(draft.get())).toBe(true);
  expect(draft.touchLine('head', 'mid', null, true)).toBe('spoken');
});

it('applies the selected voice without replacing custom audio or saving partial downloads', async () => {
  const draft = new PackDraft(new Controller());
  draft.setTouchLines('head', 'mid', ['spoken']);
  draft.addLine('custom', new Blob(['original']), 'ogg');
  const original = draft.get().lines[0];
  const lines = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [String(i), String(i)]));
  let fail = true;
  vi.stubGlobal('fetch', async (url: string) => url.endsWith('manifest.json')
    ? Response.json({ lines: { ...lines, custom: 'custom', spoken: 'last' } })
    : new Response('audio', { status: fail && url.endsWith('last') ? 500 : 200 }));
  try {
    await expect(draft.applyGeneric('female')).rejects.toThrow('500');
    expect(draft.get().lines).toEqual([original]);
    fail = false;
    await expect(draft.applyGeneric('male')).resolves.toBe(9);
    expect(draft.get().lines[0]).toBe(original);
    expect(hasTouchAudio(draft.get())).toBe(true);
    expect(draft.presetOf()).toBe('male');
  } finally {
    vi.unstubAllGlobals();
  }
});
