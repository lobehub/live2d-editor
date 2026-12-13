import superjson from 'superjson';

import { getLobehubAppUrl } from './appUrl.js';

/** Vercel functions accept request bodies up to 4.5 MB. */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

const TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

type Fetch = typeof fetch;

/** One tRPC mutation against LobeHub with the user's cookie, answered directly (no redirect is ever followed). */
const mutate = async <T>(fetchImpl: Fetch, appUrl: string, cookie: string, procedure: string, input: unknown): Promise<T> => {
  const res = await fetchImpl(new URL(`/trpc/lambda/${procedure}?batch=1`, appUrl), {
    body: JSON.stringify({ 0: superjson.serialize(input) }),
    cache: 'no-store',
    headers: { accept: 'application/json', 'content-type': 'application/json', cookie },
    method: 'POST',
    redirect: 'manual',
  });
  const body = (await res.json().catch(() => null)) as { error?: { json?: { message?: string }; message?: string }; result?: { data: never } }[] | null;
  const item = body?.[0];
  if (res.status === 401) throw new Error('Not signed in to LobeHub');
  if (!res.ok || !item || item.error) throw new Error(item?.error?.json?.message ?? item?.error?.message ?? `${procedure} failed (${res.status})`);
  return superjson.deserialize(item.result!.data) as T;
};

const sha256 = async (bytes: ArrayBuffer): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');

export interface UploadedFile {
  id: string;
  /** a link LobeHub's image models can fetch as a reference picture */
  url: string;
}

/**
 * Stores a picture in the signed-in account's LobeHub files, the same four steps `lh file upload` takes: look the bytes up
 * by hash, get a signed storage URL, PUT the bytes, create the file record. Done here, not in the browser, so storage's
 * CORS rules never matter and the browser never sees a signed URL.
 */
export const uploadToLobehub = async (
  input: { bytes: ArrayBuffer; contentType: string; cookie: string; fileName: string },
  fetchImpl: Fetch = fetch,
  appUrl: string = getLobehubAppUrl(),
): Promise<UploadedFile> => {
  const ext = TYPES[input.contentType];
  if (!ext) throw new Error('Only PNG, JPEG or WebP pictures can be uploaded');
  if (input.bytes.byteLength === 0) throw new Error('Empty file');
  if (input.bytes.byteLength > MAX_UPLOAD_BYTES) throw new Error('The picture is larger than 4 MB');

  const hash = await sha256(input.bytes);
  const date = new Date().toLocaleDateString('en-CA');
  const safeName = (input.fileName.split(/[\\\\/]/).pop() ?? 'image').replace(/[^\w.\- ]+/g, '_').slice(0, 80) || 'image';
  const fileName = safeName.toLowerCase().endsWith(`.${ext}`) ? safeName : `${safeName}.${ext}`;

  const existing = await mutate<{ isExist?: boolean; url?: string }>(fetchImpl, appUrl, input.cookie, 'file.checkFileHash', { hash });
  let pathname: string;
  if (existing?.isExist && existing.url) {
    pathname = existing.url;
  } else {
    pathname = `files/${date}/${hash}.${ext}`;
    try {
      const presigned = await mutate<string | { url: string }>(fetchImpl, appUrl, input.cookie, 'upload.createS3PreSignedUrl', { pathname, size: input.bytes.byteLength });
      const put = await fetchImpl(typeof presigned === 'string' ? presigned : presigned.url, { body: input.bytes, headers: { 'content-type': input.contentType }, method: 'PUT' });
      if (!put.ok) throw new Error(`Storage refused the upload (${put.status})`);
    } catch (error) {
      await mutate(fetchImpl, appUrl, input.cookie, 'upload.abortS3Upload', { pathname }).catch(() => undefined);
      throw error;
    }
  }
  const file = await mutate<{ id: string }>(fetchImpl, appUrl, input.cookie, 'file.createFile', {
    fileType: input.contentType,
    hash,
    metadata: { date, dirname: '', filename: fileName, path: pathname },
    name: fileName,
    size: input.bytes.byteLength,
    url: pathname,
  });
  return { id: file.id, url: `${new URL(appUrl).origin}/f/${file.id}` };
};
