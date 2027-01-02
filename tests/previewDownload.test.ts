import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildDownloadFilename, downloadImageUrl, extensionForMime } from '../src/ui/imageio.ts';

describe('preview image download helpers', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('maps common image MIME types to file extensions', () => {
    expect(extensionForMime('image/png')).toBe('png');
    expect(extensionForMime('image/jpeg')).toBe('jpg');
    expect(extensionForMime('image/jpg; charset=binary')).toBe('jpg');
    expect(extensionForMime('image/webp')).toBe('webp');
    expect(extensionForMime('image/svg+xml')).toBe('svg');
    expect(extensionForMime('application/octet-stream')).toBeNull();
    expect(extensionForMime(null)).toBeNull();
  });

  it('builds safe download filenames while preserving CJK labels and exact extensions', () => {
    expect(buildDownloadFilename('蔷薇少女', 'image/png')).toBe('蔷薇少女.png');
    expect(buildDownloadFilename('蔷薇少女-前发（含帽子）', 'image/jpeg')).toBe('蔷薇少女-前发（含帽子）.jpg');
    expect(buildDownloadFilename('coat / cape: v2?', 'image/webp')).toBe('coat _ cape_ v2_.webp');
    expect(buildDownloadFilename('hero.png', 'image/png')).toBe('hero.png');
    expect(buildDownloadFilename('hero.jpeg', 'image/jpeg')).toBe('hero.jpeg');
    expect(buildDownloadFilename('v1.0', 'image/png')).toBe('v1.0.png');
    expect(buildDownloadFilename('   ', 'image/png')).toBe('image.png');
    expect(buildDownloadFilename('portrait', null, 'data:image/webp;base64,AAAA')).toBe('portrait.webp');
    expect(buildDownloadFilename('portrait', null, 'https://cdn.example.com/art/file.jpeg?w=1024')).toBe('portrait.jpg');
    expect(buildDownloadFilename('portrait', null, 'blob:https://live2d.lobehub.com/abc')).toBe('portrait.png');
  });

  it('downloads fetched blob images with MIME-derived filename and revokes object URL', async () => {
    vi.useFakeTimers();
    const click = vi.fn();
    const remove = vi.fn();
    const anchor = { click, download: '', href: '', rel: '', remove, target: '' };
    const appendChild = vi.fn();
    vi.stubGlobal('document', {
      body: { appendChild },
      createElement: vi.fn(() => anchor),
    });
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-download');
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }),
        headers: new Headers({ 'content-type': 'image/jpeg' }),
        ok: true,
        status: 200,
      })),
    );

    const filename = await downloadImageUrl('blob:https://live2d.lobehub.com/source-1', '蔷薇少女');

    expect(filename).toBe('蔷薇少女.jpg');
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(anchor.href).toBe('blob:mock-download');
    expect(anchor.download).toBe('蔷薇少女.jpg');
    expect(appendChild).toHaveBeenCalledWith(anchor);
    expect(click).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(10_000);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-download');
    vi.useRealTimers();
  });

  it('falls back to a direct anchor download when fetch fails due to CORS', async () => {
    const click = vi.fn();
    const remove = vi.fn();
    const anchor = { click, download: '', href: '', rel: '', remove, target: '' };
    vi.stubGlobal('document', {
      body: { appendChild: vi.fn() },
      createElement: vi.fn(() => anchor),
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );

    const filename = await downloadImageUrl('https://cdn.example.com/original.webp', '蔷薇少女');

    expect(filename).toBe('蔷薇少女.webp');
    expect(anchor.href).toBe('https://cdn.example.com/original.webp');
    expect(anchor.download).toBe('蔷薇少女.webp');
    expect(anchor.target).toBe('_blank');
    expect(anchor.rel).toBe('noopener noreferrer');
    expect(click).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('rejects empty image sources', async () => {
    await expect(downloadImageUrl('', 'empty')).rejects.toThrow('Image source is empty');
  });
});
