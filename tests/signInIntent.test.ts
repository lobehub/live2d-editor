import { describe, expect, it } from 'vitest';
import { consumeSignInIntent, peekSignInIntent, saveSignInIntent, type StorageLike } from '../src/lib/signInIntent.ts';

function memoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    removeItem: (k) => { map.delete(k); },
    setItem: (k, v) => { map.set(k, v); },
  };
}

describe('signInIntent', () => {
  it('preserves modal, tab, and prompt across redirect and consumes once', () => {
    const store = memoryStorage();
    saveSignInIntent({ modal: 'generate', prompt: 'silver hair mage', quality: '2K', ratio: '3:4' }, store, 1_000);
    expect(peekSignInIntent(store, 2_000)).toMatchObject({ modal: 'generate', prompt: 'silver hair mage', quality: '2K', ratio: '3:4' });
    expect(consumeSignInIntent(store, 2_000)).toMatchObject({ modal: 'generate', prompt: 'silver hair mage' });
    expect(consumeSignInIntent(store, 2_000)).toBeNull();
  });

  it('expires stale intents after 15 minutes', () => {
    const store = memoryStorage();
    saveSignInIntent({ tab: 'split' }, store, 1_000);
    expect(consumeSignInIntent(store, 1_000 + 16 * 60_000)).toBeNull();
  });
});
