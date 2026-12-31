import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { layoutHintOf, scaleLayoutHint, splitSourceFrameOf } from '../src/lib/samples.ts';

/** Opening a kept split again cut its close-ups where a fresh detection landed (wrong on pale hair), so changing the tier shrank the face. */
describe('the layout a work was tuned to travels with its split', () => {
  const manifest = JSON.parse(readFileSync('public/sample/moon-pianist-ultra/manifest.json', 'utf8'));

  it('is read from a built-in pack manifest', () => {
    const hint = layoutHintOf(manifest);
    expect(hint?.canvasWidth).toBe(1664);
    expect(hint?.layout.face).toEqual(manifest.layout.face);
    expect(hint?.layout.axisX).toBe(manifest.layout.axisX);
  });

  it('is left out when the manifest has none or a partial one', () => {
    expect(layoutHintOf(null)).toBeUndefined();
    expect(layoutHintOf({ canvas: { width: 100 } })).toBeUndefined();
    expect(layoutHintOf({ canvas: { width: 100 }, layout: { face: { h: 1, w: 1, x: 0, y: 0 } } })).toBeUndefined();
  });

  it('is rescaled to the picture it is used with', () => {
    const hint = layoutHintOf(manifest)!;
    const half = scaleLayoutHint(hint, 832);
    expect(half.face).toEqual({ h: manifest.layout.face.h / 2, w: manifest.layout.face.w / 2, x: manifest.layout.face.x / 2, y: manifest.layout.face.y / 2 });
    expect(half.axisX).toBe(manifest.layout.axisX / 2);
    expect(half.neckY).toBe(manifest.layout.neckY / 2);
  });

  it('un-shifts layout back to split-source coordinates when single-layer outpainting expanded canvas', () => {
    const shiftX = 24;
    const shiftY = 120;
    const expandedManifest = {
      canvas: { height: 1500 + shiftY, width: 1000 + shiftX },
      layout: {
        axisX: 500 + shiftX,
        bounds: { h: 1500 + shiftY, w: 1000, x: shiftX, y: 8 },
        eyeL: { h: 40, w: 60, x: 410 + shiftX, y: 240 + shiftY },
        eyeR: { h: 40, w: 60, x: 530 + shiftX, y: 240 + shiftY },
        face: { h: 220, w: 240, x: 380 + shiftX, y: 180 + shiftY },
        mouth: { h: 24, w: 48, x: 476 + shiftX, y: 340 + shiftY },
        neckY: 400 + shiftY,
      },
      splitSourceFrame: { h: 1500, w: 1000, x: shiftX, y: shiftY },
    };
    expect(splitSourceFrameOf(expandedManifest)).toEqual({ h: 1500, w: 1000, x: shiftX, y: shiftY });
    const hint = layoutHintOf(expandedManifest)!;
    expect(hint.canvasWidth).toBe(1000);
    expect(hint.layout.face).toEqual({ h: 220, w: 240, x: 380, y: 180 });
    expect(hint.layout.axisX).toBe(500);
    expect(hint.layout.neckY).toBe(400);
  });
});
