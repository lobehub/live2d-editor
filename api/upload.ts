import { json, isSameOriginRequest } from '../src/server/lobehub/cookies.js';
import { uploadToLobehub } from '../src/server/lobehub/upload.js';

/** `POST /api/upload`: the body is the picture's bytes; it is stored in the signed-in LobeHub account and its file link comes back. */
export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginRequest(request)) return json({ error: 'Cross-origin request refused' }, 403);
  const cookie = request.headers.get('cookie');
  if (!cookie) return json({ error: 'Not signed in to LobeHub' }, 401);
  try {
    const file = await uploadToLobehub({
      bytes: await request.arrayBuffer(),
      contentType: (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase(),
      cookie,
      fileName: decodeURIComponent(request.headers.get('x-file-name') ?? 'image'),
    });
    return json(file);
  } catch (error) {
    const message = (error as Error).message;
    return json({ error: message }, /Not signed in/.test(message) ? 401 : /Only PNG|larger than|Empty/.test(message) ? 400 : 502);
  }
}
