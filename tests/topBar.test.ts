import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

import { clampFloatingPos, defaultExplodePanelPos, EXPLODE_PANEL_MARGIN } from '../src/ui/components/ExplodePanel.tsx';
import { nextFraming, voiceButtonState } from '../src/ui/components/TopBar.tsx';
import { Studio } from '../src/ui/runtime.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

describe('TopBar compact view helpers', () => {
  it('toggles framing directly between full and half body', () => {
    expect(nextFraming('full')).toBe('half');
    expect(nextFraming('half')).toBe('full');
  });

  it('exposes framing, stage background, 3D explode, and mesh with visible labels in the view island and groups reset, snapshot, and QA with touch/voice in the project island', () => {
    const src = readFileSync(resolve(ROOT, 'src/ui/components/TopBar.tsx'), 'utf8');
    expect(src).not.toContain('data-testid="view-menu"');
    expect(src).not.toContain('data-testid="view-popover"');
    const viewIsland = src.match(/data-top-island="view"[\s\S]*?(?=data-top-island="library")/)?.[0] ?? '';
    const projectIsland = src.match(/data-top-island="project"[\s\S]*?(?=<ProductionQaModal)/)?.[0] ?? '';

    expect(viewIsland).toMatch(/data-testid="framing"[\s\S]{0,120}icon=\{s\.framing === 'half' \? Crop : Scan\}/);
    expect(viewIsland).toMatch(/data-testid="framing"[\s\S]{0,360}\{t\(`framing\.\$\{s\.framing\}`\)\}/);
    expect(viewIsland).toMatch(/data-testid="stage-bg"[\s\S]{0,360}\{t\('stageBg\.short'\)\}/);
    expect(viewIsland).toMatch(/data-toggle="explode"[\s\S]{0,360}\{t\('explode\.btn'\)\}/);
    expect(viewIsland).toMatch(/data-toggle="mesh"[\s\S]{0,360}\{t\('meshBtn'\)\}/);
    expect(viewIsland).not.toContain('data-icon-only=""');
    expect(viewIsland).not.toContain('data-toggle="view"');
    expect(viewIsland).not.toContain('data-testid="snapshot"');
    expect(viewIsland).not.toContain('data-testid="topbar-prod-qa"');

    expect(projectIsland).toContain('data-testid="touch-try"');
    expect(projectIsland).toContain('data-testid="stage-voice"');
    expect(projectIsland).toContain('data-toggle="view"');
    expect(projectIsland).toContain('data-testid="snapshot"');
    expect(projectIsland).toContain('data-testid="topbar-prod-qa"');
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

  it('decouples stage voice button state from touch reactions', () => {
    const model = {} as never;
    expect(voiceButtonState({ model: null, voice: false }, false)).toEqual({
      active: false,
      disabled: true,
      needsSetup: true,
      tooltipKey: 'touch.noAudio',
    });
    expect(voiceButtonState({ model, voice: false }, false)).toEqual({
      active: false,
      disabled: false,
      needsSetup: true,
      tooltipKey: 'touch.noAudio',
    });
    expect(voiceButtonState({ model, voice: false }, true)).toEqual({
      active: false,
      disabled: false,
      needsSetup: false,
      tooltipKey: 'stage.voiceOff',
    });
    expect(voiceButtonState({ model, voice: true }, true)).toEqual({
      active: true,
      disabled: false,
      needsSetup: false,
      tooltipKey: 'stage.voiceOn',
    });
    // Losing recordings clears active state and falls back to setup
    expect(voiceButtonState({ model, voice: true }, false)).toEqual({
      active: false,
      disabled: false,
      needsSetup: true,
      tooltipKey: 'touch.noAudio',
    });
  });

  it('keeps Studio touch and voice toggles independent while syncing playback and mute', async () => {
    const studio = new Studio();
    const stopSpy = vi.spyOn(studio.pack, 'stop');
    const playSpy = vi.spyOn(studio.pack, 'play').mockResolvedValue();

    expect(studio.getSnapshot().touch).toBe(true);
    expect(studio.getSnapshot().voice).toBe(false);

    // Turning off touch leaves voice untouched and does not stop audio
    studio.setVoice(true);
    studio.setTouch(false);
    expect(studio.getSnapshot().touch).toBe(false);
    expect(studio.getSnapshot().voice).toBe(true);
    expect(stopSpy).not.toHaveBeenCalled();

    // Turning off voice stops audio without affecting touch
    studio.setVoice(false);
    expect(studio.getSnapshot().touch).toBe(false);
    expect(studio.getSnapshot().voice).toBe(false);
    expect(stopSpy).toHaveBeenCalledTimes(1);

    // Explicitly playing a recorded voice line unmutes stage voice and plays it
    await studio.playVoiceLine('v1');
    expect(studio.getSnapshot().voice).toBe(true);
    expect(studio.getSnapshot().touch).toBe(false);
    expect(playSpy).toHaveBeenCalledWith('v1');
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
