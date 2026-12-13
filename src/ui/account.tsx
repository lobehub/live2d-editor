import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import { fetchSession, type LobehubUser, type SessionInfo, signOut } from '../platform/index.ts';

export type SessionState = SessionInfo | null | 'loading' | 'down';

export interface Account {
  /** LobeHub answered 401: the session ended elsewhere, so show the signed-out state */
  expire: () => void;
  session: SessionState;
  signOutNow: () => Promise<void>;
  user: LobehubUser | null;
}

const Ctx = createContext<Account | null>(null);

export const useAccount = (): Account => {
  const a = useContext(Ctx);
  if (!a) throw new Error('AccountProvider missing');
  return a;
};

/**
 * Knows who is signed in. The studio is personal: it always works in the signed-in person's own LobeHub account (their records,
 * their files, their credits), never in an organization's workspace.
 */
export function AccountProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<SessionState>('loading');
  useEffect(() => {
    fetchSession().then(setSession, () => setSession('down'));
  }, []);
  const user = session && session !== 'loading' && session !== 'down' ? session.user : null;
  const signOutNow = useCallback(async () => {
    await signOut();
    setSession({ lobehubUrl: '', user: null });
  }, []);
  const expire = useCallback(() => setSession({ lobehubUrl: '', user: null }), []);
  const value = useMemo<Account>(() => ({ expire, session, signOutNow, user }), [expire, session, signOutNow, user]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
