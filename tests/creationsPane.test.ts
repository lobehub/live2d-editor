import { describe, expect, it } from 'vitest';

import { GALLERY_GRID_STYLE, galleryToolbarActions } from '../src/ui/components/workbench/CreationsPane.tsx';

describe('CreationsPane gallery layout and toolbar actions', () => {
  it('packs grid rows from the top so skeleton rows do not stretch with large gaps', () => {
    expect(GALLERY_GRID_STYLE.display).toBe('grid');
    expect(GALLERY_GRID_STYLE.alignContent).toBe('start');
    expect(GALLERY_GRID_STYLE.gap).toBe(8);
    expect(GALLERY_GRID_STYLE.gridTemplateColumns).toBe('repeat(4, minmax(0, 1fr))');
  });

  it('shows Generate image on the generated tab, Upload on the uploaded tab, and both on all', () => {
    expect(galleryToolbarActions('generated')).toEqual({ generate: true, upload: false });
    expect(galleryToolbarActions('uploaded')).toEqual({ generate: false, upload: true });
    expect(galleryToolbarActions('all')).toEqual({ generate: true, upload: true });
  });
});
