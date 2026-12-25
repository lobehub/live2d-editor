import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

import { type AccountBilling, enableOverflow, fetchBilling, fetchSession, type LobehubUser, NotSignedInError, type SessionInfo, signOut } from '../platform/index.ts';

export type SessionState = SessionInfo | null | 'loading' | 'down';

export interface Account {
  billing: AccountBilling | null;
  billingLoading: boolean;
  /** Enables rolling-plan overflow spend on LobeHub so existing balance can be used immediately. */
  enableOverflowNow: () => Promise<boolean>;
  /** LobeHub answered 401: the session ended elsewhere, so show the signed-out state */
  expire: () => void;
  lobehubUrl: string;
  refreshBilling: () => Promise<AccountBilling | null>;
  refreshSession: () => Promise<void>;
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

const FOCUS_THROTTLE_MS = 2500;

/**
 * Knows who is signed in and their live LobeHub billing state (plan, spendable balance, rolling-window quota).
 * The studio is personal: it always works in the signed-in person's own LobeHub account, never in an organization's workspace.
 */
export function AccountProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<SessionState>('loading');
  const [billing, setBilling] = useState<AccountBilling | null>(null);
  const [billingLoading, setBillingLoading] = useState(false);
  const lobehubUrlRef = useRef('');
  const lastFocusSyncRef = useRef(0);

  const user = session && session !== 'loading' && session !== 'down' ? session.user : null;
  const lobehubUrl = (session && typeof session === 'object' && session.lobehubUrl) || lobehubUrlRef.current;

  const expire = useCallback(() => {
    setBilling(null);
    setSession((prev) => ({
      lobehubUrl: (prev && typeof prev === 'object' && prev.lobehubUrl) || lobehubUrlRef.current,
      user: null,
    }));
  }, []);

  const refreshBilling = useCallback(async (): Promise<AccountBilling | null> => {
    setBillingLoading(true);
    try {
      const next = await fetchBilling();
      setBilling(next);
      return next;
    } catch (e) {
      if (e instanceof NotSignedInError) expire();
      return null;
    } finally {
      setBillingLoading(false);
    }
  }, [expire]);

  const refreshSession = useCallback(async () => {
    try {
      const info = await fetchSession();
      if (info.lobehubUrl) lobehubUrlRef.current = info.lobehubUrl;
      setSession(info);
      if (!info.user) setBilling(null);
    } catch {
      setSession((prev) => (prev === 'loading' || prev === 'down' ? 'down' : prev));
    }
  }, []);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  // Load billing whenever the signed-in user changes.
  useEffect(() => {
    if (!user) {
      setBilling(null);
      return;
    }
    void refreshBilling();
  }, [user?.id, refreshBilling]);

  // Returning from another tab (after signing in, upgrading a plan, or topping up on LobeHub) refreshes state automatically.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const sync = () => {
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastFocusSyncRef.current < FOCUS_THROTTLE_MS) return;
      lastFocusSyncRef.current = now;
      if (user) void refreshBilling();
      else void refreshSession();
    };
    window.addEventListener('focus', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      window.removeEventListener('focus', sync);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [user, refreshBilling, refreshSession]);

  const signOutNow = useCallback(async () => {
    await signOut();
    setBilling(null);
    setSession((prev) => ({
      lobehubUrl: (prev && typeof prev === 'object' && prev.lobehubUrl) || lobehubUrlRef.current,
      user: null,
    }));
  }, []);

  const enableOverflowNow = useCallback(async (): Promise<boolean> => {
    try {
      const ok = await enableOverflow();
      await refreshBilling();
      return ok;
    } catch (e) {
      if (e instanceof NotSignedInError) expire();
      return false;
    }
  }, [expire, refreshBilling]);

  const value = useMemo<Account>(
    () => ({
      billing,
      billingLoading,
      enableOverflowNow,
      expire,
      lobehubUrl,
      refreshBilling,
      refreshSession,
      session,
      signOutNow,
      user,
    }),
    [billing, billingLoading, enableOverflowNow, expire, lobehubUrl, refreshBilling, refreshSession, session, signOutNow, user],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
