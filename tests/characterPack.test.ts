import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { buildCharacterPack, validateCharacterPack, type CharacterPackInput } from '../src/core/characterPack.ts';
import { buildRig } from '../src/core/rig.ts';
import { autoSplit } from '../src/core/segmentation.ts';
import { syntheticCharacter } from './fixtures.ts';

function input(over: Partial<CharacterPackInput> = {}): CharacterPackInput {
  const img = syntheticCharacter();
  const { parts, layout } = autoSplit(img)!;
  const rig = buildRig(parts, layout, { width: img.width, height: img.height });
  const png = new Uint8Array([137, 80, 78, 71]);
  return { id: 'my-girl', name: '小满', rig, partPngs: Object.fromEntries(parts.map((p) => [p.id, png])), preview: png, ...over };
}

describe('character pack', () => {
  it('writes pack.json, rig, parts, voice and touch', () => {
    const z = unzipSync(
      buildCharacterPack(input({
        voice: { lines: [{ text: '你好呀', file: 'hello.ogg', bytes: new Uint8Array([1]) }], engine: 'minimax', voiceId: 'x' },
        touch: { zones: { head: [[0.1, 0, 0.9, 0.19]] }, lines: { head: { low: ['别摸'], mid: ['嘿嘿'], high: ['再摸摸'] } } },
      })),
    );
    const pack = JSON.parse(strFromU8(z['pack.json']));
    expect(pack).toMatchObject({ schema: 2, id: 'my-girl', kind: 'studio', species: 'generic', voicePack: 'voice/manifest.json' });
    expect(JSON.parse(strFromU8(z['voice/manifest.json']))).toMatchObject({ format: 1, character: 'my-girl', lines: { 你好呀: 'hello.ogg' } });
    expect(z['voice/hello.ogg']).toBeDefined();
    expect(Object.keys(z).filter((k) => k.startsWith('parts/')).length).toBe(JSON.parse(strFromU8(z['rig.json'])).parts.length);
  });
  it('rejects what LobePet would reject', () => {
    expect(validateCharacterPack(input({ id: 'ab' }))).toHaveLength(1);
    expect(validateCharacterPack(input({ id: 'x-adult' }))).toHaveLength(1);
    expect(validateCharacterPack(input({ touch: { zones: { head: [[0.9, 0, 0.1, 1]] } } }))[0]).toMatch(/touch.zones.head/);
    expect(validateCharacterPack(input({ touch: { lines: { head: { low: ['a'], mid: [], high: ['c'] } } } }))[0]).toMatch(/mid needs/);
    expect(validateCharacterPack(input({ voice: { lines: [{ text: 'a', file: '../x.ogg', bytes: new Uint8Array() }] } }))[0]).toMatch(/file name/);
    expect(() => buildCharacterPack(input({ id: 'ab' }))).toThrow(/invalid/);
  });
});
