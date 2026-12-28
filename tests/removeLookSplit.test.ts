import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createImage } from '../src/core/image.ts';
import type { PartManifest } from '../src/core/zip.ts';
import { setPlatform } from '../src/platform/index.ts';
import { createLocalPlatform } from '../src/platform/local.ts';
import type { Model } from '../src/ui/model.ts';
import { Studio } from '../src/ui/runtime.ts';

function stubCanvasGlobals() {
  class FakeImageData {
    data: Uint8ClampedArray;
    height: number;
    width: number;
    constructor(data: Uint8ClampedArray | number, width: number, height?: number) {
      if (typeof data === 'number') {
        this.width = data;
        this.height = width;
        this.data = new Uint8ClampedArray(this.width * this.height * 4);
      } else {
        this.data = data;
        this.width = width;
        this.height = height ?? data.length / (4 * width);
      }
    }
  }
  vi.stubGlobal('ImageData', FakeImageData);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  vi.stubGlobal('document', {
    addEventListener: () => undefined,
    createElement: () => ({
      getContext: () => ({
        drawImage: () => undefined,
        getImageData: (_x: number, _y: number, w: number, h: number) => new FakeImageData(w, h),
        globalCompositeOperation: 'source-over',
        putImageData: () => undefined,
      }),
      height: 0,
      width: 0,
    }),
    removeEventListener: () => undefined,
  });
}

function makeSplitPayload(name: string) {
  const img = createImage(8, 8);
  img.data.fill(255);
  const manifest: PartManifest = {
    canvas: { height: 8, width: 8 },
    format: 'lobehub-live2d-studio/parts@1',
    name,
    parts: [{ file: 'body.png', id: 'body', x: 0, y: 0, z: 1 }],
  };
  return { entries: [{ image: img, name: 'body.png' }], manifest };
}

function makeModelStub(name: string): Model {
  return {
    canvas: { height: 8, width: 8 },
    name,
    parts: [{ id: 'body' }],
    rig: { parts: [] },
    textures: new Map(),
  } as unknown as Model;
}

