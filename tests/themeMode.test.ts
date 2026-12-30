import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { readThemeMode, resolveTheme } from '../src/ui/themeMode.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

describe('theme mode', () => {
  it('draws the chosen theme', () => {
    expect(resolveTheme('light')).toBe('light');
    expect(resolveTheme('dark')).toBe('dark');
  });
  it('is dark by default, also when nothing can be read or an old "system" choice is stored', () => {
    expect(readThemeMode()).toBe('dark'); // no storage in the test environment
    const store: Record<string, string> = { 'l2d-theme': 'system' };
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; } };
    expect(readThemeMode()).toBe('dark');
    store['l2d-theme'] = 'light';
    expect(readThemeMode()).toBe('light');
    delete (globalThis as { localStorage?: unknown }).localStorage;
  });

  it('keeps high-contrast foreground tokens on primary-filled wizard controls in dark mode', () => {
    // In @lobehub/ui dark theme, colorPrimary is #eeeeee and colorTextLightSolid is #fff (1.16:1),
    // while colorBgLayout is #000000 (18.1:1 in dark, 15.0:1 in light). Primary-filled controls
    // like the outpaint checkbox and hover badges must use colorBgLayout, matching @lobehub/ui Checkbox.
    const modal = readFileSync(resolve(ROOT, 'src/ui/components/workbench/SplitWizardModal.tsx'), 'utf8');
    const outpaintCheckBlock = modal.match(/outpaintCheck:\s*css`[\s\S]*?`,/)?.[0] ?? '';
    expect(outpaintCheckBlock).toContain('color: ${cssVar.colorBgLayout};');
    expect(outpaintCheckBlock).not.toContain('colorTextLightSolid');
    expect(modal).not.toMatch(/background:\s*'var\(--lobe-color-primary\)'[\s\S]{0,160}color:\s*'var\(--lobe-color-text-light-solid\)'/);
  });
});
