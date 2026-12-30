import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

describe('SplitMotionStage flex-shrink protection inside wizard scroll containers', () => {
  it('prevents overflow-hidden dissection stage cards from collapsing inside flex columns', () => {
    const motionStage = readFileSync(
      resolve(ROOT, 'src/ui/components/workbench/SplitMotionStage.tsx'),
      'utf8',
    );

    const stageCardBlock = motionStage.match(/stageCard:\s*css`[\s\S]*?`,/)?.[0] ?? '';
    const stageCardFillBlock = motionStage.match(/stageCardFill:\s*css`[\s\S]*?`,/)?.[0] ?? '';
    const viewportBlock = motionStage.match(/viewport:\s*css`[\s\S]*?`,/)?.[0] ?? '';
    const viewportFillBlock = motionStage.match(/viewportFill:\s*css`[\s\S]*?`,/)?.[0] ?? '';

    expect(stageCardBlock).toContain('flex: none;');
    expect(stageCardFillBlock).toContain('flex: 1 0 auto;');
    expect(stageCardFillBlock).not.toContain('min-height: 0;');
    expect(viewportBlock).toContain('flex: none;');
    expect(viewportFillBlock).toContain('flex: 1 0 auto;');
  });

  it('prevents direct children of stageScroll from shrinking before scrolling', () => {
    const wizardModal = readFileSync(
      resolve(ROOT, 'src/ui/components/workbench/SplitWizardModal.tsx'),
      'utf8',
    );

    const stageScrollBlock = wizardModal.match(/stageScroll:\s*css`[\s\S]*?`,/)?.[0] ?? '';
    expect(stageScrollBlock).toMatch(/>\s*\*\s*\{\s*flex-shrink:\s*0;\s*\}/);
  });
});
