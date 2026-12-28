import { beforeEach, describe, expect, it, vi } from 'vitest';

const checkBackboneStatusMock = vi.fn();
const uploadReferenceMock = vi.fn();
const generateImageMock = vi.fn();
const fetchGeneratedBlobMock = vi.fn();
const addToGalleryMock = vi.fn();
const analyzeArtworkMock = vi.fn();
const prepareSplitMock = vi.fn();

vi.mock('../src/platform/index.ts', async (orig) => {
  const actual = await orig<typeof import('../src/platform/index.ts')>();
  return {
    ...actual,
    addToGallery: (...args: unknown[]) => addToGalleryMock(...args),
    checkBackboneStatus: (...args: unknown[]) => checkBackboneStatusMock(...args),
    fetchGeneratedBlob: (...args: unknown[]) => fetchGeneratedBlobMock(...args),
    generateImage: (...args: unknown[]) => generateImageMock(...args),
    uploadReference: (...args: unknown[]) => uploadReferenceMock(...args),
  };
});

vi.mock('../src/ui/refImage.ts', () => ({
  shrinkForUpload: vi.fn(async (b: Blob) => b),
}));

vi.mock('../src/ui/nbSplit.ts', () => ({
  analyzeArtwork: (...args: unknown[]) => analyzeArtworkMock(...args),
  assembleSplit: vi.fn(async () => ({
    entries: [],
    manifest: { canvas: { height: 100, width: 100 }, format: 'lobehub-live2d-studio/parts@1', parts: [] },
    warnings: {},
  })),
  cropGeomOf: vi.fn(() => undefined),
  detectExtras: vi.fn(async () => []),
  drawLayer: vi.fn(),
  layerDefaultPrompt: (id: string, tier: string) => `${tier}:${id}`,
  mergeBackboneOverlays: vi.fn(),
  prepareSplit: (...args: unknown[]) => prepareSplitMock(...args),
  refineSplitCrops: vi.fn(async () => {}),
  runBackboneSplit: vi.fn(),
  startVisionFaceLayout: vi.fn(),
  syncCtxLayout: vi.fn(async () => {}),
}));

import { SplitSession } from '../src/ui/splitSession.ts';

let urlSeq = 0;
const revoked: string[] = [];

beforeEach(() => {
  urlSeq = 0;
  revoked.length = 0;
  checkBackboneStatusMock.mockReset().mockResolvedValue({ available: true, provider: 'seethrough-v3' });
  uploadReferenceMock.mockReset().mockResolvedValue('https://cdn.example/ref-orig.png');
  generateImageMock.mockReset().mockResolvedValue({ generationId: 'gen_std_1', url: 'https://cdn.example/std.png' });
  fetchGeneratedBlobMock.mockReset().mockResolvedValue(new Blob(['std-png'], { type: 'image/png' }));
  addToGalleryMock.mockReset().mockResolvedValue({ id: 'gal_1' });
  prepareSplitMock.mockReset().mockResolvedValue({ ctx: true });
  analyzeArtworkMock.mockReset();
  vi.stubGlobal('URL', {
    createObjectURL: () => `blob:test-${++urlSeq}`,
    revokeObjectURL: (u: string) => revoked.push(u),
  });
});

