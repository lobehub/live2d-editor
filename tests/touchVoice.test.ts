import { expect, it } from 'vitest';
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
