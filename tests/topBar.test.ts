import { describe, expect, it } from 'vitest';

import { hasActiveViewOverlay } from '../src/ui/components/TopBar.tsx';
import { Studio } from '../src/ui/runtime.ts';

describe('TopBar compact view helpers', () => {
  it('flags active view overlay when mesh or 3D explode is enabled', () => {
    expect(hasActiveViewOverlay({ explode: false, mesh: false })).toBe(false);
    expect(hasActiveViewOverlay({ explode: false, mesh: true })).toBe(true);
    expect(hasActiveViewOverlay({ explode: true, mesh: false })).toBe(true);
    expect(hasActiveViewOverlay({ explode: true, mesh: true })).toBe(true);
  });

  it('allows setting the stage background directly without cycling', () => {
    const studio = new Studio();
    expect(studio.getSnapshot().stageBg).toBe('grid');
    studio.setStageBg('green');
    expect(studio.getSnapshot().stageBg).toBe('green');
    studio.setStageBg('alpha');
    expect(studio.getSnapshot().stageBg).toBe('alpha');
    studio.setStageBg('dark');
    expect(studio.getSnapshot().stageBg).toBe('dark');
  });
});
