import { extractForegroundCutout } from '../core/segmentation.ts';

const toBlob = (c: HTMLCanvasElement, type: string): Promise<Blob> =>
  new Promise((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error('encode failed'))), type));

/**
 * Extracts a transparent RGBA foreground cutout PNG blob for clean stage & dissection previews
 * (removing solid white, dark, framed backdrops and corner signatures while keeping aspect ratio intact).
 * Returns null when the source already has transparency, has a full-bleed background, or runs in a headless env.
 */
export async function buildForegroundCutout(source: Blob, maxSide = 1280): Promise<Blob | null> {
  if (typeof document === 'undefined' || typeof createImageBitmap === 'undefined') return null;
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(source);
  } catch {
    return null;
  }
  try {
    const scale = Math.min(1, maxSide / Math.max(1, bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    if (!g) return null;
    g.imageSmoothingQuality = 'high';
    g.drawImage(bmp, 0, 0, w, h);
    const img = g.getImageData(0, 0, w, h);
    const cutout = extractForegroundCutout({ data: new Uint8ClampedArray(img.data), height: h, width: w });
    if (!cutout.changed) return null;
    g.putImageData(new ImageData(new Uint8ClampedArray(cutout.image.data), cutout.image.width, cutout.image.height), 0, 0);
    return await toBlob(c, 'image/png');
  } finally {
    bmp.close();
  }
}
