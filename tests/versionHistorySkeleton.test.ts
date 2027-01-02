import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import type { VersionRow } from '../src/platform/index.ts';
import { resolveVersionListState, versionListRequestKey } from '../src/ui/components/workbench/VersionsModal.tsx';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const sampleRow = (version: number, lookId = 'main'): VersionRow => ({
  createdAt: '2027-01-02T13:47:39Z',
  current: version === 1,
  lookId,
  note: '',
  parts: 68,
  pinned: false,
  thumb: null,
  version,
});

describe('version history skeleton and loading state', () => {
  it('shows skeleton while initial fetch is in flight and immediately when switching look or project', () => {
    const mainKey = versionListRequestKey('prj_1', 'main');
    const maidKey = versionListRequestKey('prj_1', 'l_maid');
    const otherProjKey = versionListRequestKey('prj_2', 'main');

    // Initial mount before first fetch resolves -> loading skeleton, no stale rows or error
    expect(resolveVersionListState(null, mainKey)).toEqual({
      error: '',
      loading: true,
      rows: null,
    });

    // Resolved rows for main look -> shows rows, hides skeleton
    const loadedMain = { error: '', key: mainKey, rows: [sampleRow(1, 'main')] };
    expect(resolveVersionListState(loadedMain, mainKey)).toEqual({
      error: '',
      loading: false,
      rows: [sampleRow(1, 'main')],
    });

    // Switching look immediately re-enters skeleton state on first render without flashing previous look rows
    expect(resolveVersionListState(loadedMain, maidKey, 'stale action error')).toEqual({
      error: '',
      loading: true,
      rows: null,
    });

    // Switching project also immediately shows skeleton
    expect(resolveVersionListState(loadedMain, otherProjKey)).toEqual({
      error: '',
      loading: true,
      rows: null,
    });
  });

  it('surfaces fetch or action errors for the active key without hiding loaded rows', () => {
    const key = versionListRequestKey('prj_1', 'main');
    expect(resolveVersionListState({ error: 'network error', key, rows: [] }, key)).toEqual({
      error: 'network error',
      loading: false,
      rows: [],
    });

    const loaded = { error: '', key, rows: [sampleRow(1, 'main')] };
    expect(resolveVersionListState(loaded, key, 'pin failed')).toEqual({
      error: 'pin failed',
      loading: false,
      rows: [sampleRow(1, 'main')],
    });
  });

  it('mounts VersionList directly from projectId in HistoryTab without listProjects waterfall or ver.none flash', () => {
    const rightPanel = readFileSync(resolve(ROOT, 'src/ui/components/RightPanel.tsx'), 'utf8');
    const historyIdx = rightPanel.indexOf('function HistoryTab()');
    const historyBlock = rightPanel.slice(historyIdx, rightPanel.indexOf('const chatKV', historyIdx));

    expect(historyBlock).not.toContain('listProjects(');
    expect(historyBlock).toContain('<VersionList ');
    expect(historyBlock).toContain('<VersionListSkeleton />');
    expect(historyBlock).toContain("t('ver.none')");

    const versionsModal = readFileSync(resolve(ROOT, 'src/ui/components/workbench/VersionsModal.tsx'), 'utf8');
    expect(versionsModal).toContain('<VersionListSkeleton />');
    expect(versionsModal).not.toContain("t('proj.loading')");
  });
});
