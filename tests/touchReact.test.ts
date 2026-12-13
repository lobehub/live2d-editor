import { describe, expect, it } from 'vitest';

import { STREAK_ANGRY, STREAK_ANNOYED, hitZone, reactionFor } from '../src/core/touchReact.ts';

describe('touch reactions', () => {
  it('finds the zone a point falls in, the smallest one winning', () => {
    const zones = { face: [[0.3, 0.1, 0.7, 0.2]], head: [[0.2, 0, 0.8, 0.25]] } as never;
    expect(hitZone(zones, 0.5, 0.15)).toBe('face');
    expect(hitZone(zones, 0.25, 0.05)).toBe('head');
    expect(hitZone(zones, 0.5, 0.9)).toBeNull();
  });
  it('turns annoyed, then angry, when poked again and again', () => {
    expect(reactionFor('head', 1).kind).toBeNull();
    expect(reactionFor('head', STREAK_ANNOYED).kind).toBe('annoyed');
    expect(reactionFor('head', STREAK_ANGRY)).toMatchObject({ expression: 'angry', kind: 'angry' });
  });
  it('moves by body part', () => {
    expect(reactionFor('hands', 1).motion).toBe('cheer');
    expect(reactionFor('belly', 1).expression).toBe('laugh');
  });
});
