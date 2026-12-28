import { cleanReferenceBackground, extractForegroundCutout } from '../core/segmentation.ts';

const MAX_STD_UPLOAD_BYTES = 3.8 * 1024 * 1024;

const toBlob = (c: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> =>
  new Promise((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error('encode failed'))), type, quality));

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

/**
 * Prepares a clean, exact-aspect-ratio reference image for artwork standardization:
 * - Caps the longest side at `maxSide` (default 2048px) with zero padding or cropping.
 * - Locally strips dark, framed, colored, or corner-watermarked backdrops onto pure `#FFFFFF`
 *   (and flattens transparent PNGs onto `#FFFFFF`) so the image-editing model focuses purely on
 *   minimal pose/camera alignment instead of regenerating the entire scene.
 * - Leaves already-white opaque PNG/JPEG inputs untouched without re-encoding, and falls back
 *   to `source` in headless/Node environments.
 */
export async function prepareStandardizeReference(source: Blob, maxSide = 2048): Promise<Blob> {
  if (typeof document === 'undefined' || typeof createImageBitmap === 'undefined') return source;
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(source);
  } catch {
    return source;
  }
  try {
    const scale = Math.min(1, maxSide / Math.max(1, bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    if (!g) return source;
    g.imageSmoothingQuality = 'high';
    g.drawImage(bmp, 0, 0, w, h);
    const rawImg = g.getImageData(0, 0, w, h);
    const rawData = rawImg.data;
    let hasAlpha = false;
    for (let i = 3; i < rawData.length; i += 4) {
      if (rawData[i] < 250) {
        hasAlpha = true;
        break;
      }
    }

    if (hasAlpha) {
      // Composite transparent PNGs onto pure solid white so image models do not read transparent RGB as black.
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, w, h);
      g.drawImage(bmp, 0, 0, w, h);
    } else {
      const cleaned = cleanReferenceBackground({ data: new Uint8ClampedArray(rawData), height: h, width: w });
      if (cleaned.changed) {
        g.putImageData(new ImageData(new Uint8ClampedArray(cleaned.image.data), cleaned.image.width, cleaned.image.height), 0, 0);
      } else if (scale === 1 && source.size <= MAX_STD_UPLOAD_BYTES && /^image\/(png|jpeg)$/.test(source.type)) {
        return source;
      }
    }

    let out = await toBlob(c, 'image/png');
    if (out.size > MAX_STD_UPLOAD_BYTES) out = await toBlob(c, 'image/jpeg', 0.92);
    if (out.size > MAX_STD_UPLOAD_BYTES) out = await toBlob(c, 'image/jpeg', 0.8);
    return out;
  } finally {
    bmp.close();
  }
}
