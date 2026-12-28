import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setPlatform } from '../src/platform/index.ts';
import { createLocalPlatform } from '../src/platform/local.ts';
import type { Model } from '../src/ui/model.ts';
import { Studio } from '../src/ui/runtime.ts';

describe('Studio parameter reset & mobile stage inset', () => {
  beforeEach(() => {
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    setPlatform(createLocalPlatform());
  });
  afterEach(() => vi.unstubAllGlobals());

  it('setParamBase and resetParams synchronously update controller values, notify listeners, and bump paramResetRev', () => {
    const studio = new Studio();
    const notifications: number[] = [];
    const unsub = studio.subscribeValues(() => {
      notifications.push(studio.controller.values.ParamAngleX);
    });

    studio.setParamBase('ParamAngleX', 23.1);
    studio.setParamBase('ParamFxSparkle', 0.88);
    expect(studio.controller.base.ParamAngleX).toBeCloseTo(23.1, 4);
    expect(studio.controller.values.ParamAngleX).toBeCloseTo(23.1, 4);
    expect(studio.controller.values.ParamFxSparkle).toBeCloseTo(0.88, 4);
    expect(notifications.at(-1)).toBeCloseTo(23.1, 4);

    const revBefore = studio.getSnapshot().paramResetRev;
    studio.resetParams();

    expect(studio.controller.base.ParamAngleX).toBe(0);
    expect(studio.controller.values.ParamAngleX).toBe(0);
    expect(studio.controller.values.ParamFxSparkle).toBe(0);
    expect(studio.getSnapshot().paramResetRev).toBe(revBefore + 1);
    expect(notifications.at(-1)).toBe(0);
    unsub();
  });

  it('setStageBottomInset re-frames the character within the visible upper viewport above a mobile drawer', () => {
    const studio = new Studio();
    const fakeCanvas = { clientHeight: 844, clientWidth: 390, height: 844, width: 390 } as HTMLCanvasElement;
    (studio as unknown as { canvas: HTMLCanvasElement; renderer: object }).canvas = fakeCanvas;
    (studio as unknown as { renderer: object }).renderer = { setRig: () => undefined };
    const fakeModel = {
      canvas: { height: 2496, width: 1664 },
      name: 'demo',
      parts: [{ id: 'body' }],
      rig: {
        layout: { bounds: { h: 2000, w: 1000, x: 332, y: 200 } },
        parts: [],
      },
      textures: new Map(),
    } as unknown as Model;

    studio.setModel(fakeModel, true, false);
    const fullView = { ...(studio as unknown as { view: { scale: number; tx: number; ty: number } }).view };

    studio.setStageBottomInset(455);
    const sheetView = { ...(studio as unknown as { view: { scale: number; tx: number; ty: number } }).view };

    // Character scales down and shifts upward to fit cleanly inside the top 389px above the bottom drawer
    expect(sheetView.scale).toBeLessThan(fullView.scale);
    const fullCenterY = fullView.ty + 1200 * fullView.scale;
    const sheetCenterY = sheetView.ty + 1200 * sheetView.scale;
    expect(sheetCenterY).toBeLessThan(fullCenterY);

    studio.setStageBottomInset(0);
    const restoredView = { ...(studio as unknown as { view: { scale: number; tx: number; ty: number } }).view };
    expect(restoredView.scale).toBeCloseTo(fullView.scale, 6);
  });
});
