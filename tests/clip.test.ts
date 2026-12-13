import { describe, expect, it } from 'vitest';
import { readClips, removeKey, sampleClip, setKey, type Clip } from '../src/core/clip.ts';

const base: Clip = { id: 'c', name: 'wave', duration: 2, loop: true, tracks: {} };

describe('clip', () => {
  it('interpolates between keys and holds at the ends', () => {
    let c = setKey(base, 'a.rot', 0, 0, 'linear');
    c = setKey(c, 'a.rot', 1, 40, 'linear');
    expect(sampleClip(c, -1)['a.rot']).toBe(0);
    expect(sampleClip(c, 0.5)['a.rot']).toBeCloseTo(20);
    expect(sampleClip(c, 5)['a.rot']).toBe(40);
  });
  it('smooth eases and step holds', () => {
    const s = setKey(setKey(base, 'a.x', 0, 0, 'smooth'), 'a.x', 1, 10, 'smooth');
    expect(sampleClip(s, 0.25)['a.x']).toBeLessThan(2.5);
    const h = setKey(setKey(base, 'a.x', 0, 0, 'step'), 'a.x', 1, 10, 'step');
    expect(sampleClip(h, 0.99)['a.x']).toBe(0);
  });
  it('setKey replaces a key at the same time; removeKey drops empty tracks', () => {
    let c = setKey(base, 'a.rot', 0.5, 1);
    c = setKey(c, 'a.rot', 0.5, 9);
    expect(c.tracks['a.rot']).toHaveLength(1);
    expect(c.tracks['a.rot'][0].v).toBe(9);
    expect(removeKey(c, 'a.rot', 0.5).tracks['a.rot']).toBeUndefined();
  });
  it('readClips drops junk', () => {
    expect(readClips([{ id: 1 }, { id: 'x', name: 'n', duration: 1, tracks: { 'a.rot': [{ t: 0, v: 1 }, { t: 'x' }] } }])).toEqual([{ id: 'x', name: 'n', duration: 1, loop: true, tracks: { 'a.rot': [{ t: 0, v: 1, ease: 'smooth' }] } }]);
  });
});
