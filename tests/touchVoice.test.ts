import { expect, it, vi } from 'vitest';
import { Controller } from '../src/core/controller.ts';
import { voiceProgressMetrics } from '../src/ui/components/pack/VoiceProgressBar.tsx';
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
    const ticks: Array<[number, number]> = [];
    await expect(draft.applyGeneric('male', (done, total) => ticks.push([done, total]))).resolves.toBe(9);
    expect(ticks[0]).toEqual([0, 9]);
    expect(ticks[ticks.length - 1]).toEqual([9, 9]);
    expect(ticks.map(([d]) => d)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(draft.get().lines[0]).toBe(original);
    expect(hasTouchAudio(draft.get())).toBe(true);
    expect(draft.presetOf()).toBe('male');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('computes voice progress metrics across preparing, active, clamped, and completed states', () => {
  expect(voiceProgressMetrics(0, 0)).toEqual({
    complete: false,
    done: 0,
    indeterminate: true,
    percent: 0,
    total: 0,
  });
  expect(voiceProgressMetrics(128, 132)).toEqual({
    complete: false,
    done: 128,
    indeterminate: false,
    percent: 97,
    total: 132,
  });
  expect(voiceProgressMetrics(132, 132)).toEqual({
    complete: true,
    done: 132,
    indeterminate: false,
    percent: 100,
    total: 132,
  });
  expect(voiceProgressMetrics(150, 132)).toEqual({
    complete: true,
    done: 132,
    indeterminate: false,
    percent: 100,
    total: 132,
  });
});

it('ignores legacy persona fields when restoring saved character configs', () => {
  const draft = new PackDraft(new Controller());
  draft.restore({
    id: 'legacy-girl',
    persona: 'legacy persona text',
    profile: { author: 'tester', description: 'desc', framing: 'half', gender: 'female', name: '小满' },
  });
  const cfg = draft.config();
  expect(cfg.id).toBe('legacy-girl');
  expect('persona' in cfg).toBe(false);
  expect('persona' in draft.get()).toBe(false);
});
