import type { RawImage } from '../core/types.ts';

export const MAX_DIM = 1024;

export function rawToCanvas(img: RawImage): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  const data = new ImageData(new Uint8ClampedArray(img.data), img.width, img.height);
  c.getContext('2d')!.putImageData(data, 0, 0);
  return c;
}

const decodedCanvasByRaw = new WeakMap<RawImage, HTMLCanvasElement>();

/** Returns the rasterized canvas originally produced when decoding `img`, if available (avoids duplicate putImageData on load). */
export function decodedCanvasOf(img: RawImage): HTMLCanvasElement | undefined {
  return decodedCanvasByRaw.get(img);
}

export function bitmapToRaw(bmp: ImageBitmap | HTMLImageElement, maxDim = MAX_DIM): RawImage {
  const w0 = 'naturalWidth' in bmp ? bmp.naturalWidth : bmp.width;
  const h0 = 'naturalHeight' in bmp ? bmp.naturalHeight : bmp.height;
  const k = Math.min(1, maxDim / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * k));
  const h = Math.max(1, Math.round(h0 * k));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h);
  const raw: RawImage = { width: w, height: h, data: d.data };
  decodedCanvasByRaw.set(raw, c);
  return raw;
}

export async function blobToRaw(blob: Blob, maxDim = MAX_DIM): Promise<RawImage> {
  const bmp = await createImageBitmap(blob);
  const raw = bitmapToRaw(bmp, maxDim);
  bmp.close();
  return raw;
}

export async function urlToRaw(url: string, maxDim = MAX_DIM): Promise<RawImage> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`fetch ${url}: ${res.status}`);
  const blob = await res.blob();
  if (blob.type.includes('svg') || url.endsWith('.svg')) {
    const img = new Image();
    const obj = URL.createObjectURL(new Blob([await blob.arrayBuffer()], { type: 'image/svg+xml' }));
    await new Promise<void>((ok, bad) => {
      img.onload = () => ok();
      img.onerror = () => bad(new Error('svg decode failed'));
      img.src = obj;
    });
    const raw = bitmapToRaw(img, maxDim);
    URL.revokeObjectURL(obj);
    return raw;
  }
  return blobToRaw(blob, maxDim);
}

export function canvasToPngBytes(c: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((ok, bad) => {
    c.toBlob(async (b) => {
      if (!b) return bad(new Error('toBlob failed'));
      ok(new Uint8Array(await b.arrayBuffer()));
    }, 'image/png');
  });
}

export function rawToPngBytes(img: RawImage): Promise<Uint8Array> {
  return canvasToPngBytes(rawToCanvas(img));
}

const MIME_EXTENSIONS: Record<string, string> = {
  'image/avif': 'avif',
  'image/gif': 'gif',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/svg+xml': 'svg',
  'image/webp': 'webp',
};

const URL_EXT_RE = /\.(avif|gif|jpe?g|png|svg|webp)(?:$|[?#])/i;
const DATA_MIME_RE = /^data:([^;,]+)/i;

export function extensionForMime(mime?: string | null): string | null {
  if (!mime) return null;
  const clean = mime.split(';')[0]?.trim().toLowerCase();
  if (!clean) return null;
  return MIME_EXTENSIONS[clean] ?? null;
}

export function buildDownloadFilename(baseName: string, mime?: string | null, url?: string): string {
  const sanitized = baseName
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '');
  const stem = sanitized || 'image';

  let ext = extensionForMime(mime);
  if (!ext && url) {
    const dataMatch = DATA_MIME_RE.exec(url);
    if (dataMatch) ext = extensionForMime(dataMatch[1]);
  }
  if (!ext && url && !url.startsWith('data:') && !url.startsWith('blob:')) {
    const urlMatch = URL_EXT_RE.exec(url);
    if (urlMatch) {
      const rawExt = urlMatch[1].toLowerCase();
      ext = rawExt === 'jpeg' ? 'jpg' : rawExt;
    }
  }
  const finalExt = ext ?? 'png';

  const lower = stem.toLowerCase();
  if (lower.endsWith(`.${finalExt}`) || (finalExt === 'jpg' && lower.endsWith('.jpeg'))) {
    return stem;
  }
  return `${stem}.${finalExt}`;
}

export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function downloadBytes(bytes: Uint8Array | string, name: string, mime: string): void {
  downloadBlob(new Blob([bytes as BlobPart], { type: mime }), name);
}

export async function downloadImageUrl(url: string, baseName: string): Promise<string> {
  if (!url) throw new Error('Image source is empty');
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`fetch ${url}: ${res.status}`);
    const blob = await res.blob();
    const filename = buildDownloadFilename(baseName, blob.type || res.headers.get('content-type'), url);
    downloadBlob(blob, filename);
    return filename;
  } catch {
    const filename = buildDownloadFilename(baseName, null, url);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener noreferrer';
    a.target = '_blank';
    document.body.appendChild(a);
    a.click();
    a.remove();
    return filename;
  }
}
