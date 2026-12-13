import { json, isSameOriginRequest, withSetCookies } from './cookies.js';
import { getLobehubAppUrl } from './appUrl.js';

/**
 * tRPC procedure paths, comma-joined when batched. Anything else would let a crafted path (`..%2F`) reach other LobeHub
 * routes carrying the cookie. Only the procedures this app uses are allowed.
 */
export const ALLOWED_PROCEDURES = new Set([
  'generationTopic.createTopic',
  'image.createImage',
  'generation.getGenerationStatus',
  'generationBatch.getGenerationBatches',
  'generationBatch.listRecentBatches',
  'generationBatch.deleteGenerationBatch',
  'aiProvider.getAiProviderRuntimeState',
  'aiChat.outputJSON',
]);

export const parseProcedures = (raw: string): string[] | null => {
  const names = raw.split(',');
  return names.length > 0 && names.every((n) => ALLOWED_PROCEDURES.has(n)) ? names : null;
};

/** Forwards one tRPC call to LobeHub with the browser's own session cookie. LobeHub decides what the account may do and bills it. */
export const proxyTrpc = async (request: Request, procedure: string, fetchImpl: typeof fetch = fetch): Promise<Response> => {
  if (request.method === 'POST' && !isSameOriginRequest(request)) return json({ error: 'Cross-origin request refused' }, 403);
  const cookie = request.headers.get('cookie');
  if (!cookie) return json({ error: 'Not signed in to LobeHub' }, 401);
  if (!parseProcedures(procedure)) return json({ error: 'Unknown procedure' }, 400);

  const search = new URL(request.url).search;
  const target = new URL(`/trpc/lambda/${procedure}${search}`, getLobehubAppUrl());
  const headers: Record<string, string> = { accept: request.headers.get('accept') ?? 'application/json', cookie };
  const contentType = request.headers.get('content-type');
  if (contentType) headers['content-type'] = contentType;

  const init: RequestInit = {
    cache: 'no-store',
    headers,
    method: request.method,
    // tRPC answers directly: never follow LobeHub somewhere else with the user's cookie.
    redirect: 'manual',
  };
  if (request.method !== 'GET' && request.method !== 'HEAD') init.body = await request.text();

  let upstream: Response;
  try {
    upstream = await fetchImpl(target, init);
  } catch (error) {
    return json({ error: `Upstream fetch failed: ${(error as Error).message}` }, 502);
  }
  const response = new Response(await upstream.text(), { status: upstream.status });
  const type = upstream.headers.get('content-type');
  if (type) response.headers.set('content-type', type);
  return withSetCookies(response, upstream.headers.getSetCookie());
};
