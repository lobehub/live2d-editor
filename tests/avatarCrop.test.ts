import { describe, expect, it } from 'vitest';

import { characterAvatarCrop } from '../src/ui/model.ts';

describe('characterAvatarCrop', () => {
  it('frames head, face, and upper shoulders cleanly for a portrait full-body character', () => {
    const crop = characterAvatarCrop(
      { width: 1664, height: 2496 },
      {
        bounds: { x: 166, y: 112, w: 1404, h: 2224 },
        face: { x: 615, y: 600, w: 620, h: 450 },
      },
    );
    expect(crop.w).toBe(crop.h);
    expect(crop.w).toBeCloseTo(620 * 2.2, 5);
    expect(crop.x).toBeGreaterThanOrEqual(0);
    expect(crop.y).toBeGreaterThanOrEqual(0);
    expect(crop.x + crop.w).toBeLessThanOrEqual(1664);
    expect(crop.y + crop.h).toBeLessThanOrEqual(2496);
    // Includes top of hair crown and full face without cutting off eyes/forehead
    expect(crop.y).toBeLessThanOrEqual(120);
    expect(crop.y + crop.h).toBeGreaterThan(1050);
  });

  it('clamps to canvas bounds when face is near the top or side edge', () => {
    const crop = characterAvatarCrop(
      { width: 1000, height: 1500 },
      {
        bounds: { x: 0, y: 0, w: 600, h: 1400 },
        face: { x: 20, y: 30, w: 200, h: 200 },
      },
    );
    expect(crop.w).toBe(crop.h);
    expect(crop.x).toBe(0);
    expect(crop.y).toBe(0);
    expect(crop.w).toBeCloseTo(440, 5);
  });

  it('caps the crop square to the shorter canvas side for close-up portraits', () => {
    const crop = characterAvatarCrop(
      { width: 800, height: 1000 },
      {
        bounds: { x: 50, y: 40, w: 700, h: 920 },
        face: { x: 180, y: 180, w: 440, h: 480 },
      },
    );
    expect(crop.w).toBe(800);
    expect(crop.h).toBe(800);
    expect(crop.x).toBe(0);
    expect(crop.y).toBeGreaterThanOrEqual(0);
    expect(crop.y + crop.h).toBeLessThanOrEqual(1000);
  });

  it('falls back to foreground bounds when face box is missing or degenerate', () => {
    const crop = characterAvatarCrop(
      { width: 1000, height: 1500 },
      {
        bounds: { x: 200, y: 100, w: 600, h: 1200 },
        face: { x: 0, y: 0, w: 0, h: 0 },
      },
    );
    expect(crop.w).toBe(crop.h);
    expect(crop.w).toBeCloseTo(510, 5);
    expect(crop.x).toBeCloseTo(500 - 255, 5);
    expect(crop.y).toBeGreaterThanOrEqual(0);
    expect(crop.y).toBeLessThan(200);
  });

  it('falls back cleanly when layout is absent', () => {
    const crop = characterAvatarCrop({ width: 1000, height: 1500 }, null);
    expect(crop.w).toBe(crop.h);
    expect(crop.w).toBeCloseTo(1000 / 1.9, 5);
    expect(crop.x).toBeGreaterThanOrEqual(0);
    expect(crop.y).toBeGreaterThanOrEqual(0);
    expect(crop.x + crop.w).toBeLessThanOrEqual(1000);
    expect(crop.y + crop.h).toBeLessThanOrEqual(1500);
  });
});
