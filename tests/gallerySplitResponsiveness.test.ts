import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fallbackSplitAnalysis, type SplitArtworkAnalysis } from '../src/lib/splitPlan.ts';
import { setPlatform } from '../src/platform/index.ts';
import { createLocalPlatform } from '../src/platform/local.ts';
import * as cutoutMod from '../src/ui/cutout.ts';
import * as nbSplit from '../src/ui/nbSplit.ts';
import { SplitSession } from '../src/ui/splitSession.ts';

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, reject, resolve };
}

const FAKE_ANALYSIS: SplitArtworkAnalysis = fallbackSplitAnalysis(
  {
    axisX: 50,
    bounds: { h: 100, w: 100, x: 0, y: 0 },
    eyeL: { h: 5, w: 8, x: 35, y: 20 },
    eyeR: { h: 5, w: 8, x: 55, y: 20 },
    face: { h: 20, w: 24, x: 38, y: 12 },
    mouth: { h: 4, w: 8, x: 46, y: 26 },
    neckY: 32,
  },
  100,
  100,
);

describe('gallery & wizard instant split responsiveness', () => {
  let createdUrls: string[];
  let revokedUrls: string[];

  beforeEach(() => {
    createdUrls = [];
    revokedUrls = [];
    let seq = 0;
    vi.stubGlobal('URL', {
      createObjectURL: () => {
        const u = `blob:mock-${++seq}`;
        createdUrls.push(u);
        return u;
      },
      revokeObjectURL: (u: string) => {
        revokedUrls.push(u);
      },
    });
    vi.spyOn(cutoutMod, 'buildForegroundCutout').mockResolvedValue(null);
    vi.spyOn(nbSplit, 'prepareSplit').mockResolvedValue({
      crops: new Map(),
      local: { layout: {} },
      lockedLayout: false,
      raw: { data: new Uint8ClampedArray(16), height: 2, width: 2 },
      ref: { blob: new Blob(['ref']), height: 2, ratio: '2:3', width: 2 },
      uploads: new Map(),
    } as never);
    vi.spyOn(nbSplit, 'analyzeArtwork').mockResolvedValue(FAKE_ANALYSIS);
    vi.spyOn(nbSplit, 'assembleSplit').mockResolvedValue({
      entries: [],
      manifest: { canvas: { height: 2, width: 2 }, format: 'lobehub-live2d-studio/parts@1', name: 'hero', parts: [] },
      warnings: {},
    } as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('opens immediately in ready phase with thumbnail preview while full gallery image loads in background', async () => {
    const blobGate = deferred<Blob>();
    setPlatform(createLocalPlatform());

    const session = new SplitSession(() => blobGate.promise, 'Santa Girl', {
      onAssemble: () => {},
      onAuthError: () => {},
    }, {
      initialDim: { height: 1536, width: 1024 },
      previewUrl: '/api/gallery-file?id=gal_testitem0001&kind=thumb',
    });

    const initPromise = session.init({ assemble: false, eagerConfigure: true });

    // Immediately interactive on frame 1 — NEVER blocked in preparing waiting on multi-MB full download
    const immediate = session.getSnapshot();
    expect(immediate.phase).toBe('ready');
    expect(immediate.sourceUrl).toBe('/api/gallery-file?id=gal_testitem0001&kind=thumb');
    expect(immediate.sourceDim).toEqual({ height: 1536, width: 1024 });
    expect(immediate.sourceLoading).toBe(true);

    // Full-res blob arrives and seamlessly upgrades sourceUrl
    blobGate.resolve(new Blob(['full-png'], { type: 'image/png' }));
    await initPromise;
    await new Promise((r) => setTimeout(r, 20));

    const settled = session.getSnapshot();
    expect(settled.sourceLoading).toBe(false);
    expect(settled.sourceUrl).toBe('blob:mock-1');
    expect(revokedUrls).not.toContain('/api/gallery-file?id=gal_testitem0001&kind=thumb');

    session.dispose();
    expect(revokedUrls).toContain('blob:mock-1');
    expect(revokedUrls).not.toContain('/api/gallery-file?id=gal_testitem0001&kind=thumb');
  });

  it('allows analyze() to be triggered immediately while full image is still downloading and awaits preparation seamlessly', async () => {
    const blobGate = deferred<Blob>();
    const session = new SplitSession(() => blobGate.promise, 'Santa Girl', {
      onAssemble: () => {},
      onAuthError: () => {},
    }, {
      previewUrl: '/api/gallery-file?id=gal_testitem0001&kind=thumb',
    });

    void session.init({ assemble: false, eagerConfigure: true });

    // User clicks "Analyze" before full image finishes downloading
    const analyzePromise = session.analyze();
    expect(session.getSnapshot().analyzing).toBe(true);

    blobGate.resolve(new Blob(['full-png'], { type: 'image/png' }));
    const res = await analyzePromise;
    expect(res).toEqual(FAKE_ANALYSIS);
    expect(session.getSnapshot().analyzing).toBe(false);
    expect(session.getSnapshot().analysis).toEqual(FAKE_ANALYSIS);
  });

  it('surfaces full-image download error cleanly and allows retry via init()', async () => {
    let attempt = 0;
    const session = new SplitSession(
      async () => {
        attempt++;
        if (attempt === 1) throw new Error('picture: 503');
        return new Blob(['recovered'], { type: 'image/png' });
      },
      'Santa Girl',
      { onAssemble: () => {}, onAuthError: () => {} },
      { previewUrl: '/api/gallery-file?id=gal_testitem0001&kind=thumb' },
    );

    await session.init({ assemble: false, eagerConfigure: true });
    await new Promise((r) => setTimeout(r, 20));
    expect(session.getSnapshot().phase).toBe('error');
    expect(session.getSnapshot().error).toContain('picture: 503');

    await session.init({ assemble: false, eagerConfigure: true });
    await new Promise((r) => setTimeout(r, 20));
    expect(session.getSnapshot().phase).toBe('ready');
    expect(session.getSnapshot().error).toBe('');
    expect(session.getSnapshot().sourceUrl).toBe('blob:mock-1');
  });

  it('does not leak object URLs or prepare split when disposed while full image is still downloading', async () => {
    const blobGate = deferred<Blob>();
    const prepareSpy = vi.mocked(nbSplit.prepareSplit);

    const session = new SplitSession(() => blobGate.promise, 'Santa Girl', {
      onAssemble: () => {},
      onAuthError: () => {},
    }, {
      previewUrl: '/api/gallery-file?id=gal_testitem0001&kind=thumb',
    });

    void session.init({ assemble: false, eagerConfigure: true });
    session.dispose();

    blobGate.resolve(new Blob(['late'], { type: 'image/png' }));
    await new Promise((r) => setTimeout(r, 20));

    expect(prepareSpy).not.toHaveBeenCalled();
    expect(createdUrls).toHaveLength(0);
    expect(revokedUrls).toHaveLength(0);
  });

  it('allows start() to be triggered before deferred full image finishes and runs Nano Banana once prepared', async () => {
    const blobGate = deferred<Blob>();
    const drawSpy = vi.spyOn(nbSplit, 'drawLayer').mockImplementation(async (_ctx, id) => ({ name: `${id}.png` }) as unknown as File);
    const onAssemble = vi.fn();

    const session = new SplitSession(() => blobGate.promise, 'Santa Girl', {
      onAssemble,
      onAuthError: () => {},
    }, {
      previewUrl: '/api/gallery-file?id=gal_testitem0001&kind=thumb',
    });

    void session.init({ assemble: false, eagerConfigure: true });
    const startPromise = session.start('standard');
    expect(session.getSnapshot().started).toBe(true);

    blobGate.resolve(new Blob(['full-png'], { type: 'image/png' }));
    expect(await startPromise).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    expect(drawSpy).toHaveBeenCalled();
    expect(onAssemble).toHaveBeenCalled();
  });
});
