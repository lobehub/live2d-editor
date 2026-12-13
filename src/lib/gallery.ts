import { withRealType } from './imageType.ts';
import { apiRequest, apiSend, sha256Hex } from './projects.ts';

export interface GalleryItem {
  bytes: number;
  createdAt: string;
  description: string;
  hash: string;
  height: number;
  id: string;
  name: string;
  /** made here with Nano Banana 3, or uploaded by the person */
  origin: 'generated' | 'uploaded';
  thumb: string | null;
  width: number;
}

const THUMB_SIDE = 360;
const MAX_BYTES = 3.8 * 1024 * 1024;

const toBlob = (c: HTMLCanvasElement, type: string, q?: number): Promise<Blob> =>
  new Promise((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error('encode failed'))), type, q));

/** A picture the server will take: PNG, JPEG or WebP, under the request size limit (a larger one is scaled down and re-encoded). */
async function fitForStorage(input: Blob): Promise<{ blob: Blob; height: number; width: number }> {
  const file = await withRealType(input);
  const bmp = await createImageBitmap(file);
  let { width, height } = bmp;
  if (file.size <= MAX_BYTES) { bmp.close(); return { blob: file, height, width }; }
  let k = Math.min(1, 2048 / Math.max(width, height));
  for (let attempt = 0; attempt < 4; attempt++) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(width * k));
    c.height = Math.max(1, Math.round(height * k));
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.imageSmoothingQuality = 'high';
    g.drawImage(bmp, 0, 0, c.width, c.height);
    const out = await toBlob(c, 'image/jpeg', 0.9);
    if (out.size <= MAX_BYTES) { bmp.close(); return { blob: out, height: c.height, width: c.width }; }
    k *= 0.75;
  }
  bmp.close();
  throw new Error('The picture is too large to add');
}

async function thumbnailOf(file: Blob): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, THUMB_SIDE / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * k));
  c.height = Math.max(1, Math.round(bmp.height * k));
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return toBlob(c, 'image/webp', 0.85);
}

export const listGallery = async (origin?: GalleryItem['origin']): Promise<GalleryItem[]> =>
  (await apiRequest<{ items: GalleryItem[] }>(`/api/gallery${origin ? `?${new URLSearchParams({ origin })}` : ''}`)).items;

export const deleteGalleryItem = (id: string): Promise<void> => apiRequest(`/api/gallery?${new URLSearchParams({ id })}`, { method: 'DELETE' });

/** A link usable in an image tag. */
export const galleryFileUrl = (id: string, kind: 'full' | 'thumb' = 'thumb'): string => {
  return `/api/gallery-file?${new URLSearchParams({ id, kind})}`;
};

export const fetchGalleryBlob = async (id: string): Promise<Blob> => {
  const res = await fetch(galleryFileUrl(id, 'full'), { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`picture: ${res.status}`);
  return res.blob();
};

/**
 * Adds a picture to the person's own gallery (our database and storage; LobeHub is not involved). The bytes are stored first, named by
 * their hash, so a picture already stored is not sent again; the record is written last. `sourceId` makes adding the same generation
 * twice a no-op.
 */
export async function addToGallery(file: Blob, meta: { description?: string; name: string; origin: GalleryItem['origin']; sourceId?: string }): Promise<{ created: boolean; item: GalleryItem }> {
  const full = await fitForStorage(file);
  const thumb = await thumbnailOf(full.blob);
  const pictures = await Promise.all([full.blob, thumb].map(async (blob) => ({ blob, hash: await sha256Hex(await blob.arrayBuffer()) })));
  const { missing } = await apiSend<{ missing: string[] }>('/api/project-file', { hashes: [...new Set(pictures.map((p) => p.hash))] });
  for (const p of pictures.filter((x, i) => missing.includes(x.hash) && pictures.findIndex((y) => y.hash === x.hash) === i)) {
    await apiRequest(`/api/project-file?${new URLSearchParams({ hash: p.hash })}`, { body: p.blob, headers: { 'content-type': p.blob.type }, method: 'PUT' });
  }
  return apiSend<{ created: boolean; item: GalleryItem }>('/api/gallery', {
    bytes: full.blob.size,
    description: meta.description ?? '',
    hash: pictures[0].hash,
    height: full.height,
    name: meta.name,
    origin: meta.origin,
    ...(meta.sourceId ? { sourceId: meta.sourceId } : {}),
    thumb: pictures[1].hash,
    width: full.width,
  });
}
