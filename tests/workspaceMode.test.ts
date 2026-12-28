import { describe, expect, it } from 'vitest';

import { Studio } from '../src/ui/runtime.ts';
import { effectiveRenderState, isWorkspaceMode, resolveWorkspaceMode } from '../src/ui/workspaceMode.ts';

describe('workspace mode resolution', () => {
  it('validates edit and preview modes only', () => {
    expect(isWorkspaceMode('edit')).toBe(true);
    expect(isWorkspaceMode('preview')).toBe(true);
    expect(isWorkspaceMode('view')).toBe(false);
    expect(isWorkspaceMode(null)).toBe(false);
  });

  it('resolves with priority URL query > defaultMode > stored > edit', () => {
    expect(resolveWorkspaceMode({ defaultMode: 'edit', search: '?mode=preview', stored: 'edit' })).toBe('preview');
    expect(resolveWorkspaceMode({ defaultMode: 'preview', search: '?mode=edit', stored: 'preview' })).toBe('edit');
    expect(resolveWorkspaceMode({ defaultMode: 'preview', search: '?mode=invalid', stored: 'edit' })).toBe('preview');
    expect(resolveWorkspaceMode({ search: '', stored: 'preview' })).toBe('preview');
    expect(resolveWorkspaceMode({ search: '', stored: 'garbage' })).toBe('edit');
    expect(resolveWorkspaceMode()).toBe('edit');
  });
});

describe('effective render state', () => {
  it('passes through mesh, 3D explode, and solo in edit mode', () => {
    expect(
      effectiveRenderState({ explode: true, mesh: true, solo: 'face_base', workspaceMode: 'edit' }),
    ).toEqual({ explode: true, mesh: true, solo: 'face_base' });
  });

  it('suppresses edit-inspection overlays in preview mode without mutating source flags', () => {
    const src = { explode: true, mesh: true, solo: 'eye_l_iris', workspaceMode: 'preview' as const };
    expect(effectiveRenderState(src)).toEqual({ explode: false, mesh: false, solo: null });
    expect(src.mesh).toBe(true);
    expect(src.explode).toBe(true);
    expect(src.solo).toBe('eye_l_iris');
  });
});

describe('Studio workspace mode transitions', () => {
  it('toggles between edit and preview while preserving edit inspection state', () => {
    const studio = new Studio('edit');
    expect(studio.getSnapshot().workspaceMode).toBe('edit');

    studio.setMesh(true);
    studio.setExplode(true);
    studio.setSolo('hair_front');
    expect(studio.getSnapshot().mesh).toBe(true);
    expect(studio.getSnapshot().explode).toBe(true);
    expect(studio.getSnapshot().solo).toBe('hair_front');

    studio.setWorkspaceMode('preview');
    expect(studio.getSnapshot().workspaceMode).toBe('preview');
    // Edit-mode debug flags are preserved for when the user returns
    expect(studio.getSnapshot().mesh).toBe(true);
    expect(studio.getSnapshot().explode).toBe(true);
    expect(studio.getSnapshot().solo).toBe('hair_front');
    // Effective render state suppresses them in preview mode
    expect(effectiveRenderState(studio.getSnapshot())).toEqual({ explode: false, mesh: false, solo: null });

    studio.toggleWorkspaceMode();
    expect(studio.getSnapshot().workspaceMode).toBe('edit');
    expect(effectiveRenderState(studio.getSnapshot())).toEqual({ explode: true, mesh: true, solo: 'hair_front' });
  });

  it('supports booting directly into preview mode', () => {
    const studio = new Studio('preview');
    expect(studio.getSnapshot().workspaceMode).toBe('preview');
    studio.toggleWorkspaceMode();
    expect(studio.getSnapshot().workspaceMode).toBe('edit');
  });
});
