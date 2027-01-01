import { describe, expect, it } from 'vitest';

import { clampFloatingPos, defaultExplodePanelPos, EXPLODE_PANEL_MARGIN } from '../src/ui/components/ExplodePanel.tsx';
import { hasActiveViewOverlay } from '../src/ui/components/TopBar.tsx';
import { Studio } from '../src/ui/runtime.ts';

describe('TopBar compact view helpers', () => {
  it('flags active view overlay only when mesh (inside View menu) is enabled', () => {
    expect(hasActiveViewOverlay({ mesh: false })).toBe(false);
    expect(hasActiveViewOverlay({ mesh: true })).toBe(true);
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

describe('ExplodePanel floating drag bounds', () => {
  it('places desktop default just inside the stage top-left and mobile at safe inset', () => {
    expect(defaultExplodePanelPos(1440, 900)).toEqual({ x: 344, y: 60 });
    expect(defaultExplodePanelPos(390, 844)).toEqual({ x: EXPLODE_PANEL_MARGIN, y: 56 });
  });

  it('clamps dragged coordinates inside the viewport on all four edges', () => {
    expect(clampFloatingPos({ x: -120, y: -40 }, 1440, 900, 280, 148)).toEqual({ x: 12, y: 12 });
    expect(clampFloatingPos({ x: 2000, y: 1200 }, 1440, 900, 280, 148)).toEqual({ x: 1148, y: 740 });
    expect(clampFloatingPos({ x: 640, y: 320 }, 1440, 900, 280, 148)).toEqual({ x: 640, y: 320 });
  });
});
