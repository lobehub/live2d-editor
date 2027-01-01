import { describe, expect, it } from 'vitest';

import { summarizeLayerVisibility } from '../src/ui/components/RightPanel.tsx';
import { Studio } from '../src/ui/runtime.ts';

describe('layer visibility reset', () => {
  it('clears all hidden layers and exits solo mode while preserving opacity and unsaved state', () => {
    const studio = new Studio();
    studio.toggleHidden('hair_front');
    studio.toggleHidden('arm_l');
    studio.setSolo('headwear');
    studio.setOpacity('blush', 0.45);

    expect(studio.getSnapshot().hidden.size).toBe(2);
    expect(studio.getSnapshot().solo).toBe('headwear');
    expect(studio.getSnapshot().opacity.get('blush')).toBe(0.45);
    expect(studio.getSnapshot().unsaved).toBe(false);

    studio.resetLayerVisibility();

    expect(studio.getSnapshot().hidden.size).toBe(0);
    expect(studio.getSnapshot().solo).toBeNull();
    expect(studio.getSnapshot().opacity.get('blush')).toBe(0.45);
    expect(studio.getSnapshot().unsaved).toBe(false);
  });

  it('is a no-op when no layers are hidden and solo mode is inactive', () => {
    const studio = new Studio();
    let calls = 0;
    const unsub = studio.subscribe(() => { calls++; });
    const revBefore = studio.getSnapshot().rev;

    studio.resetLayerVisibility();

    unsub();
    expect(calls).toBe(0);
    expect(studio.getSnapshot().rev).toBe(revBefore);
  });

  it('summarizes hidden counts, solo mode, and stale visibility ids accurately', () => {
    const ids = ['headwear', 'hair_front', 'arm_l', 'body'];

    expect(summarizeLayerVisibility(ids, new Set(), null)).toEqual({
      hasOverride: false,
      hiddenCount: 0,
      soloId: null,
    });

    expect(summarizeLayerVisibility(ids, new Set(['hair_front', 'arm_l']), null)).toEqual({
      hasOverride: true,
      hiddenCount: 2,
      soloId: null,
    });

    expect(summarizeLayerVisibility(ids, new Set(['arm_l']), 'headwear')).toEqual({
      hasOverride: true,
      hiddenCount: 1,
      soloId: 'headwear',
    });

    expect(summarizeLayerVisibility(ids, new Set(['removed_part']), null)).toEqual({
      hasOverride: true,
      hiddenCount: 0,
      soloId: null,
    });
  });
});