describe('look deletion & switching with active split sessions', () => {
  beforeEach(() => {
    stubCanvasGlobals();
    setPlatform(createLocalPlatform());
  });
  afterEach(() => vi.unstubAllGlobals());

  it('does not let a deleted look split session overwrite the surviving original look', () => {
    const studio = new Studio();
    const original = makeModelStub('original-look');
    studio.setModel(original, false, false);
    (studio as unknown as { set: (p: object) => void }).set({ projectId: 'p1', projectName: 'original-look' });

    // Start adding a second look via the split wizard
    const token = studio.expectLook('standard-look', false);
    studio.applySplit(makeSplitPayload('standard-look-wave1'), true, false, token);

    const addedLookId = studio.getSnapshot().lookId;
    const cancelRevBefore = studio.getSnapshot().splitCancelRev;
    expect(addedLookId).not.toBe('main');
    expect(studio.getSnapshot().looks).toHaveLength(2);
    expect(studio.getSnapshot().model?.name).toBe('standard-look-wave1');

    // User deletes the second look — stage returns to the original look and signals LeftPanel to dispose the session
    studio.removeLook(addedLookId);
    expect(studio.getSnapshot().lookId).toBe('main');
    expect(studio.getSnapshot().model).toBe(original);
    expect(studio.getSnapshot().looks).toEqual([]);
    expect(studio.getSnapshot().splitCancelRev).toBe(cancelRevBefore + 1);

    // Late layer assemblies (both tokened and untokened) from the deleted look's SplitSession MUST be ignored
    studio.applySplit(makeSplitPayload('standard-look-wave2'), false, true, token);
    studio.applySplit(makeSplitPayload('standard-look-wave3'), false, true);

    // MUST NOT resurrect the deleted look or overwrite the original look!
    expect(studio.getSnapshot().model).toBe(original);
    expect(studio.looksWithModels()).toHaveLength(1);
    expect(studio.looksWithModels()[0].model).toBe(original);
  });

  it('rejects a stale session token even after another split starts', () => {
    const studio = new Studio();
    const original = makeModelStub('original-look');
    studio.setModel(original, false, false);

    const staleToken = studio.expectLook('deleted-look', false);
    studio.applySplit(makeSplitPayload('deleted-look-v1'), true, false, staleToken);
    const deletedId = studio.getSnapshot().lookId;
    studio.removeLook(deletedId);

    const freshToken = studio.expectLook('fresh-look', false);
    studio.applySplit(makeSplitPayload('fresh-look-v1'), true, false, freshToken);
    expect(studio.getSnapshot().model?.name).toBe('fresh-look-v1');

    // Stale token from deleted-look arrives late — must not overwrite fresh-look
    studio.applySplit(makeSplitPayload('deleted-look-v2'), false, true, staleToken);
    expect(studio.getSnapshot().model?.name).toBe('fresh-look-v1');
  });

  it('updates the split target look in the background when the user switches to another look', () => {
    const studio = new Studio();
    const original = makeModelStub('original-look');
    studio.setModel(original, false, false);

    studio.expectLook('second-look', false);
    studio.applySplit(makeSplitPayload('second-look-v1'), true, false);
    const secondLookId = studio.getSnapshot().lookId;

    // User switches back to the original look while the second look is still splitting
    studio.switchLook('main');
    expect(studio.getSnapshot().lookId).toBe('main');
    expect(studio.getSnapshot().model).toBe(original);

    // Next assembly for the second look arrives
    studio.applySplit(makeSplitPayload('second-look-v2'), false, true);

    // Original look on stage MUST remain untouched, while second look gets the updated model
    expect(studio.getSnapshot().lookId).toBe('main');
    expect(studio.getSnapshot().model).toBe(original);
    const all = studio.looksWithModels();
    expect(all.find((l) => l.id === 'main')?.model).toBe(original);
    expect(all.find((l) => l.id === secondLookId)?.model.name).toBe('second-look-v2');
  });

  it('does not overwrite the surviving look if a look being re-split is deleted before first assembly arrives', () => {
    const studio = new Studio();
    const original = makeModelStub('original-look');
    const extra = makeModelStub('extra-look');
    studio.setModel(original, false, false);
    studio.addLook(extra, 'extra-look');
    const extraId = studio.getSnapshot().lookId;

    // User starts re-splitting extra-look, then deletes it before first assembly arrives
    studio.expectLook(null, true);
    studio.removeLook(extraId);
    expect(studio.getSnapshot().model).toBe(original);

    studio.applySplit(makeSplitPayload('extra-resplit'), true, true);
    expect(studio.getSnapshot().model).toBe(original);
    expect(studio.looksWithModels()).toHaveLength(1);
  });

  it('does not overwrite primary look heldSplit with a secondary look splitProvider on save', () => {
    const studio = new Studio();
    const original = makeModelStub('original-look');
    studio.setModel(original, false, false);

    const mainSource = new Blob(['main-src'], { type: 'image/png' });
    const look2Source = new Blob(['look2-src'], { type: 'image/png' });
    (studio as unknown as { heldSplit: unknown }).heldSplit = {
      layers: [],
      source: mainSource,
      tierId: 'ultra',
    };

    // Secondary look split starts and registers splitProvider
    studio.expectLook('look2', false);
    studio.applySplit(makeSplitPayload('look2-v1'), true, false);
    studio.splitProvider = () => ({ layers: [{ file: new File(['x'], 'arm_l.png'), id: 'arm_l' }], source: look2Source, tierId: 'ultra' });

    const look2Id = studio.getSnapshot().lookId;
    // Switch back to main (or delete look2 before LeftPanel clears splitProvider)
    studio.removeLook(look2Id);

    const sp = (studio as unknown as { splitFiles: () => { files: { blob: Blob; name: string }[] } }).splitFiles();
    const srcFile = sp.files.find((f) => f.name === 'split-source.png');
    expect(srcFile?.blob).toBe(mainSource);
  });
});
