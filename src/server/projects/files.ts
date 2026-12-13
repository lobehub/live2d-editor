import { AwsClient } from 'aws4fetch';
import { del, get, head, put } from '@vercel/blob';

/**
 * Part pictures are stored once per owner under the SHA-256 of their bytes, so a part that did not change is shared by every version
 * of a project (and by other projects of the same owner) instead of being stored again. Nobody else's hash can reach them: the owner is
 * part of the key. They are private and only ever served by our own function.
 */
export const HASH = /^[a-f0-9]{64}$/;
export const FILE_NAME = /^[A-Za-z0-9_.-]{1,80}\.png$/;
/** a recorded line kept with a work: a short audio file */
export const AUDIO_NAME = /^[A-Za-z0-9_-]{1,60}\.(mp3|ogg|wav)$/;
export const PROJECT_ID = /^prj_[A-Za-z0-9]{10,32}$/;
export const MAX_FILE_BYTES = 4 * 1024 * 1024;
export const GALLERY_ID = /^gal_[A-Za-z0-9]{10,32}$/;

export { type AudioType, type ImageType, sniffAudioType, sniffFileType, sniffImageType } from '../../lib/imageType.js';

export const sha256Hex = async (bytes: ArrayBuffer): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');

export interface ObjectStore {
  get(owner: string, hash: string): Promise<{ body: ReadableStream<Uint8Array>; type: string } | null>;
  has(owner: string, hash: string): Promise<boolean>;
  put(owner: string, hash: string, bytes: ArrayBuffer, contentType?: string): Promise<void>;
  remove(owner: string, hashes: string[]): Promise<void>;
}

// ---- Vercel Blob (private) -------------------------------------------------------------------------------------------

const blobPath = (owner: string, hash: string) => `objects/${owner}/${hash}.png`;

export const blobObjectStore: ObjectStore = {
  async get(owner, hash) {
    const res = await get(blobPath(owner, hash), { access: 'private', useCache: false });
    if (!res || res.statusCode !== 200) return null;
    return { body: res.stream, type: res.blob.contentType ?? 'image/png' };
  },
  async has(owner, hash) {
    try {
      await head(blobPath(owner, hash));
      return true;
    } catch {
      return false;
    }
  },
  async put(owner, hash, bytes, contentType = 'image/png') {
    await put(blobPath(owner, hash), bytes, { access: 'private', addRandomSuffix: false, allowOverwrite: true, contentType });
  },
  async remove(owner, hashes) {
    if (hashes.length) await del(hashes.map((h) => blobPath(owner, h)));
  },
};

// ---- Cloudflare R2 (S3 compatible), signed with aws4fetch ------------------------------------------------------------

export interface R2Config { accessKeyId: string; bucket: string; endpoint: string; secretAccessKey: string }

export const r2ObjectStore = (cfg: R2Config): ObjectStore => {
  const client = new AwsClient({ accessKeyId: cfg.accessKeyId, region: 'auto', secretAccessKey: cfg.secretAccessKey, service: 's3' });
  const url = (owner: string, hash: string) => `${cfg.endpoint.replace(/\/+$/, '')}/${cfg.bucket}/u/${encodeURIComponent(owner)}/${hash}.png`;
  return {
    async get(owner, hash) {
      const res = await client.fetch(url(owner, hash));
      if (res.status === 404) return null;
      if (!res.ok || !res.body) throw new Error(`R2 get failed (${res.status})`);
      return { body: res.body, type: res.headers.get('content-type') ?? 'image/png' };
    },
    async has(owner, hash) {
      const res = await client.fetch(url(owner, hash), { method: 'HEAD' });
      if (res.status === 404) return false;
      if (!res.ok) throw new Error(`R2 head failed (${res.status})`);
      return true;
    },
    async put(owner, hash, bytes, contentType = 'image/png') {
      const res = await client.fetch(url(owner, hash), { body: bytes, headers: { 'content-type': contentType }, method: 'PUT' });
      if (!res.ok) throw new Error(`R2 put failed (${res.status})`);
    },
    async remove(owner, hashes) {
      await Promise.all(hashes.map(async (h) => {
        const res = await client.fetch(url(owner, h), { method: 'DELETE' });
        if (!res.ok && res.status !== 404) throw new Error(`R2 delete failed (${res.status})`);
      }));
    },
  };
};

/** R2 when `R2_ENDPOINT`, `R2_BUCKET`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` are all set, otherwise Vercel Blob. */
export const getObjectStore = (env: Record<string, string | undefined> = process.env): ObjectStore => {
  const { R2_ACCESS_KEY_ID: accessKeyId, R2_BUCKET: bucket, R2_ENDPOINT: endpoint, R2_SECRET_ACCESS_KEY: secretAccessKey } = env;
  return accessKeyId && bucket && endpoint && secretAccessKey ? r2ObjectStore({ accessKeyId, bucket, endpoint, secretAccessKey }) : blobObjectStore;
};
