import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { Values } from '../core/params.ts';
import { Studio, type Snapshot } from './runtime.ts';

const Ctx = createContext<Studio | null>(null);

export function StudioProvider({ studio, children }: { children: ReactNode; studio: Studio }) {
  return <Ctx.Provider value={studio}>{children}</Ctx.Provider>;
}

export const useStudio = (): Studio => {
  const s = useContext(Ctx);
  if (!s) throw new Error('StudioProvider missing');
  return s;
};

export const useSnapshot = (): Snapshot => {
  const s = useStudio();
  return useSyncExternalStore(s.subscribe, s.getSnapshot);
};

/** high-frequency stage telemetry (FPS & triangle count), isolated so ticking never re-renders the whole UI */
export const usePerfStats = (): { fps: number; triangles: number } => {
  const s = useStudio();
  return useSyncExternalStore(s.subscribePerf, s.getPerf);
};

/** the live parameter values, refreshed a few times a second while mounted (for sliders and badges) */
export const useLiveValues = (enabled = true): Values => {
  const s = useStudio();
  const [v, setV] = useState<Values>(() => ({ ...s.controller.values }));
  useEffect(() => {
    if (!enabled) return;
    return s.subscribeValues(() => setV({ ...s.controller.values }));
  }, [s, enabled]);
  return v;
};
