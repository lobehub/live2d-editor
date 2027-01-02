import { useEffect, useState } from 'react';

import type { TtsPricingMap } from '../lib/voiceCost.ts';
import { fetchTtsPricing } from '../platform/index.ts';
import { useAccount } from './account.tsx';

let cachedPricing: TtsPricingMap | null = null;
let cachedUserId: string | null = null;
let inflight: Promise<TtsPricingMap> | null = null;

/** Reads and caches live TTS pricing from the signed-in LobeHub account (gracefully empty when unavailable). */
export function useTtsPricing(): TtsPricingMap | null {
  const { user } = useAccount();
  const userId = user?.id ?? null;
  const [pricing, setPricing] = useState<TtsPricingMap | null>(() => (userId && cachedUserId === userId ? cachedPricing : null));

  useEffect(() => {
    if (!userId) {
      setPricing(null);
      return;
    }
    if (cachedUserId === userId && cachedPricing) {
      setPricing(cachedPricing);
      return;
    }
    let alive = true;
    const req = (inflight && cachedUserId === userId)
      ? inflight
      : (cachedUserId = userId, inflight = fetchTtsPricing().catch(() => ({})));
    void req.then((map) => {
      if (cachedUserId === userId) {
        cachedPricing = map;
        inflight = null;
      }
      if (alive) setPricing(map);
    });
    return () => { alive = false; };
  }, [userId]);

  return pricing;
}
