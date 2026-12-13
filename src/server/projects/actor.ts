import { getLobehubAppUrl } from '../lobehub/appUrl.js';
import { createLobehubSession } from '../lobehub/session.js';
import type { Actor } from './store.js';

/**
 * Who is asking: the signed-in LobeHub account behind the cookie. The studio is personal, so every record belongs to that account
 * alone; a workspace named in the request is ignored, never used to scope or bill anything.
 */
export const resolveActorFromLobehub = async (request: Request, fetchImpl: typeof fetch = fetch, appUrl: string = getLobehubAppUrl()): Promise<Actor | null> => {
  const cookie = request.headers.get('cookie');
  if (!cookie) return null;
  let userId: string | undefined;
  try {
    userId = (await createLobehubSession({ appUrl, fetch: fetchImpl as never }).read(cookie)).user?.id;
  } catch {
    return null;
  }
  if (!userId) return null;
  return { userId, workspaceId: null };
};
