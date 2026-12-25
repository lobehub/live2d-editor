import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { buildCharacterPack, validateCharacterPack, type CharacterPackInput } from '../src/core/characterPack.ts';
import { framedView, waistShare } from '../src/core/framing.ts';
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
  it('writes the other looks as outfits with their own rig and parts', () => {
    const other = input();
    const z = unzipSync(buildCharacterPack(input({ lookName: '日常', looks: [{ id: 'swim', name: '泳装', partPngs: other.partPngs, preview: other.preview, rig: other.rig }] })));
    const pack = JSON.parse(strFromU8(z['pack.json']));
    expect(pack.outfits).toEqual({ daily: 'preview.png', swim: 'looks/swim/preview.png' });
    expect(pack.studio.looks).toEqual({ daily: { name: '日常' }, swim: { name: '泳装', rig: 'looks/swim/rig.json', parts: 'looks/swim/parts/' } });
    expect(z['looks/swim/rig.json']).toBeDefined();
    expect(Object.keys(z).filter((k) => k.startsWith('looks/swim/parts/')).length).toBe(other.rig.parts.length);
    expect(validateCharacterPack(input({ looks: [{ id: 'daily', name: 'x', partPngs: other.partPngs, preview: other.preview, rig: other.rig }] }))[0]).toMatch(/look id/);
    // a single look keeps the old shape
    expect(JSON.parse(strFromU8(unzipSync(buildCharacterPack(input()))['pack.json'])).studio.looks).toBeUndefined();
  });
  it('rejects what LobePet would reject', () => {
    expect(validateCharacterPack(input({ id: 'ab' }))).toHaveLength(1);
    expect(validateCharacterPack(input({ id: 'x-adult' }))).toHaveLength(1);
    expect(validateCharacterPack(input({ touch: { zones: { head: [[0.9, 0, 0.1, 1]] } } }))[0]).toMatch(/touch.zones.head/);
    expect(validateCharacterPack(input({ touch: { lines: { head: { low: ['a'], mid: [], high: ['c'] } } } }))[0]).toMatch(/mid needs/);
    expect(validateCharacterPack(input({ voice: { lines: [{ text: 'a', file: '../x.ogg', bytes: new Uint8Array() }] } }))[0]).toMatch(/file name/);
    expect(validateCharacterPack(input({ persona: 'x'.repeat(1001) }))[0]).toMatch(/persona/);
    expect(() => buildCharacterPack(input({ id: 'ab' }))).toThrow(/invalid/);
  });

  it('writes optional persona into pack.json', () => {
    const z = unzipSync(buildCharacterPack(input({ persona: '活泼爱笑的猫耳少女' })));
    expect(JSON.parse(strFromU8(z['pack.json'])).persona).toBe('活泼爱笑的猫耳少女');
  });
});

describe('framing', () => {
  it('writes the default framing into pack.json and rejects an unknown one', () => {
    const z = unzipSync(buildCharacterPack(input({ framing: 'half' })));
    expect(JSON.parse(strFromU8(z['pack.json'])).framing).toBe('half');
    expect(JSON.parse(strFromU8(unzipSync(buildCharacterPack(input()))['pack.json'])).framing).toBeUndefined();
    expect(validateCharacterPack(input({ framing: 'quarter' as never }))).toEqual(['framing must be full or half']);
  });

  it('cuts 半身 at a waist inside her body and fills the canvas with the band above it', () => {
    const img = syntheticCharacter();
    const { parts, layout } = autoSplit(img)!;
    const rig = buildRig(parts, layout, { width: img.width, height: img.height });
    const cut = waistShare(rig);
    expect(cut).toBeGreaterThan(0.25);
    expect(cut).toBeLessThan(0.9);
    const full = framedView(rig, 332, 452, 'full');
    const half = framedView(rig, 332, 452, 'half');
    expect(half.scale).toBeGreaterThanOrEqual(full.scale);
    const b = rig.layout.bounds;
    // the cut sits on the bottom edge of the canvas, the top of her head near its top
    expect(half.ty + (b.y + b.h * cut) * half.scale).toBeCloseTo(452, 3);
    expect(half.ty + b.y * half.scale).toBeGreaterThanOrEqual(0);
    expect(framedView(rig, 332, 452, 'full', 0.5).scale).toBeLessThan(full.scale);
  });
});