describe('SplitSession pre-split standardization & lossless revert', () => {
  it('generates a standardized candidate from the original art, applies it with fresh analysis, and reverts instantly to original', async () => {
    const origAnalysis = {
      extras: [],
      groups: {} as never,
      source: 'vision' as const,
      suitability: {
        characterSummary: 'red-haired girl rendered in modern anime style with clean lineart',
        framing: 'three_quarter' as const,
        issues: [
          { code: 'pose_perspective' as const, detailZh: '仰拍歪头', severity: 'high' as const },
          { code: 'limb_occlusion' as const, detailZh: '叉腰压裙', severity: 'high' as const },
        ],
        recommendedFraming: 'keep' as const,
        verdict: 'recommend' as const,
      },
    };
    const stdAnalysis = {
      extras: [],
      groups: {} as never,
      source: 'vision' as const,
      suitability: {
        characterSummary: 'red-haired girl in Santa hat',
        framing: 'full_body' as const,
        issues: [],
        recommendedFraming: 'full_body' as const,
        verdict: 'good' as const,
      },
    };
    analyzeArtworkMock.mockResolvedValueOnce(origAnalysis).mockResolvedValueOnce(stdAnalysis);

    const origBlob = new Blob(['orig-png'], { type: 'image/png' });
    const session = new SplitSession(origBlob, 'christmas-girl', {
      onAssemble: () => {},
      onAuthError: () => {},
    });
    await session.init({ assemble: false });
    await session.analyze();

    expect(session.getSnapshot().analysis?.suitability?.verdict).toBe('recommend');
    const origUrl = session.getSnapshot().sourceUrl;

    // 1a. Keep framing -> omits aspectRatio (preserves native ratio via Nano Banana `auto`) & never injects characterSummary
    const okKeep = await session.standardize({
      framing: 'keep',
      quality: '2K',
    });
    expect(okKeep).toBe(true);
    expect(uploadReferenceMock).toHaveBeenCalledTimes(1);
    expect(generateImageMock).toHaveBeenCalledTimes(1);
    const keepReq = generateImageMock.mock.calls[0][0];
    expect(keepReq.aspectRatio).toBeUndefined();
    expect(keepReq.resolution).toBe('2K');
    expect(keepReq.imageUrls).toEqual(['https://cdn.example/ref-orig.png']);
    expect(keepReq.prompt).not.toMatch(/modern anime|clean lineart/i);
    expect(keepReq.prompt).toMatch(/Keep the exact same framing/i);

    // 1b. Full-body framing -> uses tall standing `2:3` aspect ratio, reuses uploaded ref, supports up to 4K
    const ok = await session.standardize({
      framing: 'full_body',
      quality: '4K',
      userNote: 'add red boots',
    });
    expect(ok).toBe(true);
    expect(uploadReferenceMock).toHaveBeenCalledTimes(1);
    expect(generateImageMock).toHaveBeenCalledTimes(2);
    const genReq = generateImageMock.mock.calls[1][0];
    expect(genReq.aspectRatio).toBe('2:3');
    expect(genReq.resolution).toBe('4K');
    expect(genReq.imageUrls).toEqual(['https://cdn.example/ref-orig.png']);
    expect(genReq.prompt).not.toMatch(/modern anime|clean lineart/i);
    expect(genReq.prompt).toContain('add red boots');
    expect(addToGalleryMock).toHaveBeenCalledTimes(2);

    const afterGen = session.getSnapshot();
    expect(afterGen.standardize.candidateUrl).toBeTruthy();
    expect(afterGen.standardize.applied).toBe(false);
    expect(afterGen.sourceUrl).toBe(origUrl);

    // 2. Apply standardized -> swaps source, keeps original backup, re-runs analysis
    const applied = await session.applyStandardized();
    expect(applied).toBe(true);
    const afterApply = session.getSnapshot();
    expect(afterApply.standardize.applied).toBe(true);
    expect(afterApply.standardize.originalSourceUrl).toBe(origUrl);
    expect(afterApply.sourceUrl).not.toBe(origUrl);
    expect(afterApply.analysis?.suitability?.verdict).toBe('good');
    expect(analyzeArtworkMock).toHaveBeenCalledTimes(2);
    expect(session.exportState().source).not.toBe(origBlob);

    // 3. Revert to original -> restores original blob & cached analysis with ZERO extra VLM call
    const reverted = await session.revertToOriginal();
    expect(reverted).toBe(true);
    const afterRevert = session.getSnapshot();
    expect(afterRevert.standardize.applied).toBe(false);
    expect(afterRevert.sourceUrl).toBe(origUrl);
    expect(afterRevert.analysis?.suitability?.verdict).toBe('recommend');
    expect(analyzeArtworkMock).toHaveBeenCalledTimes(2);
    expect(session.exportState().source).toBe(origBlob);

    session.dispose();
  });
});
